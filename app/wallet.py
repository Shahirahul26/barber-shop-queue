from __future__ import annotations

import secrets
import string
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import Appointment, CustomerUser, PlatformAlert, QueueEntry, QueueStatus, Shop, StaffUser, WalletTransaction

REFERRER_REWARD_RUPEES = 15
REFEREE_WELCOME_RUPEES = 10
MAX_SHOP_CANCELS_PER_DAY = 3
FREE_BOOKING_TRIAL_DAYS = 30
_CODE_ALPHABET = string.ascii_uppercase + string.digits


def _shop_zone(shop: Shop | None) -> ZoneInfo:
    tz_name = (shop.timezone if shop else None) or "Asia/Kolkata"
    try:
        return ZoneInfo(tz_name)
    except ZoneInfoNotFoundError:
        return ZoneInfo("Asia/Kolkata")


def ensure_customer_wallet_defaults(db: Session, customer: CustomerUser) -> None:
    """Ensure every customer has a unique referral code and 30-day free booking trial."""
    if not customer.referral_code:
        for _ in range(20):
            candidate = "GRMN-" + "".join(secrets.choice(_CODE_ALPHABET) for _ in range(6))
            exists = db.scalar(select(CustomerUser.id).where(CustomerUser.referral_code == candidate))
            if not exists:
                customer.referral_code = candidate
                break
    if customer.free_booking_until is None:
        base = customer.created_at or datetime.now(timezone.utc)
        if base.tzinfo is None:
            base = base.replace(tzinfo=timezone.utc)
        customer.free_booking_until = base + timedelta(days=FREE_BOOKING_TRIAL_DAYS)


def apply_referral_code(db: Session, customer: CustomerUser, raw_code: str | None) -> bool:
    """Link a new customer to a referrer using a referral code. Safe & idempotent."""
    code = (raw_code or "").strip().upper()
    if not code:
        return False
    if customer.referred_by_customer_id is not None:
        return False
    referrer = db.scalar(select(CustomerUser).where(CustomerUser.referral_code == code))
    if referrer is None:
        raise HTTPException(status_code=400, detail="Referral code not found. Check the code or leave it blank.")
    if referrer.id == customer.id:
        raise HTTPException(status_code=400, detail="You cannot use your own referral code.")
    customer.referred_by_customer_id = referrer.id
    return True


def credit_wallet(
    db: Session,
    customer_id: int,
    amount_rupees: int,
    tx_type: str,
    note: str,
    appointment_id: int | None = None,
    referred_customer_id: int | None = None,
) -> WalletTransaction | None:
    """Atomically credit (positive) or debit (negative) a customer's wallet with an immutable ledger entry."""
    if amount_rupees == 0:
        return None
    customer = db.scalar(select(CustomerUser).where(CustomerUser.id == customer_id).with_for_update())
    if customer is None:
        return None
    new_balance = max(0, (customer.wallet_balance_rupees or 0) + amount_rupees)
    customer.wallet_balance_rupees = new_balance
    tx = WalletTransaction(
        customer_id=customer.id,
        tx_type=tx_type,
        amount_rupees=amount_rupees,
        balance_after=new_balance,
        appointment_id=appointment_id,
        referred_customer_id=referred_customer_id,
        note=note[:240],
    )
    db.add(tx)
    return tx


def award_referral_on_first_completion(db: Session, customer_id: int | None) -> bool:
    """Credit ₹15 to referrer and ₹10 to referred friend on their first completed service."""
    if not customer_id:
        return False
    customer = db.scalar(select(CustomerUser).where(CustomerUser.id == customer_id).with_for_update())
    if customer is None or not customer.referred_by_customer_id or customer.referral_rewarded:
        return False
    if customer.referred_by_customer_id == customer.id:
        return False
    customer.referral_rewarded = True
    friend_label = (customer.name or "Your friend").strip()
    credit_wallet(
        db,
        customer_id=customer.referred_by_customer_id,
        amount_rupees=REFERRER_REWARD_RUPEES,
        tx_type="referral_bonus",
        note=f"Referral reward: {friend_label} completed their first service",
        referred_customer_id=customer.id,
    )
    credit_wallet(
        db,
        customer_id=customer.id,
        amount_rupees=REFEREE_WELCOME_RUPEES,
        tx_type="referral_welcome",
        note="Welcome referral bonus unlocked after your first completed service",
        referred_customer_id=customer.referred_by_customer_id,
    )
    return True


