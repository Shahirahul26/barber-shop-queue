import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch
from zoneinfo import ZoneInfo

os.environ["DATABASE_URL"] = "sqlite:///./test-barber.db"
os.environ["SECRET_KEY"] = "test-secret-key-that-is-long-enough"

from fastapi.testclient import TestClient
from app.main import app


def _register_customer_with_dob(client: TestClient, email: str, name: str, dob: str, gender: str, phone: str) -> tuple[dict, str]:
    req = client.post("/api/customer-auth/request-otp", json={"identifier": email, "mode": "signup"})
    assert req.status_code == 200, req.text
    otp = req.json()["development_otp"]
    verify = client.post(
        "/api/customer-auth/verify-otp",
        json={
            "identifier": email,
            "otp": otp,
            "name": name,
            "date_of_birth": dob,
            "gender": gender,
            "phone": phone,
            "terms_accepted": True,
            "device_id": f"device-{email}-1234567890",
            "device_name": "pytest-e2e",
        },
    )
    assert verify.status_code == 200, verify.text
    data = verify.json()
    assert data["customer"]["date_of_birth"] == dob
    assert isinstance(data["customer"]["age"], int) and data["customer"]["age"] >= 18
    headers = {"Authorization": f"Bearer {data['access_token']}"}
    return data["customer"], headers


