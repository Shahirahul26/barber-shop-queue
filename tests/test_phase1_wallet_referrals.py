from datetime import date, datetime, timedelta, timezone

from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import Appointment, CustomerUser, PlatformAlert, Shop, StaffUser, WalletTransaction
from app.wallet import (
    MAX_SHOP_CANCELS_PER_DAY,
    REFEREE_WELCOME_RUPEES,
    REFERRER_REWARD_RUPEES,
    apply_referral_code,
    award_referral_on_first_completion,
    enforce_shop_daily_cancel_limit,
    ensure_customer_wallet_defaults,
    handle_emergency_closed_date,
    refund_appointment_to_wallet,
    shop_cancellations_today,
)
import pytest
from fastapi import HTTPException


def _make_db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    return Session()


def test_referral_rewards_credited_once_on_first_completion():
    db = _make_db()
    referrer = CustomerUser(name="Aarav", email="aarav@example.com", is_verified=True)
    friend = CustomerUser(name="Rohan", email="rohan@example.com", is_verified=True)
    db.add_all([referrer, friend])
    db.flush()
    ensure_customer_wallet_defaults(db, referrer)
    ensure_customer_wallet_defaults(db, friend)
    db.flush()
    assert referrer.referral_code and referrer.referral_code.startswith("GRMN-")

    # Self-referral rejected
    with pytest.raises(HTTPException) as exc:
        apply_referral_code(db, referrer, referrer.referral_code)
    assert exc.value.status_code == 400

    # Valid referral link
    assert apply_referral_code(db, friend, referrer.referral_code) is True
    assert friend.referred_by_customer_id == referrer.id

    # First service completed -> ₹15 to referrer, ₹10 to friend
    assert award_referral_on_first_completion(db, friend.id) is True
    db.flush()
    assert referrer.wallet_balance_rupees == REFERRER_REWARD_RUPEES == 15
    assert friend.wallet_balance_rupees == REFEREE_WELCOME_RUPEES == 10

    # Second completion must not double-credit
    assert award_referral_on_first_completion(db, friend.id) is False
    assert referrer.wallet_balance_rupees == 15
    assert friend.wallet_balance_rupees == 10


def test_barber_3_cancel_limit_and_wallet_refund_vs_customer_cancel():
    db = _make_db()
    shop = Shop(name="Royal Cuts", address="MG Road", slug="royal-cuts", timezone="Asia/Kolkata")
    customer = CustomerUser(name="Priya", email="priya@example.com", is_verified=True)
    owner = StaffUser(email="owner@royal.com", password_hash="x", role="owner", is_platform_admin=False)
    admin = StaffUser(email="admin@groomnize.com", password_hash="x", role="admin", is_platform_admin=True)
    db.add_all([shop, customer, owner, admin])
    db.flush()
    owner.shop_id = shop.id

    now = datetime.now(timezone.utc)
    # 3 staff cancellations succeed and refund to customer wallet
    for i in range(MAX_SHOP_CANCELS_PER_DAY):
        enforce_shop_daily_cancel_limit(db, shop, owner)
        appt = Appointment(
            shop_id=shop.id,
            customer_id=customer.id,
            service_names="Haircut",
            total_duration_minutes=30,
            total_price_rupees=800,
            customer_name="Priya",
            scheduled_at=now + timedelta(hours=i + 1),
            status="cancelled",
            advance_fee_rupees=10,
            gateway_paid_rupees=10,
            payment_status="paid",
            cancelled_by_role="staff",
            cancelled_at=now,
        )
        db.add(appt)
        db.flush()
        refunded = refund_appointment_to_wallet(db, appt)
        assert refunded == 10
        # Idempotent: calling again does not double-refund
        assert refund_appointment_to_wallet(db, appt) == 0

    assert shop_cancellations_today(db, shop) == 3
    assert customer.wallet_balance_rupees == 30

    # 4th staff cancellation is blocked
    with pytest.raises(HTTPException) as exc:
        enforce_shop_daily_cancel_limit(db, shop, owner)
    assert exc.value.status_code == 400

    # Admin override is allowed
    enforce_shop_daily_cancel_limit(db, shop, admin)


def test_emergency_closed_date_auto_refunds_and_creates_mandatory_admin_alert():
    db = _make_db()
    shop = Shop(name="Urban Salon", address="Indiranagar", slug="urban-salon", timezone="Asia/Kolkata")
    customer = CustomerUser(name="Meera", email="meera@example.com", is_verified=True)
    owner = StaffUser(email="owner@urban.com", password_hash="x", role="owner", is_platform_admin=False)
    db.add_all([shop, customer, owner])
    db.flush()
    owner.shop_id = shop.id

    target_day = date.today() + timedelta(days=2)
    scheduled = datetime(target_day.year, target_day.month, target_day.day, 10, 0, tzinfo=timezone.utc)
    appt = Appointment(
        shop_id=shop.id,
        customer_id=customer.id,
        service_names="Bridal Package",
        total_duration_minutes=90,
        total_price_rupees=2500,
        customer_name="Meera",
        scheduled_at=scheduled,
        status="booked",
        advance_fee_rupees=25,
        gateway_paid_rupees=25,
        payment_status="paid",
    )
    db.add(appt)
    db.flush()

    result = handle_emergency_closed_date(db, shop, target_day, "Power outage", owner)
    db.commit()

    assert result["affected_count"] == 1
    assert result["refunded_rupees"] == 25
    assert result["alert_created"] is True
    assert appt.status == "cancelled"
    assert appt.payment_status == "refunded_to_wallet"
    assert customer.wallet_balance_rupees == 25

    alerts = list(db.scalars(select(PlatformAlert).where(PlatformAlert.shop_id == shop.id)).all())
    assert len(alerts) == 1
    assert alerts[0].alert_type == "emergency_closed_date"
    assert alerts[0].severity == "critical"
    assert alerts[0].is_resolved is False

    txs = list(db.scalars(select(WalletTransaction).where(WalletTransaction.customer_id == customer.id)).all())
    assert len(txs) == 1
    assert txs[0].tx_type == "closed_date_refund"
    assert txs[0].amount_rupees == 25