def shop_cancellations_today(db: Session, shop: Shop) -> int:
    """Count staff-initiated appointment cancellations for this shop on today's local date."""
    zone = _shop_zone(shop)
    local_now = datetime.now(zone)
    day_start_utc = local_now.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)
    day_end_utc = day_start_utc + timedelta(days=1)
    rows = db.scalars(
        select(Appointment.id).where(
            Appointment.shop_id == shop.id,
            Appointment.status == "cancelled",
            Appointment.cancelled_by_role == "staff",
            Appointment.cancelled_at >= day_start_utc,
            Appointment.cancelled_at < day_end_utc,
        )
    ).all()
    return len(rows)


def enforce_shop_daily_cancel_limit(db: Session, shop: Shop, staff: StaffUser) -> None:
    """Prevent shop staff from cancelling more than 3 appointments per day (admin can override)."""
    if staff.is_platform_admin:
        return
    used = shop_cancellations_today(db, shop)
    if used >= MAX_SHOP_CANCELS_PER_DAY:
        raise HTTPException(
            status_code=400,
            detail=f"Daily cancellation limit ({MAX_SHOP_CANCELS_PER_DAY}/day) reached for this shop. Please contact support or reschedule with the customer.",
        )


def refund_appointment_to_wallet(
    db: Session,
    appointment: Appointment,
    tx_type: str = "barber_cancel_refund",
    note: str | None = None,
) -> int:
    """Refund 100% of advance booking fee to the customer's wallet (idempotent)."""
    refund_amount = appointment.advance_fee_rupees or 0
    if refund_amount <= 0 or appointment.payment_status == "refunded_to_wallet" or not appointment.customer_id:
        return 0
    appointment.payment_status = "refunded_to_wallet"
    credit_wallet(
        db,
        customer_id=appointment.customer_id,
        amount_rupees=refund_amount,
        tx_type=tx_type,
        note=note or f"Refund for cancelled appointment #{appointment.id}",
        appointment_id=appointment.id,
    )
    return refund_amount


def handle_emergency_closed_date(
    db: Session,
    shop: Shop,
    closed_date: date,
    reason: str | None,
    staff: StaffUser,
) -> dict:
    """Cancel active appointments on an emergency closed date, refund to customer wallets, and create a mandatory Platform Admin alert."""
    zone = _shop_zone(shop)
    day_start_utc = datetime(closed_date.year, closed_date.month, closed_date.day, tzinfo=zone).astimezone(timezone.utc)
    day_end_utc = day_start_utc + timedelta(days=1)
    affected = list(
        db.scalars(
            select(Appointment).where(
                Appointment.shop_id == shop.id,
                Appointment.status.in_(("booked", "confirmed", "queued")),
                Appointment.scheduled_at >= day_start_utc,
                Appointment.scheduled_at < day_end_utc,
            )
        ).all()
    )
    if not affected:
        return {"affected_count": 0, "refunded_rupees": 0, "alert_created": False}

    now = datetime.now(timezone.utc)
    total_refunded = 0
    for appt in affected:
        appt.status = "cancelled"
        appt.cancelled_by_role = "admin" if staff.is_platform_admin else "staff"
        appt.cancelled_at = now
        linked_entry = db.scalar(
            select(QueueEntry).where(
                QueueEntry.appointment_id == appt.id,
                QueueEntry.status.in_((QueueStatus.WAITING, QueueStatus.SERVING, QueueStatus.SKIPPED)),
            )
        )
        if linked_entry:
            linked_entry.status = QueueStatus.CANCELLED
        total_refunded += refund_appointment_to_wallet(
            db,
            appt,
            tx_type="closed_date_refund",
            note=f"Shop closed on {closed_date.isoformat()}{(' — ' + reason) if reason else ''}",
        )

    alert = PlatformAlert(
        shop_id=shop.id,
        alert_type="emergency_closed_date",
        severity="critical",
        title=f"Emergency closed date at {shop.name} ({closed_date.isoformat()})",
        message=(
            f"{shop.name} marked {closed_date.isoformat()} as closed"
            f"{(' (' + reason + ')') if reason else ''}. "
            f"{len(affected)} existing appointment(s) were auto-cancelled and ₹{total_refunded} refunded to customer wallets."
        ),
    )
    db.add(alert)
    return {"affected_count": len(affected), "refunded_rupees": total_refunded, "alert_created": True}
