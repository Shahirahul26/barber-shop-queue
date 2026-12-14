import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

os.environ["DATABASE_URL"] = "sqlite:///./test-barber.db"
os.environ["SECRET_KEY"] = "test-secret-key-that-is-long-enough"

from fastapi.testclient import TestClient
from app.database import engine
import app.main as main_mod
from app.main import app


def test_festival_offers_promo_redemption_and_campaign_broadcast(monkeypatch):
    sent_emails: list[dict] = []

    def fake_send_campaign_email(recipient: str, shop_name: str, subject: str, body_text: str, booking_url: str, promo_code: str | None = None, **kwargs) -> bool:
        sent_emails.append({
            "recipient": recipient,
            "shop_name": shop_name,
            "subject": subject,
            "body_text": body_text,
            "booking_url": booking_url,
            "promo_code": promo_code,
            "image_url": kwargs.get("image_url"),
        })
        return True

    monkeypatch.setattr(main_mod, "send_offer_campaign_email", fake_send_campaign_email)

    with TestClient(app) as client:
        login = client.post("/api/auth/login", json={"email": "owner@example.com", "password": "ChangeMe123!"})
        assert login.status_code == 200
        auth = {"Authorization": f"Bearer {login.json()['access_token']}"}

        shop = client.get("/api/shops/1").json()
        svc = shop["services"][0]
        svc_id = svc["id"]
        svc_price = svc["price_rupees"]
        valid_until = (datetime.now(timezone.utc) + timedelta(days=7)).isoformat()

        # 1. Create festival offer
        created_offer = client.post(
            "/api/staff/shops/1/offers",
            headers=auth,
            json={
                "title": "Diwali Grooming Special",
                "occasion": "diwali",
                "discount_type": "percent",
                "discount_value": 20,
                "promo_code": "diwali20",
                "service_ids": [svc_id],
                "valid_until": valid_until,
                "max_redemptions": 2,
            },
        )
        assert created_offer.status_code == 201
        offer = created_offer.json()
        assert offer["promo_code"] == "DIWALI20"
        assert offer["redemption_count"] == 0

        # Duplicate promo code rejected
        dup = client.post(
            "/api/staff/shops/1/offers",
            headers=auth,
            json={
                "title": "Duplicate",
                "occasion": "diwali",
                "discount_type": "flat",
                "discount_value": 50,
                "promo_code": "DIWALI20",
                "valid_until": valid_until,
            },
        )
        assert dup.status_code == 409

        # 2. Public listing & validation
        public_offers = client.get("/api/shops/1/offers")
        assert public_offers.status_code == 200
        assert any(o["promo_code"] == "DIWALI20" for o in public_offers.json())

        wrong_val = client.get(f"/api/shops/1/offers/validate?code=diwali20&service_ids={svc_id}")
        assert wrong_val.status_code == 404
        assert wrong_val.json()["detail"] == "Promo code 'diwali20' is invalid or inactive for this shop"

        val = client.get(f"/api/shops/1/offers/validate?code=DIWALI20&service_ids={svc_id}")
        assert val.status_code == 200
        expected_disc = round(svc_price * 20 / 100)
        assert val.json()["discount_rupees"] == expected_disc
        assert val.json()["final_price_rupees"] == max(0, svc_price - expected_disc)

        # 3. Join live queue with exact promo code (redemption #1)
        q_res = client.post(
            "/api/shops/1/queue",
            json={
                "customer_name": "Aarav",
                "phone": "9811111111",
                "email": "aarav@example.com",
                "service_id": svc_id,
                "service_ids": [svc_id],
                "source": "online",
                "promo_code": "DIWALI20",
            },
        )
        assert q_res.status_code == 201
        assert q_res.json()["promo_code"] == "DIWALI20"
        assert q_res.json()["discount_rupees"] == expected_disc
        assert q_res.json()["total_price_rupees"] == max(0, svc_price - expected_disc)

        # 4. Book appointment with promo code (redemption #2)
        future_dt = (datetime.now(timezone.utc) + timedelta(days=5)).replace(hour=9, minute=30, second=0, microsecond=0)
        appt_res = client.post(
            "/api/shops/1/appointments",
            json={
                "customer_name": "Vikram",
                "phone": "9822222222",
                "service_ids": [svc_id],
                "scheduled_at": future_dt.isoformat(),
                "promo_code": "DIWALI20",
            },
        )
        assert appt_res.status_code == 201
        assert appt_res.json()["promo_code"] == "DIWALI20"
        assert appt_res.json()["discount_rupees"] == expected_disc
        assert appt_res.json()["total_price_rupees"] == max(0, svc_price - expected_disc)

        # 5. Third redemption blocked because max_redemptions=2
        q_over = client.post(
            "/api/shops/1/queue",
            json={
                "customer_name": "Karan",
                "phone": "9833333333",
                "email": "karan@example.com",
                "service_id": svc_id,
                "service_ids": [svc_id],
                "source": "online",
                "promo_code": "DIWALI20",
            },
        )
        assert q_over.status_code == 409

        # 6. Templates (presets + custom) & broadcast to past customers
        tpls = client.get("/api/staff/shops/1/offer-templates", headers=auth)
        assert tpls.status_code == 200
        assert any(t["is_preset"] for t in tpls.json())

        custom_tpl = client.post(
            "/api/staff/shops/1/offer-templates",
            headers=auth,
            json={
                "name": "My Diwali VIP",
                "occasion": "diwali",
                "subject": "Happy Diwali {{customer_name}} from {{shop_name}}!",
                "body_template": "Enjoy {{offer_title}} ({{discount}}) with code {{promo_code}} at {{booking_link}}",
            },
        )
        assert custom_tpl.status_code == 201
        tpl_id = custom_tpl.json()["id"]

        b_res = client.post(
            "/api/staff/shops/1/campaigns/broadcast",
            headers=auth,
            json={
                "offer_id": offer["id"],
                "template_id": tpl_id,
                "subject": custom_tpl.json()["subject"],
                "body_template": custom_tpl.json()["body_template"],
                "audience_segment": "all_past",
                "channel": "email",
            },
        )
        assert b_res.status_code == 201
        camp = b_res.json()
        assert camp["recipient_count"] >= 2
        assert camp["sent_count"] >= 1
        assert camp["failed_count"] == 0
        aarav_mail = next((m for m in sent_emails if m["recipient"] == "aarav@example.com"), None)
        assert aarav_mail is not None
        assert "Aarav" in aarav_mail["subject"]
        assert "DIWALI20" in aarav_mail["body_text"]

        # 7. Campaign history listed
        hist = client.get("/api/staff/shops/1/campaigns", headers=auth)
        assert hist.status_code == 200
        assert len(hist.json()) == 1

        # 8. Unregistered customer sign-in rejected
        unreg = client.post(
            "/api/customer-auth/request-otp",
            json={"identifier": "unregistered.person@example.com", "mode": "signin"},
        )
        assert unreg.status_code == 404
        assert "not registered" in unreg.json()["detail"].lower()

        # 9. Invalid email & mobile regex rejected on customer & shop registration
        bad_cust = client.post(
            "/api/customer-auth/request-otp",
            json={"identifier": "not-an-email", "mode": "signup"},
        )
        assert bad_cust.status_code == 422

        bad_shop = client.post(
            "/api/auth/register-shop",
            json={
                "name": "Bad Phone Salon",
                "address": "123 Main Street",
                "phone": "12345",
                "owner_name": "Test Owner",
                "owner_email": "bad-email",
                "owner_password": "Password123!",
                "terms_accepted": True,
            },
        )
        assert bad_shop.status_code == 422

        # 10. Team invitation via email & approval adds barber + staff login
        inv_res = client.post(
            "/api/shops/1/team-invitations",
            headers=auth,
            json={
                "invite_type": "barber",
                "name": "Invited Barber",
                "email": "invited.barber@example.com",
                "phone": "9876512345",
                "role": "barber",
                "specialities": ["Fade"],
            },
        )
        assert inv_res.status_code == 201
        invite_url = inv_res.json()["invite_url"]
        raw_tok = invite_url.split("invite_token=")[1]
        info = client.get(f"/api/team-invitations/{raw_tok}")
        assert info.status_code == 200
        assert info.json()["status"] == "pending"

        resp = client.post(
            f"/api/team-invitations/{raw_tok}/respond",
            json={"action": "approve", "password": "BarberPass123!"},
        )
        assert resp.status_code == 200
        assert resp.json()["status"] == "approved"

        reused = client.get(f"/api/team-invitations/{raw_tok}")
        assert reused.status_code == 410

        barber_login = client.post(
            "/api/auth/login",
            json={"email": "invited.barber@example.com", "password": "BarberPass123!"},
        )
        assert barber_login.status_code == 200
        assert barber_login.json()["barber_id"] is not None

        # 11. Persistent shop photo upload (Pillow WebP compression + DB storage)
        from io import BytesIO
        from PIL import Image
        buf = BytesIO()
        Image.new("RGB", (1600, 900), color=(15, 61, 50)).save(buf, format="PNG")
        buf.seek(0)
        up = client.post(
            "/api/shops/1/photo",
            headers=auth,
            files={"photo": ("shop.png", buf.getvalue(), "image/png")},
        )
        assert up.status_code == 200
        photo_url = up.json()["photo_url"]
        assert photo_url.startswith("/api/shops/1/photo?v=")
        fetched = client.get(photo_url)
        assert fetched.status_code == 200
        assert fetched.headers["content-type"] == "image/webp"
        assert len(fetched.content) > 0

        # 12. Duplicate service rejected (must edit existing instead)
        dup_svc = client.post(
            "/api/shops/1/services",
            headers=auth,
            json={"name": svc["name"].lower(), "duration_minutes": 20, "price_rupees": 120},
        )
        assert dup_svc.status_code == 409
    engine.dispose()