def test_full_multi_shop_dob_optional_kyc_queue_isolation_and_appointments():
    approval_emails: list[tuple[str, str, str]] = []

    def fake_approval_email(recipient: str, owner_name: str, shop_name: str) -> bool:
        approval_emails.append((recipient, owner_name, shop_name))
        return True

    with patch("app.main.send_shop_approval_email", side_effect=fake_approval_email), TestClient(app) as client:
        # 1. Register Shop A WITHOUT Aadhaar, PAN, or KYC photo (optional!)
        reg_a = client.post(
            "/api/auth/register-shop",
            json={
                "name": "Alpha Cuts",
                "address": "Sector 15 Market, Faridabad",
                "phone": "9811111111",
                "gender_type": "men",
                "aadhaar_number": "",
                "pan_number": "",
                "kyc_document_url": None,
                "owner_name": "Alpha Owner",
                "owner_email": "alpha.owner@example.com",
                "owner_password": "Password123!",
                "terms_accepted": True,
            },
        )
        assert reg_a.status_code == 201, reg_a.text
        shop_a_id = reg_a.json()["shop_id"]
        assert reg_a.json()["approval_status"] == "pending"

        # 2. Register Shop B WITH optional Aadhaar/PAN
        reg_b = client.post(
            "/api/auth/register-shop",
            json={
                "name": "Beta Salon",
                "address": "Sector 29, Gurugram",
                "phone": "9822222222",
                "gender_type": "unisex",
                "aadhaar_number": "123456789012",
                "pan_number": "ABCDE1234F",
                "owner_name": "Beta Owner",
                "owner_email": "beta.owner@example.com",
                "owner_password": "Password123!",
                "terms_accepted": True,
            },
        )
        assert reg_b.status_code == 201, reg_b.text
        shop_b_id = reg_b.json()["shop_id"]

        # 3. Admin approves both shops -> congratulation email triggered for each
        admin_login = client.post("/api/auth/login", json={"email": "owner@example.com", "password": "ChangeMe123!"})
        assert admin_login.status_code == 200, admin_login.text
        admin_headers = {"Authorization": f"Bearer {admin_login.json()['access_token']}"}

        for sid in (shop_a_id, shop_b_id):
            approved = client.patch(f"/api/admin/shops/{sid}/approval", headers=admin_headers, json={"approval_status": "approved"})
            assert approved.status_code == 200, approved.text
            assert approved.json()["approval_status"] == "approved"

        assert ("alpha.owner@example.com", "Alpha Owner", "Alpha Cuts") in approval_emails
        assert ("beta.owner@example.com", "Beta Owner", "Beta Salon") in approval_emails

        # 4. Both shop owners log in, add a barber + service each
        auth_a = {"Authorization": f"Bearer {client.post('/api/auth/login', json={'email': 'alpha.owner@example.com', 'password': 'Password123!'}).json()['access_token']}"}
        auth_b = {"Authorization": f"Bearer {client.post('/api/auth/login', json={'email': 'beta.owner@example.com', 'password': 'Password123!'}).json()['access_token']}"}

        svc_a = client.post(f"/api/shops/{shop_a_id}/services", headers=auth_a, json={"name": "Classic Haircut", "duration_minutes": 20, "price_rupees": 200}).json()
        barber_a = client.post(f"/api/shops/{shop_a_id}/barbers", headers=auth_a, json={"name": "Vikram"}).json()
        assert client.put(f"/api/barbers/{barber_a['id']}/services", headers=auth_a, json={"service_ids": [svc_a["id"]]}).status_code == 200

        svc_b = client.post(f"/api/shops/{shop_b_id}/services", headers=auth_b, json={"name": "Royal Grooming", "duration_minutes": 30, "price_rupees": 400}).json()
        barber_b = client.post(f"/api/shops/{shop_b_id}/barbers", headers=auth_b, json={"name": "Arjun"}).json()
        assert client.put(f"/api/barbers/{barber_b['id']}/services", headers=auth_b, json={"service_ids": [svc_b["id"]]}).status_code == 200

        # 5. Register 2 customers with Date of Birth
        cust1, c1_headers = _register_customer_with_dob(client, "cust1@example.com", "Customer One", "1996-05-14", "male", "9876500001")
        cust2, c2_headers = _register_customer_with_dob(client, "cust2@example.com", "Customer Two", "1998-09-20", "female", "9876500002")

        # Update Customer 1 DOB on profile and verify age updates
        prof_upd = client.patch("/api/customer-auth/me", headers=c1_headers, json={"name": "Customer One", "date_of_birth": "1995-01-10", "gender": "male"})
        assert prof_upd.status_code == 200, prof_upd.text
        assert prof_upd.json()["date_of_birth"] == "1995-01-10"

        # 6. Customer 1 joins Live Queue at Shop A ONLY; Customer 2 joins Shop B ONLY
        q1 = client.post(f"/api/shops/{shop_a_id}/queue", headers=c1_headers, json={"customer_name": cust1["name"], "phone": cust1["phone"], "service_ids": [svc_a["id"]], "source": "online"})
        assert q1.status_code == 201, q1.text
        q1_id = q1.json()["id"]

        q2 = client.post(f"/api/shops/{shop_b_id}/queue", headers=c2_headers, json={"customer_name": cust2["name"], "phone": cust2["phone"], "service_ids": [svc_b["id"]], "source": "online"})
        assert q2.status_code == 201, q2.text

        # Shop isolation check: Customer 1 must NOT appear in Shop B, and vice versa
        assert len(client.get(f"/api/customer-auth/active-queues?shop_id={shop_a_id}", headers=c1_headers).json()) == 1
        assert client.get(f"/api/customer-auth/active-queues?shop_id={shop_b_id}", headers=c1_headers).json() == []
        assert client.get(f"/api/customer-auth/active-queues?shop_id={shop_a_id}", headers=c2_headers).json() == []
        assert len(client.get(f"/api/customer-auth/active-queues?shop_id={shop_b_id}", headers=c2_headers).json()) == 1

        # 7. Barber at Shop A starts & marks Done (complete) -> Customer 1 disappears from live queue
        assert client.post(f"/api/queue/{q1_id}/action", headers=auth_a, json={"action": "start", "barber_id": barber_a["id"]}).status_code == 200
        assert client.post(f"/api/queue/{q1_id}/action", headers=auth_a, json={"action": "complete"}).status_code == 200
        assert client.get(f"/api/customer-auth/active-queues?shop_id={shop_a_id}", headers=c1_headers).json() == []
        assert client.get(f"/api/shops/{shop_a_id}/queue", headers=auth_a).json() == []

        # 8. Appointments: Customer 1 books for self + books for someone else (using Customer 2's phone!)
        local_tomorrow = (datetime.now(ZoneInfo("Asia/Kolkata")) + timedelta(days=1)).date().isoformat()
        slots_a = client.get(f"/api/shops/{shop_a_id}/appointment-slots", params={"appointment_date": local_tomorrow, "service_ids": svc_a["id"]}).json()["slots"]
        assert len(slots_a) >= 2

        appt_self = client.post(
            f"/api/shops/{shop_a_id}/appointments",
            headers=c1_headers,
            json={"customer_name": cust1["name"], "phone": cust1["phone"], "service_ids": [svc_a["id"]], "scheduled_at": slots_a[0]["value"]},
        )
        assert appt_self.status_code == 201, appt_self.text

        appt_guest = client.post(
            f"/api/shops/{shop_a_id}/appointments",
            headers=c1_headers,
            json={
                "customer_name": "Guest Friend",
                "phone": cust2["phone"],
                "age": 25,
                "book_for_other": True,
                "service_ids": [svc_a["id"]],
                "scheduled_at": slots_a[1]["value"],
            },
        )
        assert appt_guest.status_code == 201, appt_guest.text

        # Customer 2 must NOT see Customer 1's guest appointment (even though guest phone matched Customer 2!)
        c2_appts_shop_a = client.get(f"/api/customer-auth/active-appointments?shop_id={shop_a_id}", headers=c2_headers).json()
        assert c2_appts_shop_a == []
        c2_appts_all = client.get("/api/customer-auth/active-appointments", headers=c2_headers).json()
        assert c2_appts_all == []

        # Customer 1 completes appointment via staff -> removed from active appointments
        appt_id = appt_self.json()["id"]
        assert client.patch(f"/api/appointments/{appt_id}", headers=auth_a, json={"status": "completed"}).status_code == 200
        c1_remaining = client.get(f"/api/customer-auth/active-appointments?shop_id={shop_a_id}", headers=c1_headers).json()
        assert all(item["id"] != appt_id for item in c1_remaining)
