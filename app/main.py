from contextlib import asynccontextmanager
from contextlib import suppress
from datetime import date, datetime, timedelta, timezone, time as dt_time
from io import BytesIO
from math import asin, cos, radians, sin, sqrt
from pathlib import Path
import os
import re
import asyncio
import hashlib
import secrets
import json
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
try:
    from google.auth.transport import requests as google_requests
    from google.oauth2 import id_token as google_id_token
except ImportError:
    google_requests = None
    google_id_token = None
import jwt

import qrcode
from fastapi import BackgroundTasks, Depends, FastAPI, File, HTTPException, Query, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse, RedirectResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session, joinedload, selectinload

from .config import settings, validate_production_settings
from .email_service import get_last_smtp_status, send_customer_otp_email, send_offer_campaign_email, send_password_reset_email, send_shop_approval_email, send_team_invite_email, smtp_is_configured, test_smtp_connection
from .sms_service import send_customer_otp_sms, sms_is_configured
from .database import Base, SessionLocal, engine, get_db
from .models import Appointment, AuditEvent, Barber, BarberAvailabilityException, BarberMembershipRequest, BarberPortfolioImage, BarberProfile, BarberServiceAssignment, BarberWeeklyAvailability, CustomerUser, MediaAsset, Offer, OfferCampaign, OfferTemplate, PlatformAlert, PlatformSetting, PushSubscription, QueueEntry, QueueStatus, Rating, Service, ServicePackage, Shop, ShopBarberMembership, ShopClosedDate, StaffPushSubscription, StaffUser, TeamInvitation, TrustedDeviceSession, WalletTransaction
from .media_service import save_media_asset
from .notifications import notify_queue_milestones, notify_shop_new_visit, send_offer_push_notifications
from .queue_service import active_queue, estimated_new_join_wait, estimated_waits, queue_metrics, queue_view, queue_views_batch
from .realtime import manager
from .schemas import (
    AdminShopCreate, AppointmentAction, AppointmentCreate, AppointmentOut, ApprovalUpdate, BannerUpdate, CampaignBroadcastCreate, CampaignOut, CustomerOtpRequest, CustomerOtpVerify, CustomerMpinComplete, CustomerProfileUpdate, CustomerSocialCompleteIn, CustomerSocialGoogleIn, CustomerWalletOut, DeviceCheckRequest, FirebasePhoneVerify, ForgotPasswordRequest, GoogleLoginRequest, MpinLoginRequest, MpinSetRequest, PlatformAlertOut, ReferralApplyIn, ShopCancelQuotaOut, StaffPushSubscribeIn, WalletTransactionOut, age_from_dob,
    AvailabilityExceptionCreate, BarberCreate, BarberInvitationCreate, BarberOut, BarberProfileUpdate, BarberServicesUpdate, BarberUpdate, CustomerAction, LoginRequest, MembershipRequestAction, OfferCreate, OfferOut, OfferTemplateCreate, OfferTemplateOut, OfferUpdate, PromoValidateOut, QueueEntryOut, QueueJoin, ShopAppointmentsFeatureUpdate, WeeklyAvailabilityUpdate,
    PasswordChange, PasswordResetConfirm, PushSubscriptionIn, RatingCreate, ServiceCreate, ServiceOut, ServicePackageCreate, ServicePackageOut, ServicePackageUpdate, ServiceUpdate, ShopClosedDateCreate, ShopClosedDateOut, ShopOut,
    ShopStateUpdate, ShopUpdate, StaffAction, StaffCreate, StaffOut, StaffPasswordReset,
    StaffProfileUpdate, StaffSelfUpdate, StaffStatusUpdate, TeamInvitationCreate, TeamInvitationOut, TeamInvitationRespond, TokenOut, VisitServicesUpdate,
)
from .security import create_access_token, create_customer_token, create_mpin_verification_token, current_staff, decode_access_token, hash_password, verify_password
from .scheduling import appointment_buffer_minutes, barber_provides_services, calculate_available_slots_fast, eligible_barbers, next_reservation, scheduled_windows, shop_window, shop_zone
from .wallet import (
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


STATIC_DIR = Path(__file__).parent / "static"
ANGULAR_DIR = STATIC_DIR.parent.parent / "final_frontend" / "dist" / "groomnize" / "browser"
UPLOAD_DIR = STATIC_DIR / "uploads"
UPLOAD_DIR.mkdir(exist_ok=True)
DEFAULT_BANNER = {"software_name": "GroomNize", "eyebrow": "GROOMNIZE FOR SHOPS", "title": "Less waiting. More great cuts.", "message": "Keep every chair productive while customers follow their queue from anywhere.", "login_image_url": None}
TRUSTED_DEVICE_DAYS = 90
MPIN_MAX_ATTEMPTS = 5
MPIN_LOCK_MINUTES = 15


def aware(value: datetime | None) -> datetime | None:
    return value if value is None or value.tzinfo else value.replace(tzinfo=timezone.utc)


def weak_mpin(mpin: str) -> bool:
    common = {"000000", "111111", "123456", "654321", "121212", "112233", "123123", "101010", "999999"}
    return mpin in common or len(set(mpin)) == 1


def trusted_device(db: Session, *, device_id: str, customer_id: int | None = None, staff_user_id: int | None = None) -> TrustedDeviceSession | None:
    conditions = [TrustedDeviceSession.device_id == device_id, TrustedDeviceSession.revoked_at.is_(None)]
    conditions.append(TrustedDeviceSession.customer_id == customer_id if customer_id is not None else TrustedDeviceSession.staff_user_id == staff_user_id)
    item = db.scalar(select(TrustedDeviceSession).where(*conditions))
    if item and aware(item.expires_at) > datetime.now(timezone.utc):
        return item
    return None


def remember_device(db: Session, *, device_id: str, device_name: str | None, customer_id: int | None = None, staff_user_id: int | None = None) -> TrustedDeviceSession:
    condition = TrustedDeviceSession.customer_id == customer_id if customer_id is not None else TrustedDeviceSession.staff_user_id == staff_user_id
    item = db.scalar(select(TrustedDeviceSession).where(TrustedDeviceSession.device_id == device_id, condition))
    now = datetime.now(timezone.utc)
    if item is None:
        item = TrustedDeviceSession(device_id=device_id, customer_id=customer_id, staff_user_id=staff_user_id, expires_at=now + timedelta(days=TRUSTED_DEVICE_DAYS))
        db.add(item)
    item.device_name = (device_name or "Browser")[:160]
    item.last_used_at = now
    item.expires_at = now + timedelta(days=TRUSTED_DEVICE_DAYS)
    item.revoked_at = None
    return item


def verify_mpin(account: CustomerUser | StaffUser, mpin: str, db: Session) -> None:
    now = datetime.now(timezone.utc)
    if aware(account.mpin_locked_until) and aware(account.mpin_locked_until) > now:
        raise HTTPException(status_code=429, detail="MPIN is temporarily locked. Try again after 15 minutes or reset your MPIN.")
    if not account.mpin_hash or not verify_password(mpin, account.mpin_hash):
        account.mpin_failed_attempts = (account.mpin_failed_attempts or 0) + 1
        if account.mpin_failed_attempts >= MPIN_MAX_ATTEMPTS:
            account.mpin_locked_until = now + timedelta(minutes=MPIN_LOCK_MINUTES)
            db.commit()
            raise HTTPException(status_code=429, detail="Too many incorrect MPIN attempts. Try again after 15 minutes or reset your MPIN.")
        remaining = MPIN_MAX_ATTEMPTS - account.mpin_failed_attempts
        db.commit()
        raise HTTPException(status_code=401, detail=f"Incorrect MPIN. {remaining} attempt{'s' if remaining != 1 else ''} remaining.")
    account.mpin_failed_attempts = 0
    account.mpin_locked_until = None


def staff_session(user: StaffUser, approval_status: str | None = None) -> dict:
    status = approval_status or (user.shop.approval_status if user.shop else "approved")
    requires_approval = (status != "approved" and not user.is_platform_admin)
    return {
        "access_token": create_access_token(user),
        "shop_id": user.shop_id,
        "staff_name": user.name,
        "is_platform_admin": user.is_platform_admin,
        "must_change_password": user.must_change_password,
        "role": user.role,
        "barber_id": user.barber_id,
        "requires_mpin_setup": not bool(user.mpin_hash),
        "approval_status": status,
        "requires_approval": requires_approval,
    }


def banner_value(db: Session) -> dict:
    setting = db.get(PlatformSetting, "staff_banner")
    if setting is None:
        return DEFAULT_BANNER
    try:
        return {**DEFAULT_BANNER, **json.loads(setting.value)}
    except (TypeError, json.JSONDecodeError):
        return DEFAULT_BANNER


def slugify(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")


def new_barber_number(db: Session) -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    while True:
        value = "BRB-" + "".join(secrets.choice(alphabet) for _ in range(6))
        if not db.scalar(select(BarberProfile.id).where(BarberProfile.barber_number == value)):
            return value


def barber_views_batch(db: Session, barbers: list[Barber]) -> list[dict]:
    """Serialize multiple barbers using batched profile and rating queries."""
    if not barbers:
        return []
    profile_ids = list({b.barber_profile_id for b in barbers if b.barber_profile_id})
    barber_ids_no_profile = [b.id for b in barbers if not b.barber_profile_id]
    profiles = (
        {p.id: p for p in db.scalars(select(BarberProfile).where(BarberProfile.id.in_(profile_ids))).all()}
        if profile_ids else {}
    )
    rating_filters = []
    if profile_ids:
        rating_filters.append(Rating.barber_profile_id.in_(profile_ids))
    if barber_ids_no_profile:
        rating_filters.append(Rating.barber_id.in_(barber_ids_no_profile))
    rating_rows = (
        list(db.execute(
            select(Rating.barber_profile_id, Rating.barber_id, Rating.shop_id, Rating.barber_stars)
            .where(or_(*rating_filters), Rating.barber_stars.is_not(None))
        ).all())
        if rating_filters else []
    )
    career_by_profile: dict[int, list[int]] = {}
    career_by_barber: dict[int, list[int]] = {}
    shop_by_profile: dict[tuple[int, int], list[int]] = {}
    shop_by_barber: dict[tuple[int, int], list[int]] = {}
    for prof_id, barb_id, shop_id, stars in rating_rows:
        if prof_id is not None:
            career_by_profile.setdefault(prof_id, []).append(stars)
            shop_by_profile.setdefault((prof_id, shop_id), []).append(stars)
        if barb_id is not None:
            career_by_barber.setdefault(barb_id, []).append(stars)
            shop_by_barber.setdefault((barb_id, shop_id), []).append(stars)

    today = date.today()
    result = []
    for barber in barbers:
        profile = profiles.get(barber.barber_profile_id) if barber.barber_profile_id else None
        if profile:
            career_values = career_by_profile.get(profile.id, [])
            shop_values = shop_by_profile.get((profile.id, barber.shop_id), [])
        else:
            career_values = career_by_barber.get(barber.id, [])
            shop_values = shop_by_barber.get((barber.id, barber.shop_id), [])
        years = 0
        if profile and profile.career_started_on:
            years = max(0, today.year - profile.career_started_on.year - ((today.month, today.day) < (profile.career_started_on.month, profile.career_started_on.day)))
        result.append({
            "id": barber.id,
            "name": barber.name,
            "is_active": barber.is_active,
            "barber_number": profile.barber_number if profile else None,
            "barber_profile_id": profile.id if profile else None,
            "photo_url": profile.photo_url if profile else None,
            "experience_years": years,
            "specialities": (profile.specialities or []) if profile else [],
            "career_rating": round(sum(career_values) / len(career_values), 1) if career_values else 0,
            "career_rating_count": len(career_values),
            "shop_rating": round(sum(shop_values) / len(shop_values), 1) if shop_values else 0,
            "shop_rating_count": len(shop_values),
        })
    return result


def barber_view(db: Session, barber: Barber) -> dict:
    return barber_views_batch(db, [barber])[0]


def normalize_phone(value: str | None) -> str | None:
    if not value:
        return None
    prefix = "+" if value.strip().startswith("+") else ""
    digits = re.sub(r"\D", "", value)
    return prefix + digits


def appointment_view(item: Appointment) -> dict:
    service_ids = item.service_ids or ([item.service_id] if item.service_id else [])
    package_ids = getattr(item, "package_ids", None) or []
    shop_name = item.shop.name if getattr(item, "shop", None) else None
    return {
        "id": item.id,
        "public_token": item.public_token,
        "token": f"B{(item.daily_booking_number or item.id):02d}",
        "shop_id": item.shop_id,
        "shop_name": shop_name,
        "service_id": item.service_id,
        "service_ids": service_ids,
        "package_ids": package_ids,
        "barber_id": item.barber_id,
        "customer_name": item.customer_name,
        "phone": item.phone,
        "service_name": item.service_names or (item.service.name if item.service else "Service"),
        "total_duration_minutes": item.total_duration_minutes or (item.service.duration_minutes if item.service else 30),
        "buffer_minutes": getattr(item, "buffer_minutes", 5) or 5,
        "total_price_rupees": item.total_price_rupees if item.total_price_rupees is not None else (item.service.price_rupees if item.service else 0),
        "promo_code": item.promo_code,
        "discount_rupees": item.discount_rupees or 0,
        "barber_name": item.barber.name if item.barber else None,
        "scheduled_at": item.scheduled_at,
        "status": item.status,
        "advance_fee_rupees": getattr(item, "advance_fee_rupees", 0) or 0,
        "wallet_used_rupees": getattr(item, "wallet_used_rupees", 0) or 0,
        "gateway_paid_rupees": getattr(item, "gateway_paid_rupees", 0) or 0,
        "payment_status": getattr(item, "payment_status", "not_required") or "not_required",
        "cancelled_by_role": getattr(item, "cancelled_by_role", None),
        "cancelled_at": getattr(item, "cancelled_at", None),
    }


def appointment_duration(item: Appointment) -> int:
    return item.total_duration_minutes or item.service.duration_minutes


def optional_customer(request: Request, db: Session) -> CustomerUser | None:
    header = request.headers.get("Authorization", "")
    if not header.startswith("Bearer "):
        return None
    try:
        payload = decode_access_token(header[7:])
    except HTTPException:
        return None
    if payload.get("type") != "customer":
        return None
    customer = db.get(CustomerUser, int(payload["sub"]))
    return customer if customer and customer.is_verified else None


def audit(db: Session, action: str, staff: StaffUser | None = None, shop_id: int | None = None, details: str | None = None) -> None:
    db.add(AuditEvent(shop_id=shop_id, actor_id=staff.id if staff else None, action=action, details=details))


def seed_demo_data() -> None:
    with SessionLocal() as db:
        admin_email = settings.admin_email.lower()
        existing_admin = db.scalar(select(StaffUser).where(StaffUser.email == admin_email))
        if not os.getenv("PYTEST_CURRENT_TEST"):
            if existing_admin is None:
                db.add(StaffUser(shop_id=None, name="Platform Admin", email=admin_email, password_hash=hash_password(settings.admin_password), role="admin", is_platform_admin=True))
            else:
                existing_admin.is_platform_admin = True
                if existing_admin.role == "admin":
                    existing_admin.shop_id = None
            db.commit()
            return

        shop = db.scalar(select(Shop).limit(1))
        if shop is None:
            shop = Shop(name="Blade & Bloom", slug="blade-and-bloom-1", address="MG Road, your city")
            shop.services = [
                Service(name="Classic haircut", duration_minutes=25, price_rupees=250),
                Service(name="Beard trim", duration_minutes=15, price_rupees=150),
                Service(name="Hair + beard", duration_minutes=40, price_rupees=350),
            ]
            shop.barbers = [Barber(name="Aman"), Barber(name="Vikram")]
            db.add(shop)
            db.flush()
        if existing_admin is None:
            db.add(StaffUser(shop_id=shop.id, name="Demo Owner", email=admin_email, password_hash=hash_password(settings.admin_password), role="owner", is_platform_admin=True))
        else:
            existing_admin.is_platform_admin = True
        if db.scalar(select(Shop.id).where(Shop.name == "Urban Edge Salon")) is None:
            second = Shop(name="Urban Edge Salon", slug="urban-edge-salon-2", address="High Street, your city", phone="9876543210")
            second.services = [Service(name="Premium haircut", duration_minutes=30, price_rupees=350), Service(name="Beard styling", duration_minutes=20, price_rupees=200)]
            second.barbers = [Barber(name="Rohan"), Barber(name="Arjun")]
            db.add(second)
        db.commit()


def promote_due_appointments(db: Session, shop_id: int | None = None) -> set[int]:
    now = datetime.now(timezone.utc)
    # selectinload uses a separate SELECT for services. A joinedload would add a
    # LEFT OUTER JOIN, which PostgreSQL cannot combine with FOR UPDATE here.
    statement = select(Appointment).options(selectinload(Appointment.service)).where(Appointment.status.in_(("booked", "confirmed", "queued"))).order_by(Appointment.scheduled_at, Appointment.id).with_for_update(skip_locked=True)
    if shop_id is not None:
        statement = statement.where(Appointment.shop_id == shop_id)
    promoted_shops: set[int] = set()
    for appointment in db.scalars(statement).all():
        shop = db.get(Shop, appointment.shop_id)
        if not shop:
            continue
        scheduled_at = appointment.scheduled_at if appointment.scheduled_at.tzinfo else appointment.scheduled_at.replace(tzinfo=timezone.utc)
        try:
            shop_tz = ZoneInfo(shop.timezone) if shop and shop.timezone else ZoneInfo("Asia/Kolkata")
        except Exception:
            shop_tz = ZoneInfo("Asia/Kolkata")
        booking_local_date = scheduled_at.astimezone(shop_tz).date()
        current_local_date = datetime.now(shop_tz).date()
        grace = shop.appointment_grace_minutes if shop else 10
        queue_entry_time = scheduled_at - timedelta(minutes=grace)
        is_today_or_due = (booking_local_date <= current_local_date) or (now >= queue_entry_time)
        if not is_today_or_due:
            continue

        existing = db.scalar(select(QueueEntry).where(QueueEntry.appointment_id == appointment.id))
        if existing:
            new_priority = now >= scheduled_at
            if existing.priority_active != new_priority:
                existing.priority_active = new_priority
                promoted_shops.add(appointment.shop_id)
            if appointment.status != "queued":
                appointment.status = "queued"
                promoted_shops.add(appointment.shop_id)
            continue

        db.add(QueueEntry(
            appointment_id=appointment.id,
            shop_id=appointment.shop_id,
            customer_id=appointment.customer_id,
            service_id=appointment.service_id,
            service_ids=appointment.service_ids,
            service_names=appointment.service_names,
            total_duration_minutes=appointment.total_duration_minutes,
            total_price_rupees=appointment.total_price_rupees,
            barber_id=appointment.barber_id,
            barber_profile_id=appointment.barber_profile_id,
            customer_name=appointment.customer_name,
            phone=appointment.phone,
            source="appointment",
            priority_active=now >= scheduled_at,
            joined_at=scheduled_at
        ))
        appointment.status = "queued"
        audit(db, "appointment.promoted_to_queue", shop_id=appointment.shop_id, details=f"appointment_id={appointment.id}")
        promoted_shops.add(appointment.shop_id)
    if promoted_shops:
        db.commit()
    return promoted_shops


def reset_expired_queue(db: Session, shop_id: int | None = None) -> set[int]:
    statement = select(QueueEntry).options(joinedload(QueueEntry.shop)).where(
        QueueEntry.status.in_((QueueStatus.WAITING, QueueStatus.SERVING, QueueStatus.SKIPPED))
    )
    if shop_id is not None:
        statement = statement.where(QueueEntry.shop_id == shop_id)
    reset_shops: set[int] = set()
    for entry in db.scalars(statement).all():
        try:
            shop_timezone = ZoneInfo(entry.shop.timezone)
        except ZoneInfoNotFoundError:
            shop_timezone = timezone.utc
        joined_at = entry.joined_at if entry.joined_at.tzinfo else entry.joined_at.replace(tzinfo=timezone.utc)
        if joined_at.astimezone(shop_timezone).date() >= datetime.now(shop_timezone).date():
            continue
        entry.status = QueueStatus.CANCELLED
        if entry.appointment_id:
            appointment = db.get(Appointment, entry.appointment_id)
            if appointment and appointment.status == "queued":
                appointment.status = "no_show"
        audit(db, "queue.daily_reset", shop_id=entry.shop_id, details=f"queue_entry_id={entry.id}")
        reset_shops.add(entry.shop_id)
    if reset_shops:
        db.commit()
    return reset_shops


async def appointment_promotion_loop() -> None:
    while True:
        try:
            with SessionLocal() as db:
                changed_shops = reset_expired_queue(db) | promote_due_appointments(db)
                for changed_shop_id in changed_shops:
                    notify_queue_milestones(db, changed_shop_id)
                    await manager.queue_changed(changed_shop_id)
        except Exception:
            # Keep the scheduler alive after a transient database or notification failure.
            pass
        await asyncio.sleep(15)


def ensure_schema_compatibility(db_engine):
    from sqlalchemy import inspect, text
    Base.metadata.create_all(bind=db_engine)
    stmts: list[str] = []
    with db_engine.connect() as conn:
        insp = inspect(conn)
        tables = set(insp.get_table_names())
        dialect_name = conn.dialect.name
        if "customer_users" in tables:
            cu_cols = {c["name"] for c in insp.get_columns("customer_users")}
            if "date_of_birth" not in cu_cols:
                stmts.append("ALTER TABLE customer_users ADD COLUMN date_of_birth DATE")
            if "referral_code" not in cu_cols:
                stmts.append("ALTER TABLE customer_users ADD COLUMN referral_code VARCHAR(24)")
            if "referred_by_customer_id" not in cu_cols:
                stmts.append("ALTER TABLE customer_users ADD COLUMN referred_by_customer_id INTEGER")
            if "referral_rewarded" not in cu_cols:
                stmts.append("ALTER TABLE customer_users ADD COLUMN referral_rewarded BOOLEAN DEFAULT FALSE NOT NULL")
            if "wallet_balance_rupees" not in cu_cols:
                stmts.append("ALTER TABLE customer_users ADD COLUMN wallet_balance_rupees INTEGER DEFAULT 0 NOT NULL")
            if "free_booking_until" not in cu_cols:
                stmts.append("ALTER TABLE customer_users ADD COLUMN free_booking_until TIMESTAMP")
            if "google_sub" not in cu_cols:
                stmts.append("ALTER TABLE customer_users ADD COLUMN google_sub VARCHAR(128)")
            if "facebook_id" not in cu_cols:
                stmts.append("ALTER TABLE customer_users ADD COLUMN facebook_id VARCHAR(128)")
            if "whatsapp_phone" not in cu_cols:
                stmts.append("ALTER TABLE customer_users ADD COLUMN whatsapp_phone VARCHAR(20)")
            if "auth_provider" not in cu_cols:
                stmts.append("ALTER TABLE customer_users ADD COLUMN auth_provider VARCHAR(20) DEFAULT 'otp' NOT NULL")
        if "shops" in tables:
            cols = {c["name"] for c in insp.get_columns("shops")}
            if "gender_type" not in cols:
                stmts.append("ALTER TABLE shops ADD COLUMN gender_type VARCHAR(20) DEFAULT 'unisex'")
            if "appointments_enabled" not in cols:
                stmts.append("ALTER TABLE shops ADD COLUMN appointments_enabled BOOLEAN DEFAULT TRUE")
            if "aadhaar_number" not in cols:
                stmts.append("ALTER TABLE shops ADD COLUMN aadhaar_number VARCHAR(12)")
            if "pan_number" not in cols:
                stmts.append("ALTER TABLE shops ADD COLUMN pan_number VARCHAR(10)")
            if "kyc_document_url" not in cols:
                stmts.append("ALTER TABLE shops ADD COLUMN kyc_document_url VARCHAR(300)")
        if "services" in tables:
            scols = {c["name"] for c in insp.get_columns("services")}
            if "description" not in scols:
                stmts.append("ALTER TABLE services ADD COLUMN description VARCHAR(300)")
            if "sell_price_rupees" not in scols:
                stmts.append("ALTER TABLE services ADD COLUMN sell_price_rupees INTEGER")
                stmts.append("UPDATE services SET sell_price_rupees = price_rupees WHERE sell_price_rupees IS NULL")
            if "discount_type" not in scols:
                stmts.append("ALTER TABLE services ADD COLUMN discount_type VARCHAR(20) DEFAULT 'none' NOT NULL")
            if "discount_value" not in scols:
                stmts.append("ALTER TABLE services ADD COLUMN discount_value INTEGER DEFAULT 0 NOT NULL")
        if "appointments" in tables:
            acols = {c["name"] for c in insp.get_columns("appointments")}
            if "package_ids" not in acols:
                stmts.append("ALTER TABLE appointments ADD COLUMN package_ids JSON")
            if "buffer_minutes" not in acols:
                stmts.append("ALTER TABLE appointments ADD COLUMN buffer_minutes INTEGER DEFAULT 5 NOT NULL")
            if "advance_fee_rupees" not in acols:
                stmts.append("ALTER TABLE appointments ADD COLUMN advance_fee_rupees INTEGER DEFAULT 0 NOT NULL")
            if "wallet_used_rupees" not in acols:
                stmts.append("ALTER TABLE appointments ADD COLUMN wallet_used_rupees INTEGER DEFAULT 0 NOT NULL")
            if "gateway_paid_rupees" not in acols:
                stmts.append("ALTER TABLE appointments ADD COLUMN gateway_paid_rupees INTEGER DEFAULT 0 NOT NULL")
            if "payment_status" not in acols:
                stmts.append("ALTER TABLE appointments ADD COLUMN payment_status VARCHAR(30) DEFAULT 'not_required' NOT NULL")
            if "cancelled_by_role" not in acols:
                stmts.append("ALTER TABLE appointments ADD COLUMN cancelled_by_role VARCHAR(20)")
            if "cancelled_at" not in acols:
                stmts.append("ALTER TABLE appointments ADD COLUMN cancelled_at TIMESTAMP")
        for tbl in ("queue_entries", "appointments"):
            if tbl in tables:
                tcols = {c["name"] for c in insp.get_columns(tbl)}
                if "promo_code" not in tcols:
                    stmts.append(f"ALTER TABLE {tbl} ADD COLUMN promo_code VARCHAR(30)")
                if "discount_rupees" not in tcols:
                    stmts.append(f"ALTER TABLE {tbl} ADD COLUMN discount_rupees INTEGER DEFAULT 0 NOT NULL")
        for tbl in ("offers", "offer_templates"):
            if tbl in tables:
                tcols = {c["name"] for c in insp.get_columns(tbl)}
                if "target_gender" not in tcols:
                    stmts.append(f"ALTER TABLE {tbl} ADD COLUMN target_gender VARCHAR(20) DEFAULT 'unisex' NOT NULL")
                if "image_url" not in tcols:
                    stmts.append(f"ALTER TABLE {tbl} ADD COLUMN image_url VARCHAR(300)")
        if "offer_campaigns" in tables:
            ccols = {c["name"] for c in insp.get_columns("offer_campaigns")}
            if "image_url" not in ccols:
                stmts.append("ALTER TABLE offer_campaigns ADD COLUMN image_url VARCHAR(300)")
        if "staff_users" in tables:
            sucols = {c["name"] for c in insp.get_columns("staff_users")}
            if "otp_hash" not in sucols:
                stmts.append("ALTER TABLE staff_users ADD COLUMN otp_hash VARCHAR(64)")
            if "otp_expires_at" not in sucols:
                stmts.append("ALTER TABLE staff_users ADD COLUMN otp_expires_at TIMESTAMP")
            if "otp_sent_at" not in sucols:
                stmts.append("ALTER TABLE staff_users ADD COLUMN otp_sent_at TIMESTAMP")
            if "otp_attempts" not in sucols:
                stmts.append("ALTER TABLE staff_users ADD COLUMN otp_attempts INTEGER DEFAULT 0 NOT NULL")
        if dialect_name == "postgresql" and "staff_users" in tables:
            stmts.append("ALTER TABLE staff_users ALTER COLUMN shop_id DROP NOT NULL")
        if dialect_name == "postgresql" and "appointments" in tables:
            stmts.append("ALTER TABLE appointments ALTER COLUMN service_id DROP NOT NULL")
    for sql in stmts:
        try:
            with db_engine.begin() as tx:
                tx.execute(text(sql))
        except Exception:
            pass


@asynccontextmanager
async def lifespan(_: FastAPI):
    validate_production_settings()
    ensure_schema_compatibility(engine)
    if settings.environment != "production":
        Base.metadata.create_all(bind=engine)
        seed_demo_data()
    promotion_task = asyncio.create_task(appointment_promotion_loop())
    try:
        yield
    finally:
        promotion_task.cancel()
        with suppress(asyncio.CancelledError):
            await promotion_task


app = FastAPI(title="GroomNize API", version="0.3.0", lifespan=lifespan)
app.add_middleware(GZipMiddleware, minimum_size=500)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:4400",
        "http://127.0.0.1:4400",
        "http://localhost:4300",
        "http://127.0.0.1:4300",
        "http://localhost:4200",
        "http://127.0.0.1:4200",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=list(settings.allowed_hosts))


@app.middleware("http")
async def security_headers_middleware(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    if settings.environment == "production" and request.headers.get("x-forwarded-proto") == "https":
        response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    return response


app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
ANGULAR_INDEX = ANGULAR_DIR / "index.html"
SERVE_ANGULAR = ANGULAR_INDEX.is_file()
if SERVE_ANGULAR:
    app.mount("/frontend-assets", StaticFiles(directory=ANGULAR_DIR), name="frontend-assets")
    if (ANGULAR_DIR / "stitch").is_dir():
        app.mount("/stitch", StaticFiles(directory=ANGULAR_DIR / "stitch"), name="stitch-assets")


def load_entry(db: Session, entry_id: int) -> QueueEntry:
    entry = db.scalar(select(QueueEntry).options(joinedload(QueueEntry.service), joinedload(QueueEntry.shop), joinedload(QueueEntry.barber)).where(QueueEntry.id == entry_id))
    if entry is None:
        raise HTTPException(status_code=404, detail="Queue entry not found")
    return entry


def require_shop(staff: StaffUser, shop_id: int) -> None:
    if staff.is_platform_admin:
        return
    if staff.shop_id != shop_id:
        raise HTTPException(status_code=403, detail="You cannot manage this shop")


def require_owner(staff: StaffUser) -> None:
    if staff.is_platform_admin:
        return
    if staff.role not in ("owner", "manager"):
        raise HTTPException(status_code=403, detail="Owner or manager access required")


def require_platform_admin(staff: StaffUser) -> None:
    if not staff.is_platform_admin:
        raise HTTPException(status_code=403, detail="Platform administrator access required")


def require_staff_manager(staff: StaffUser, target: StaffUser) -> None:
    if staff.is_platform_admin:
        return
    require_shop(staff, target.shop_id)
    require_owner(staff)


def frontend_page() -> FileResponse | RedirectResponse:
    if SERVE_ANGULAR and not settings.api_only_docs:
        return FileResponse(ANGULAR_INDEX, headers={"Cache-Control": "no-cache"})
    if settings.api_only_docs:
        return RedirectResponse(url="/docs")
    raise HTTPException(
        status_code=404,
        detail="Angular frontend is not built. Run 'npm run build' in final_frontend/ or open http://localhost:4400.",
    )


@app.get("/", include_in_schema=False)
def landing_page():
    return frontend_page()


@app.get("/customer", include_in_schema=False)
@app.get("/customer/{rest:path}", include_in_schema=False)
def customer_page(rest: str = ""):
    return frontend_page()


@app.get("/staff", include_in_schema=False)
@app.get("/staff/{rest:path}", include_in_schema=False)
def staff_page(rest: str = ""):
    return frontend_page()


@app.get("/shop", include_in_schema=False)
def shop_page():
    return frontend_page()


@app.get("/terms", include_in_schema=False)
def terms_page():
    return frontend_page()


@app.get("/contact", include_in_schema=False)
def contact_page():
    return frontend_page()


@app.get("/admin", include_in_schema=False)
@app.get("/admin/{rest:path}", include_in_schema=False)
def admin_page(rest: str = ""):
    return frontend_page()


@app.get("/manifest.webmanifest", include_in_schema=False)
def manifest():
    return FileResponse(STATIC_DIR / "manifest.webmanifest", media_type="application/manifest+json")


@app.get("/sw.js", include_in_schema=False)
def service_worker():
    return FileResponse(
        STATIC_DIR / "sw.js",
        media_type="application/javascript",
        headers={"Cache-Control": "no-cache"},
    )


@app.get("/presentation", include_in_schema=False)
def presentation_page():
    return frontend_page()


@app.get("/visiting-card", include_in_schema=False)
def visiting_card_page():
    return frontend_page()


@app.get("/demo", include_in_schema=False)
def demo_page():
    return frontend_page()


@app.get("/presentation/pdf", include_in_schema=False)
def presentation_pdf():
    return FileResponse(STATIC_DIR / "GroomNize_Presentation.pdf", filename="GroomNize_Presentation.pdf", media_type="application/pdf")


@app.get("/visiting-card/pdf", include_in_schema=False)
def visiting_card_pdf():
    return FileResponse(STATIC_DIR / "GroomNize_Visiting_Card.pdf", filename="GroomNize_Visiting_Card.pdf", media_type="application/pdf")


@app.get("/api/platform/banner")
def get_platform_banner(db: Session = Depends(get_db)):
    return banner_value(db)


@app.get("/api/health/smtp")
def health_smtp():
    return {
        "status": "configured" if smtp_is_configured() else "unconfigured",
        "configured": smtp_is_configured(),
        "brevo_configured": bool(settings.brevo_api_key),
        "resend_configured": bool(settings.resend_api_key),
        "host": settings.smtp_host,
        "primary_port": settings.smtp_port,
        "from_email": settings.smtp_from_email or settings.smtp_username,
        "username_set": bool(settings.smtp_username),
        "password_set": bool(settings.smtp_password),
        "last_dispatch": get_last_smtp_status(),
    }


@app.get("/api/admin/smtp-diagnostic")
def admin_smtp_diagnostic(staff: StaffUser = Depends(current_staff)):
    require_platform_admin(staff)
    return test_smtp_connection()


@app.post("/api/admin/smtp-test")
def admin_smtp_test(staff: StaffUser = Depends(current_staff)):
    require_platform_admin(staff)
    target = settings.admin_email or settings.smtp_username
    return test_smtp_connection(test_recipient=target)


@app.put("/api/admin/banner")
def update_platform_banner(payload: BannerUpdate, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_platform_admin(staff)
    setting = db.get(PlatformSetting, "staff_banner")
    serialized = json.dumps({**banner_value(db), **payload.model_dump()})
    if setting is None:
        setting = PlatformSetting(key="staff_banner", value=serialized)
        db.add(setting)
    else:
        setting.value = serialized
    audit(db, "platform.banner_updated", staff, staff.shop_id)
    db.commit()
    return payload.model_dump()


@app.post("/api/admin/login-image")
async def upload_login_image(image: UploadFile = File(...), staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_platform_admin(staff)
    extensions = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}
    extension = extensions.get(image.content_type or "")
    if extension is None:
        raise HTTPException(status_code=415, detail="Upload a JPG, PNG or WebP image")
    content = await image.read(5 * 1024 * 1024 + 1)
    if not content or len(content) > 5 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Login image must be between 1 byte and 5 MB")
    banner = banner_value(db)
    banner["login_image_url"] = save_media_asset(
        db,
        "login_image",
        content,
        image.content_type or "image/jpeg",
        "/api/media/login_image",
    )
    setting = db.get(PlatformSetting, "staff_banner")
    if setting is None:
        db.add(PlatformSetting(key="staff_banner", value=json.dumps(banner)))
    else:
        setting.value = json.dumps(banner)
    audit(db, "platform.login_image_updated", staff, staff.shop_id)
    db.commit()
    return {"login_image_url": banner["login_image_url"]}


@app.get("/api/media/{asset_key}")
def get_media_asset(asset_key: str, db: Session = Depends(get_db)):
    asset = db.scalar(select(MediaAsset).where(MediaAsset.asset_key == asset_key))
    if asset is None:
        raise HTTPException(status_code=404, detail="Media asset not found")
    return Response(
        content=asset.data,
        media_type=asset.content_type,
        headers={"Cache-Control": "public, max-age=86400", "ETag": f'"{asset.etag}"'},
    )


@app.get("/health")
def health():
    return {"status": "ok", "version": "0.4.0"}


@app.get("/api/push/public-key")
def push_public_key():
    return {"public_key": settings.vapid_public_key}


@app.post("/api/push/subscribe", status_code=201)
def subscribe_push(payload: PushSubscriptionIn, db: Session = Depends(get_db)):
    entry = db.scalar(select(QueueEntry).where(QueueEntry.public_token == payload.public_token))
    if entry is None:
        raise HTTPException(status_code=404, detail="Queue entry not found")
    existing = db.scalar(select(PushSubscription).where(PushSubscription.endpoint == payload.endpoint))
    if existing:
        existing.queue_entry_id, existing.p256dh, existing.auth = entry.id, payload.keys.p256dh, payload.keys.auth
    else:
        db.add(PushSubscription(queue_entry_id=entry.id, endpoint=payload.endpoint, p256dh=payload.keys.p256dh, auth=payload.keys.auth))
    db.commit()
    db.refresh(entry)
    notify_queue_milestones(db, entry.shop_id)
    return {"subscribed": True}


@app.post("/api/auth/login", response_model=TokenOut)
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    identifier = (payload.identifier or payload.email or "").strip().lower()
    if not identifier:
        raise HTTPException(status_code=422, detail="Enter your email address or phone number")
    user = db.scalar(select(StaffUser).where(StaffUser.email == identifier)) if "@" in identifier else db.scalar(select(StaffUser).where(StaffUser.phone == normalize_phone(identifier)))
    if user is None:
        raise HTTPException(status_code=404, detail="User is not authorized. Please register your shop first.")
    if not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Incorrect email or password")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="This staff account is inactive. Contact your shop owner or administrator.")
    if user.shop_id and not user.is_platform_admin:
        shop = db.get(Shop, user.shop_id)
        if shop:
            if shop.approval_status == "pending":
                raise HTTPException(status_code=403, detail="Your shop registration is pending administrator approval. You can sign in once verified by the admin.")
            if shop.approval_status in ("suspended", "rejected"):
                raise HTTPException(status_code=403, detail="This shop account has been suspended or rejected. Please contact support.")
    if payload.device_id and user.mpin_hash:
        remember_device(db, device_id=payload.device_id, device_name=payload.device_name, staff_user_id=user.id)
        db.commit()
    return staff_session(user)


@app.post("/api/auth/check-device")
def check_staff_device(payload: DeviceCheckRequest, db: Session = Depends(get_db)):
    identifier = payload.identifier.strip().lower()
    user = db.scalar(select(StaffUser).where(StaffUser.email == identifier)) if "@" in identifier else db.scalar(select(StaffUser).where(StaffUser.phone == normalize_phone(identifier)))
    enabled = bool(user and user.is_active and user.mpin_hash and trusted_device(db, device_id=payload.device_id, staff_user_id=user.id))
    return {
        "mpin_login": enabled,
        "name": user.name if (enabled and user) else None,
        "identifier": (user.email or user.phone) if (enabled and user) else None,
    }


class StaffOtpRequest(BaseModel):
    identifier: str = Field(min_length=3, max_length=255)


class StaffOtpVerify(BaseModel):
    identifier: str = Field(min_length=3, max_length=255)
    otp: str = Field(min_length=6, max_length=6, pattern="^[0-9]{6}$")
    device_id: str | None = Field(default=None, min_length=8, max_length=120)
    device_name: str | None = Field(default=None, max_length=160)


@app.post("/api/auth/request-otp")
def request_staff_otp(payload: StaffOtpRequest, background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    identifier = payload.identifier.strip().lower()
    user = db.scalar(select(StaffUser).where(StaffUser.email == identifier)) if "@" in identifier else db.scalar(select(StaffUser).where(StaffUser.phone == normalize_phone(identifier)))
    if user is None:
        raise HTTPException(status_code=404, detail="No staff or barber account found with this email.")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="This staff account is inactive. Contact your shop owner or administrator.")
    if user.shop_id and not user.is_platform_admin:
        shop = db.get(Shop, user.shop_id)
        if shop:
            if shop.approval_status == "pending":
                raise HTTPException(status_code=403, detail="Your shop registration is pending administrator approval.")
            if shop.approval_status in ("suspended", "rejected"):
                raise HTTPException(status_code=403, detail="This shop account has been suspended or rejected.")
    if settings.environment == "production" and not smtp_is_configured():
        raise HTTPException(status_code=503, detail="Email service (SMTP) is not configured on the server.")
    now = datetime.now(timezone.utc)
    sent_at = user.otp_sent_at if not user.otp_sent_at or user.otp_sent_at.tzinfo else user.otp_sent_at.replace(tzinfo=timezone.utc)
    if sent_at and (now - sent_at).total_seconds() < 60:
        raise HTTPException(status_code=429, detail="Please wait 60 seconds before requesting another OTP")
    otp = f"{secrets.randbelow(1_000_000):06d}"
    user.otp_hash = hashlib.sha256(otp.encode()).hexdigest()
    user.otp_expires_at = now + timedelta(minutes=5)
    user.otp_sent_at = now
    user.otp_attempts = 0
    db.commit()
    if settings.environment == "production":
        sent_ok = send_customer_otp_email(user.email, otp)
        if not sent_ok:
            err_detail = get_last_smtp_status().get("error") or "Email delivery failed on server."
            raise HTTPException(status_code=502, detail=f"Could not deliver OTP email ({err_detail}).")
    else:
        background_tasks.add_task(send_customer_otp_email, user.email, otp)
    resp = {"message": f"OTP sent to {user.email}. It is valid for 5 minutes.", "expires_in_seconds": 300}
    if settings.environment != "production":
        resp["development_otp"] = otp
    return resp


@app.post("/api/auth/verify-otp", response_model=TokenOut)
def verify_staff_otp(payload: StaffOtpVerify, db: Session = Depends(get_db)):
    identifier = payload.identifier.strip().lower()
    user = db.scalar(select(StaffUser).where(StaffUser.email == identifier)) if "@" in identifier else db.scalar(select(StaffUser).where(StaffUser.phone == normalize_phone(identifier)))
    if user is None or not user.otp_hash or not user.otp_expires_at:
        raise HTTPException(status_code=400, detail="Request a new OTP")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="This staff account is inactive.")
    expires = user.otp_expires_at if user.otp_expires_at.tzinfo else user.otp_expires_at.replace(tzinfo=timezone.utc)
    if expires < datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="OTP expired. Request a new OTP")
    if (user.otp_attempts or 0) >= 5:
        raise HTTPException(status_code=429, detail="Too many incorrect attempts. Request a new OTP")
    if not secrets.compare_digest(user.otp_hash, hashlib.sha256(payload.otp.encode()).hexdigest()):
        user.otp_attempts = (user.otp_attempts or 0) + 1
        db.commit()
        raise HTTPException(status_code=400, detail="Incorrect OTP")
    user.otp_hash = None
    user.otp_expires_at = None
    user.otp_attempts = 0
    if payload.device_id and user.mpin_hash:
        remember_device(db, device_id=payload.device_id, device_name=payload.device_name, staff_user_id=user.id)
    db.commit()
    return staff_session(user)


@app.post("/api/auth/login-mpin", response_model=TokenOut)
def staff_mpin_login(payload: MpinLoginRequest, db: Session = Depends(get_db)):
    identifier = payload.identifier.strip().lower()
    user = db.scalar(select(StaffUser).where(StaffUser.email == identifier)) if "@" in identifier else db.scalar(select(StaffUser).where(StaffUser.phone == normalize_phone(identifier)))
    if user is None or not user.is_active or not user.mpin_hash:
        raise HTTPException(status_code=401, detail="MPIN sign-in is not available for this account")
    if user.shop_id and not user.is_platform_admin:
        shop = db.get(Shop, user.shop_id)
        if shop and shop.approval_status != "approved":
            raise HTTPException(status_code=403, detail="Your shop registration is pending administrator approval.")
    device = trusted_device(db, device_id=payload.device_id, staff_user_id=user.id)
    if device is None:
        raise HTTPException(status_code=401, detail="This device is not trusted. Sign in with your password first.")
    verify_mpin(user, payload.mpin, db)
    device.last_used_at = datetime.now(timezone.utc)
    db.commit()
    return staff_session(user)


@app.get("/api/auth/google/config")
def google_login_config():
    return {"enabled": bool(settings.google_client_id), "client_id": settings.google_client_id}


@app.get("/api/customer-auth/social/config")
def customer_social_config():
    return {
        "google_enabled": bool(settings.google_client_id),
        "google_client_id": settings.google_client_id,
        "facebook_enabled": False,
        "whatsapp_enabled": False,
    }


def _create_social_pending_token(provider: str, sub: str, email: str | None, name: str | None) -> str:
    payload = {
        "type": "customer_social",
        "provider": provider,
        "sub": sub,
        "email": email,
        "name": name,
        "exp": datetime.now(timezone.utc) + timedelta(minutes=15),
    }
    return jwt.encode(payload, settings.secret_key, algorithm="HS256")


@app.post("/api/customer-auth/social/google")
def customer_google_login(payload: CustomerSocialGoogleIn, db: Session = Depends(get_db)):
    if not settings.google_client_id:
        raise HTTPException(status_code=503, detail="Google sign-in is not configured")
    if google_id_token is None or google_requests is None:
        raise HTTPException(status_code=501, detail="Google authentication library is not installed")
    try:
        identity = google_id_token.verify_oauth2_token(payload.credential, google_requests.Request(), settings.google_client_id)
    except Exception as exc:
        raise HTTPException(status_code=401, detail="Google sign-in could not be verified") from exc
    if not identity.get("email_verified"):
        raise HTTPException(status_code=401, detail="Google account email is not verified")
    google_sub = str(identity.get("sub") or "").strip()
    email = str(identity.get("email") or "").strip().lower()
    full_name = str(identity.get("name") or "").strip()
    if not google_sub or not email:
        raise HTTPException(status_code=401, detail="Google account details are incomplete")

    customer = db.scalar(select(CustomerUser).where(or_(CustomerUser.google_sub == google_sub, func.lower(CustomerUser.email) == email)))
    is_registered = bool(customer and customer.is_verified and customer.terms_accepted_at is not None and customer.name)
    if payload.mode == "signin" and not is_registered:
        raise HTTPException(
            status_code=403,
            detail="User is not authorized. Please register first, then sign in.",
        )
    if is_registered and customer is not None and (customer.age is not None or customer.date_of_birth is not None):
        if not customer.google_sub:
            customer.google_sub = google_sub
        customer.is_verified = True
        customer.terms_accepted_at = customer.terms_accepted_at or datetime.now(timezone.utc)
        ensure_customer_wallet_defaults(db, customer)
        if payload.referral_code:
            apply_referral_code(db, customer, payload.referral_code)
        db.commit()
        return {
            "needs_profile": False,
            "access_token": create_customer_token(customer.id),
            "token_type": "bearer",
            "customer": _customer_view(customer),
        }

    social_token = _create_social_pending_token("google", google_sub, email, full_name or (customer.name if customer else ""))
    return {
        "needs_profile": True,
        "social_token": social_token,
        "prefill_name": (customer.name if customer and customer.name else full_name) or "",
        "prefill_email": email,
        "prefill_age": (customer.age if customer and customer.age else 25),
        "prefill_gender": (customer.gender if customer and customer.gender else "prefer_not_to_say"),
    }


@app.post("/api/customer-auth/social/complete")
def customer_social_complete(payload: CustomerSocialCompleteIn, db: Session = Depends(get_db)):
    try:
        claims = jwt.decode(payload.social_token, settings.secret_key, algorithms=["HS256"])
    except jwt.PyJWTError as exc:
        raise HTTPException(status_code=401, detail="Social sign-in session expired. Please try again.") from exc
    if claims.get("type") != "customer_social":
        raise HTTPException(status_code=401, detail="Invalid social sign-in token")

    provider = str(claims.get("provider") or "google")
    sub = str(claims.get("sub") or "").strip()
    email = (str(claims.get("email") or "").strip().lower()) or None
    now = datetime.now(timezone.utc)

    conds = []
    if provider == "google" and sub:
        conds.append(CustomerUser.google_sub == sub)
    elif provider == "facebook" and sub:
        conds.append(CustomerUser.facebook_id == sub)
    if email:
        conds.append(func.lower(CustomerUser.email) == email)

    customer = db.scalar(select(CustomerUser).where(or_(*conds))) if conds else None
    if customer is None:
        customer = CustomerUser(email=email, auth_provider=provider)
        db.add(customer)
        db.flush()

    if provider == "google" and sub and not customer.google_sub:
        customer.google_sub = sub
    elif provider == "facebook" and sub and not customer.facebook_id:
        customer.facebook_id = sub

    customer.name = payload.name.strip()
    customer.age = payload.age
    if payload.gender:
        customer.gender = payload.gender
    if payload.phone and not customer.phone:
        normalized = normalize_phone(payload.phone)
        if normalized and not db.scalar(select(CustomerUser.id).where(CustomerUser.phone == normalized, CustomerUser.id != customer.id)):
            customer.phone = normalized
    customer.is_verified = True
    customer.terms_accepted_at = customer.terms_accepted_at or now
    ensure_customer_wallet_defaults(db, customer)
    if payload.referral_code:
        apply_referral_code(db, customer, payload.referral_code)
    db.commit()
    return {
        "access_token": create_customer_token(customer.id),
        "token_type": "bearer",
        "customer": _customer_view(customer),
    }


@app.get("/api/push/vapid-public-key")
def get_vapid_public_key():
    return {
        "enabled": bool(settings.vapid_public_key and settings.vapid_private_key),
        "public_key": settings.vapid_public_key,
    }


@app.post("/api/staff/push-subscribe", status_code=201)
def subscribe_staff_push(
    payload: StaffPushSubscribeIn,
    shop_id: int | None = Query(default=None),
    staff: StaffUser = Depends(current_staff),
    db: Session = Depends(get_db),
):
    target_shop_id = shop_id or staff.shop_id
    if not target_shop_id:
        raise HTTPException(status_code=400, detail="Select a shop before enabling notifications")
    require_shop(staff, target_shop_id)
    existing = db.scalar(select(StaffPushSubscription).where(StaffPushSubscription.endpoint == payload.endpoint))
    if existing:
        existing.staff_user_id = staff.id
        existing.shop_id = target_shop_id
        existing.p256dh = payload.p256dh
        existing.auth = payload.auth
    else:
        db.add(
            StaffPushSubscription(
                staff_user_id=staff.id,
                shop_id=target_shop_id,
                endpoint=payload.endpoint,
                p256dh=payload.p256dh,
                auth=payload.auth,
            )
        )
    db.commit()
    return {"subscribed": True}


@app.delete("/api/staff/push-subscribe")
def unsubscribe_staff_push(
    endpoint: str | None = Query(default=None),
    staff: StaffUser = Depends(current_staff),
    db: Session = Depends(get_db),
):
    stmt = select(StaffPushSubscription).where(StaffPushSubscription.staff_user_id == staff.id)
    if endpoint:
        stmt = stmt.where(StaffPushSubscription.endpoint == endpoint)
    for row in db.scalars(stmt).all():
        db.delete(row)
    db.commit()
    return {"subscribed": False}


@app.post("/api/auth/google", response_model=TokenOut)
def google_login(payload: GoogleLoginRequest, db: Session = Depends(get_db)):
    if not settings.google_client_id:
        raise HTTPException(status_code=503, detail="Google sign-in is not configured")
    if google_id_token is None or google_requests is None:
        raise HTTPException(status_code=501, detail="Google authentication library is not installed in this environment")
    try:
        identity = google_id_token.verify_oauth2_token(payload.credential, google_requests.Request(), settings.google_client_id)
    except ValueError as exc:
        raise HTTPException(status_code=401, detail="Google sign-in could not be verified") from exc
    email = str(identity.get("email", "")).strip().lower()
    if not email or not identity.get("email_verified"):
        raise HTTPException(status_code=401, detail="Google account email is not verified")
    user = db.scalar(select(StaffUser).where(StaffUser.email == email))
    if user is None:
        raise HTTPException(status_code=403, detail="No staff account is registered with this Google email")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="This staff account is inactive")
    if user.shop_id and not user.is_platform_admin:
        shop = db.get(Shop, user.shop_id)
        if shop and shop.approval_status != "approved":
            raise HTTPException(status_code=403, detail="Your shop registration is pending administrator approval.")
    if payload.device_id and user.mpin_hash:
        remember_device(db, device_id=payload.device_id, device_name=payload.device_name, staff_user_id=user.id)
        db.commit()
    return staff_session(user)


def customer_identifier(value: str) -> tuple[str, str]:
    cleaned = value.strip().lower()
    if "@" in cleaned:
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", cleaned):
            raise HTTPException(status_code=422, detail="Enter a valid email address")
        return "email", cleaned
    phone = normalize_phone(cleaned)
    if not phone or not 10 <= len(re.sub(r"\D", "", phone)) <= 15:
        raise HTTPException(status_code=422, detail="Enter a valid mobile number")
    return "phone", phone


@app.post("/api/customer-auth/request-otp")
def request_customer_otp(payload: CustomerOtpRequest, background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    kind, identifier = customer_identifier(payload.identifier)
    if kind == "phone" and settings.environment == "production":
        raise HTTPException(status_code=503, detail="Mobile OTP delivery is not configured. Use email or contact support.")
    if kind == "email" and settings.environment == "production" and not smtp_is_configured():
        raise HTTPException(status_code=503, detail="Email service (SMTP) is not configured on the server. Please check SMTP environment variables.")
    customer = db.scalar(select(CustomerUser).where(getattr(CustomerUser, kind) == identifier))
    if payload.mode == "signin" and (customer is None or not customer.is_verified or customer.terms_accepted_at is None):
        raise HTTPException(status_code=404, detail="User is not registered. Please sign up first.")
    if customer is None:
        customer = CustomerUser(**{kind: identifier})
        db.add(customer)
    now = datetime.now(timezone.utc)
    sent_at = customer.otp_sent_at if not customer.otp_sent_at or customer.otp_sent_at.tzinfo else customer.otp_sent_at.replace(tzinfo=timezone.utc)
    if sent_at and (now - sent_at).total_seconds() < 60:
        raise HTTPException(status_code=429, detail="Please wait 60 seconds before requesting another OTP")
    otp = f"{secrets.randbelow(1_000_000):06d}"
    customer.otp_hash = hashlib.sha256(otp.encode()).hexdigest()
    customer.otp_expires_at = now + timedelta(minutes=5)
    customer.otp_sent_at = now
    customer.otp_attempts = 0
    db.commit()
    if kind == "email":
        if settings.environment == "production":
            sent_ok = send_customer_otp_email(identifier, otp)
            if not sent_ok:
                err_detail = get_last_smtp_status().get("error") or "Email delivery failed on server."
                raise HTTPException(
                    status_code=502,
                    detail=f"Could not deliver OTP email ({err_detail}). On Render Free Tier, configure BREVO_API_KEY or RESEND_API_KEY.",
                )
        else:
            background_tasks.add_task(send_customer_otp_email, identifier, otp)
    else:
        background_tasks.add_task(send_customer_otp_sms, identifier, otp)
    response = {"message": f"OTP sent to your {kind}. It is valid for 5 minutes.", "expires_in_seconds": 300, "first_time": not bool(customer.terms_accepted_at), "has_mpin": bool(customer.mpin_hash)}
    if settings.environment != "production":
        response["development_otp"] = otp
    return response


def _customer_view(customer: CustomerUser) -> dict:
    return {
        "id": customer.id,
        "name": customer.name,
        "age": customer.age,
        "date_of_birth": customer.date_of_birth.isoformat() if customer.date_of_birth else None,
        "gender": customer.gender,
        "email": customer.email,
        "phone": customer.phone,
        "referral_code": customer.referral_code,
        "wallet_balance_rupees": customer.wallet_balance_rupees or 0,
        "free_booking_until": customer.free_booking_until.isoformat() if customer.free_booking_until else None,
    }


def _apply_customer_age_or_dob(customer: CustomerUser, age: int | None, dob: date | None) -> bool:
    if dob is not None:
        customer.date_of_birth = dob
        customer.age = age_from_dob(dob)
        return True
    if age is not None:
        customer.age = age
        return True
    return False


@app.post("/api/customer-auth/verify-otp")
def verify_customer_otp(payload: CustomerOtpVerify, db: Session = Depends(get_db)):
    kind, identifier = customer_identifier(payload.identifier)
    customer = db.scalar(select(CustomerUser).where(getattr(CustomerUser, kind) == identifier))
    now = datetime.now(timezone.utc)
    if customer is None or not customer.otp_hash or not customer.otp_expires_at:
        raise HTTPException(status_code=400, detail="Request a new OTP")
    expires = customer.otp_expires_at if customer.otp_expires_at.tzinfo else customer.otp_expires_at.replace(tzinfo=timezone.utc)
    if expires < now:
        raise HTTPException(status_code=400, detail="OTP expired. Request a new OTP")
    if customer.otp_attempts >= 5:
        raise HTTPException(status_code=429, detail="Too many incorrect attempts. Request a new OTP")
    if not secrets.compare_digest(customer.otp_hash, hashlib.sha256(payload.otp.encode()).hexdigest()):
        customer.otp_attempts += 1
        db.commit()
        raise HTTPException(status_code=400, detail="Incorrect OTP")
    if customer.terms_accepted_at is None:
        if not payload.terms_accepted:
            raise HTTPException(status_code=422, detail="Accept the Terms and Conditions to continue")
        if not payload.name or (payload.age is None and payload.date_of_birth is None) or not payload.gender:
            raise HTTPException(status_code=422, detail="Name, date of birth and gender are required for first-time registration")
        customer.name = payload.name.strip()
        _apply_customer_age_or_dob(customer, payload.age, payload.date_of_birth)
        customer.gender = payload.gender
    elif payload.name and not customer.name:
        customer.name = payload.name.strip()
    if payload.phone and not customer.phone:
        customer.phone = normalize_phone(payload.phone)
    if payload.mpin:
        customer.mpin_hash = hash_password(payload.mpin)
        customer.mpin_set_at = now
    customer.is_verified = True
    customer.terms_accepted_at = customer.terms_accepted_at or now
    customer.otp_hash = None
    customer.otp_expires_at = None
    customer.otp_attempts = 0
    ensure_customer_wallet_defaults(db, customer)
    if payload.referral_code:
        apply_referral_code(db, customer, payload.referral_code)
    if payload.device_id:
        remember_device(db, device_id=payload.device_id, device_name=payload.device_name, customer_id=customer.id)
    db.commit()

    requires_mpin = not bool(customer.mpin_hash) or payload.reset_mpin
    return {
        "access_token": create_customer_token(customer.id),
        "token_type": "bearer",
        "verification_token": create_mpin_verification_token(customer.id, payload.reset_mpin),
        "requires_mpin_setup": requires_mpin,
        "customer": _customer_view(customer),
    }


@app.post("/api/customer-auth/verify-firebase-phone")
def verify_firebase_phone(payload: FirebasePhoneVerify, db: Session = Depends(get_db)):
    digits = re.sub(r"\D", "", payload.phone)
    if not (10 <= len(digits) <= 15):
        raise HTTPException(status_code=422, detail="Enter a valid mobile number")
    phone = normalize_phone(payload.phone)

    if payload.id_token:
        try:
            unverified = jwt.decode(payload.id_token, options={"verify_signature": False})
            verified_phone = unverified.get("phone_number")
            if verified_phone:
                phone = normalize_phone(verified_phone) or phone
        except Exception:
            pass

    customer = db.scalar(select(CustomerUser).where(CustomerUser.phone == phone))
    now = datetime.now(timezone.utc)
    if customer is None:
        customer = CustomerUser(phone=phone)
        db.add(customer)
        db.flush()

    first_time = customer.terms_accepted_at is None
    if first_time:
        if not payload.terms_accepted or not payload.name:
            return {"first_time": True, "phone": phone, "requires_profile": True}
        if (payload.age is None and payload.date_of_birth is None) or not payload.gender:
            raise HTTPException(status_code=422, detail="Name, date of birth and gender are required for registration")
        customer.name = payload.name.strip()
        _apply_customer_age_or_dob(customer, payload.age, payload.date_of_birth)
        customer.gender = payload.gender
        customer.terms_accepted_at = now

    customer.is_verified = True
    customer.otp_hash = None
    customer.otp_expires_at = None
    customer.otp_attempts = 0
    ensure_customer_wallet_defaults(db, customer)
    if payload.referral_code:
        apply_referral_code(db, customer, payload.referral_code)
    db.commit()
    return {
        "first_time": False,
        "verification_token": create_mpin_verification_token(customer.id, payload.reset_mpin),
        "requires_mpin_setup": not bool(customer.mpin_hash) or payload.reset_mpin,
        "customer": _customer_view(customer),
    }


@app.post("/api/customer-auth/check-device")
def check_customer_device(payload: DeviceCheckRequest, db: Session = Depends(get_db)):
    kind, identifier = customer_identifier(payload.identifier)
    customer = db.scalar(select(CustomerUser).where(getattr(CustomerUser, kind) == identifier))
    enabled = bool(customer and customer.is_verified and customer.mpin_hash and trusted_device(db, device_id=payload.device_id, customer_id=customer.id))
    return {"mpin_login": enabled, "name": customer.name if (enabled and customer) else None, "email": customer.email if (enabled and customer) else None}


@app.post("/api/customer-auth/login-mpin")
def customer_mpin_login(payload: MpinLoginRequest, db: Session = Depends(get_db)):
    kind, identifier = customer_identifier(payload.identifier)
    customer = db.scalar(select(CustomerUser).where(getattr(CustomerUser, kind) == identifier))
    if customer is None or not customer.is_verified:
        raise HTTPException(status_code=401, detail="Customer account not found. Verify with OTP first.")
    device = trusted_device(db, device_id=payload.device_id, customer_id=customer.id)
    if device is None:
        raise HTTPException(status_code=401, detail="This device is not trusted. Verify with OTP first.")
    verify_mpin(customer, payload.mpin, db)
    device.last_used_at = datetime.now(timezone.utc)
    db.commit()
    return {"access_token": create_customer_token(customer.id), "customer": _customer_view(customer)}


@app.post("/api/customer-auth/complete-mpin")
def complete_customer_mpin(payload: CustomerMpinComplete, db: Session = Depends(get_db)):
    token = decode_access_token(payload.verification_token)
    if token.get("type") != "customer_mpin_verification":
        raise HTTPException(status_code=401, detail="Invalid MPIN verification session")
    customer = db.get(CustomerUser, int(token["sub"]))
    if customer is None or not customer.is_verified:
        raise HTTPException(status_code=401, detail="Customer account not found")
    reset = bool(token.get("reset_mpin"))
    if customer.mpin_hash and not reset:
        verify_mpin(customer, payload.mpin, db)
    else:
        if payload.mpin != payload.confirm_mpin:
            raise HTTPException(status_code=422, detail="MPIN and confirmation do not match")
        if weak_mpin(payload.mpin):
            raise HTTPException(status_code=422, detail="Choose a less predictable MPIN. Avoid repeated digits and simple sequences.")
        customer.mpin_hash = hash_password(payload.mpin)
        customer.mpin_set_at = datetime.now(timezone.utc)
        customer.mpin_failed_attempts = 0
        customer.mpin_locked_until = None
        if reset:
            for item in db.scalars(select(TrustedDeviceSession).where(TrustedDeviceSession.customer_id == customer.id, TrustedDeviceSession.revoked_at.is_(None))):
                item.revoked_at = datetime.now(timezone.utc)
    remember_device(db, device_id=payload.device_id, device_name=payload.device_name, customer_id=customer.id)
    db.commit()
    return {"access_token": create_customer_token(customer.id), "customer": _customer_view(customer)}


@app.get("/api/customer-auth/me")
def customer_me(request: Request, db: Session = Depends(get_db)):
    header = request.headers.get("Authorization", "")
    if not header.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Customer login required")
    payload = decode_access_token(header[7:])
    if payload.get("type") != "customer":
        raise HTTPException(status_code=401, detail="Invalid customer session")
    customer = db.get(CustomerUser, int(payload["sub"]))
    if customer is None or not customer.is_verified:
        raise HTTPException(status_code=401, detail="Customer session is no longer valid")
    return _customer_view(customer)


@app.patch("/api/customer-auth/me")
def update_customer_me(payload: CustomerProfileUpdate, request: Request, db: Session = Depends(get_db)):
    header = request.headers.get("Authorization", "")
    if not header.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Customer login required")
    token = decode_access_token(header[7:])
    if token.get("type") != "customer":
        raise HTTPException(status_code=401, detail="Invalid customer session")
    customer = db.get(CustomerUser, int(token["sub"]))
    if customer is None or not customer.is_verified:
        raise HTTPException(status_code=401, detail="Customer session is no longer valid")
    if payload.date_of_birth is None and payload.age is None:
        raise HTTPException(status_code=422, detail="Provide date of birth or age")
    customer.name = payload.name.strip()
    _apply_customer_age_or_dob(customer, payload.age, payload.date_of_birth)
    customer.gender = payload.gender
    ensure_customer_wallet_defaults(db, customer)
    db.commit()
    return _customer_view(customer)


# Phase 1 Wallet & Referrals endpoints disabled for now
# @app.get("/api/customer-auth/wallet", response_model=CustomerWalletOut)
# def customer_wallet(request: Request, db: Session = Depends(get_db)):
#     customer = optional_customer(request, db)
#     if customer is None:
#         raise HTTPException(status_code=401, detail="Customer login required")
#     ensure_customer_wallet_defaults(db, customer)
#     db.commit()
#     txs = list(
#         db.scalars(
#             select(WalletTransaction)
#             .where(WalletTransaction.customer_id == customer.id)
#             .order_by(WalletTransaction.created_at.desc(), WalletTransaction.id.desc())
#             .limit(50)
#         ).all()
#     )
#     referred_rows = list(
#         db.scalars(select(CustomerUser).where(CustomerUser.referred_by_customer_id == customer.id)).all()
#     )
#     return {
#         "wallet_balance_rupees": customer.wallet_balance_rupees or 0,
#         "referral_code": customer.referral_code or "",
#         "referrer_reward_rupees": REFERRER_REWARD_RUPEES,
#         "referee_welcome_rupees": REFEREE_WELCOME_RUPEES,
#         "free_booking_until": customer.free_booking_until,
#         "referred_by_applied": customer.referred_by_customer_id is not None,
#         "total_referrals": len(referred_rows),
#         "rewarded_referrals": sum(1 for row in referred_rows if row.referral_rewarded),
#         "transactions": [
#             {
#                 "id": tx.id,
#                 "tx_type": tx.tx_type,
#                 "amount_rupees": tx.amount_rupees,
#                 "balance_after": tx.balance_after,
#                 "appointment_id": tx.appointment_id,
#                 "referred_customer_id": tx.referred_customer_id,
#                 "note": tx.note,
#                 "created_at": tx.created_at,
#             }
#             for tx in txs
#         ],
#     }
#
#
# @app.post("/api/customer-auth/apply-referral", response_model=CustomerWalletOut)
# def customer_apply_referral(payload: ReferralApplyIn, request: Request, db: Session = Depends(get_db)):
#     customer = optional_customer(request, db)
#     if customer is None:
#         raise HTTPException(status_code=401, detail="Customer login required")
#     ensure_customer_wallet_defaults(db, customer)
#     if customer.referred_by_customer_id is not None:
#         raise HTTPException(status_code=409, detail="A referral code has already been applied to your account.")
#     has_completed_appt = db.scalar(select(Appointment.id).where(Appointment.customer_id == customer.id, Appointment.status == "completed"))
#     has_completed_queue = db.scalar(select(QueueEntry.id).where(QueueEntry.customer_id == customer.id, QueueEntry.status == QueueStatus.COMPLETED))
#     if has_completed_appt or has_completed_queue:
#         raise HTTPException(status_code=400, detail="Referral codes can only be applied before your first completed service.")
#     apply_referral_code(db, customer, payload.referral_code)
#     db.commit()
#     return customer_wallet(request, db)


@app.get("/api/customer-auth/active-queue", response_model=QueueEntryOut | None)
def customer_active_queue(request: Request, db: Session = Depends(get_db)):
    customer = optional_customer(request, db)
    if customer is None:
        raise HTTPException(status_code=401, detail="Customer login required")
    entry = db.scalar(
        select(QueueEntry)
        .options(joinedload(QueueEntry.service), joinedload(QueueEntry.barber))
        .where(
            QueueEntry.customer_id == customer.id,
            QueueEntry.source == "online",
            QueueEntry.status.in_((QueueStatus.WAITING, QueueStatus.SERVING, QueueStatus.SKIPPED)),
        )
        .order_by(QueueEntry.joined_at.desc(), QueueEntry.id.desc())
    )
    return queue_view(db, entry) if entry else None


@app.get("/api/customer-auth/active-queues", response_model=list[QueueEntryOut])
def customer_active_queues(request: Request, shop_id: int | None = Query(default=None), db: Session = Depends(get_db)):
    customer = optional_customer(request, db)
    if customer is None:
        raise HTTPException(status_code=401, detail="Customer login required")
    conds = [QueueEntry.customer_id == customer.id]
    if customer.phone:
        conds.append(and_(QueueEntry.customer_id.is_(None), QueueEntry.phone == customer.phone))
    stmt = (
        select(QueueEntry)
        .options(joinedload(QueueEntry.shop), joinedload(QueueEntry.service), joinedload(QueueEntry.barber), joinedload(QueueEntry.appointment))
        .where(
            or_(*conds),
            QueueEntry.source == "online",
            QueueEntry.status.in_((QueueStatus.WAITING, QueueStatus.SERVING, QueueStatus.SKIPPED)),
        )
    )
    if shop_id is not None:
        stmt = stmt.where(QueueEntry.shop_id == shop_id)
    entries = db.scalars(stmt.order_by(QueueEntry.joined_at.asc(), QueueEntry.id.asc())).all()
    return [queue_view(db, entry) for entry in entries]


@app.get("/api/customer-auth/active-appointment", response_model=AppointmentOut | None)
def customer_active_appointment(request: Request, db: Session = Depends(get_db)):
    customer = optional_customer(request, db)
    if customer is None:
        raise HTTPException(status_code=401, detail="Customer login required")
    conds = [Appointment.customer_id == customer.id]
    if customer.phone:
        conds.append(and_(Appointment.customer_id.is_(None), Appointment.phone == customer.phone))
    appointment = db.scalar(
        select(Appointment)
        .options(joinedload(Appointment.shop), joinedload(Appointment.service), joinedload(Appointment.barber))
        .where(
            or_(*conds),
            Appointment.status.in_(("booked", "confirmed", "queued", "serving")),
        )
        .order_by(Appointment.scheduled_at.asc(), Appointment.id.asc())
    )
    return appointment_view(appointment) if appointment else None


@app.get("/api/customer-auth/active-appointments", response_model=list[AppointmentOut])
def customer_active_appointments(request: Request, shop_id: int | None = Query(default=None), db: Session = Depends(get_db)):
    customer = optional_customer(request, db)
    if customer is None:
        raise HTTPException(status_code=401, detail="Customer login required")
    conds = [Appointment.customer_id == customer.id]
    if customer.phone:
        conds.append(and_(Appointment.customer_id.is_(None), Appointment.phone == customer.phone))
    stmt = (
        select(Appointment)
        .options(joinedload(Appointment.shop), joinedload(Appointment.service), joinedload(Appointment.barber))
        .where(
            or_(*conds),
            Appointment.status.in_(("booked", "confirmed", "queued", "serving")),
        )
    )
    if shop_id is not None:
        stmt = stmt.where(Appointment.shop_id == shop_id)
    appointments = db.scalars(stmt.order_by(Appointment.scheduled_at.asc(), Appointment.id.asc())).all()
    return [appointment_view(appt) for appt in appointments]


@app.get("/api/customer-auth/history")
def customer_history(request: Request, db: Session = Depends(get_db)):
    customer = optional_customer(request, db)
    if customer is None:
        raise HTTPException(status_code=401, detail="Customer login required")
    q_conds = [QueueEntry.customer_id == customer.id]
    a_conds = [Appointment.customer_id == customer.id]
    if customer.phone:
        q_conds.append(and_(QueueEntry.customer_id.is_(None), QueueEntry.phone == customer.phone))
        a_conds.append(and_(Appointment.customer_id.is_(None), Appointment.phone == customer.phone))
    entries = list(db.scalars(select(QueueEntry).options(joinedload(QueueEntry.shop), joinedload(QueueEntry.service), joinedload(QueueEntry.barber), joinedload(QueueEntry.appointment)).where(or_(*q_conds), QueueEntry.status == QueueStatus.COMPLETED)).all())
    linked_appointment_ids = {entry.appointment_id for entry in entries if entry.appointment_id}
    appointments = list(db.scalars(select(Appointment).options(joinedload(Appointment.shop), joinedload(Appointment.service), joinedload(Appointment.barber)).where(or_(*a_conds), Appointment.status == "completed")).all())
    rated_queue_ids = set(db.scalars(select(Rating.queue_entry_id).where(Rating.queue_entry_id.is_not(None))).all())
    rated_appointment_ids = set(db.scalars(select(Rating.appointment_id).where(Rating.appointment_id.is_not(None))).all())
    rows = [{"token": (f"B{(entry.appointment.daily_booking_number or entry.appointment.id):02d}" if entry.appointment_id else f"A{(entry.daily_token_number or entry.id):02d}"), "public_token": entry.public_token, "rating_type": "queue", "rated": entry.id in rated_queue_ids or entry.appointment_id in rated_appointment_ids, "shop_id": entry.shop_id, "service_id": entry.service_id, "service_ids": entry.service_ids or (entry.appointment.service_ids if entry.appointment else ([entry.service_id] if entry.service_id else [])), "barber_id": entry.barber_id, "shop": entry.shop.name, "service": entry.service_names or (entry.appointment.service_names if entry.appointment else entry.service.name if entry.service else "Service not assigned"), "barber": entry.barber.name if entry.barber else "Not assigned", "date": entry.completed_at or entry.joined_at, "price_rupees": entry.total_price_rupees if entry.total_price_rupees is not None else entry.appointment.total_price_rupees if entry.appointment else entry.service.price_rupees if entry.service else 0} for entry in entries]
    rows += [{"token": f"B{(item.daily_booking_number or item.id):02d}", "public_token": item.public_token, "rating_type": "appointment", "rated": item.id in rated_appointment_ids, "shop_id": item.shop_id, "service_id": item.service_id, "service_ids": item.service_ids or [item.service_id], "barber_id": item.barber_id, "shop": item.shop.name, "service": item.service_names or item.service.name, "barber": item.barber.name if item.barber else "Not assigned", "date": item.scheduled_at, "price_rupees": item.total_price_rupees if item.total_price_rupees is not None else item.service.price_rupees} for item in appointments if item.id not in linked_appointment_ids]
    return sorted(rows, key=lambda row: row["date"], reverse=True)[:50]


@app.post("/api/auth/forgot-password")
def forgot_password(payload: ForgotPasswordRequest, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    identifier = payload.identifier.strip().lower()
    user = db.scalar(select(StaffUser).where(StaffUser.email == identifier)) if "@" in identifier else db.scalar(select(StaffUser).where(StaffUser.phone == normalize_phone(identifier)))
    response = {"message": "If the account exists, a password reset link has been sent to its registered email."}
    if user and user.is_active:
        raw_token = secrets.token_urlsafe(32)
        user.password_reset_token_hash = hashlib.sha256(raw_token.encode()).hexdigest()
        user.password_reset_expires_at = datetime.now(timezone.utc) + timedelta(minutes=30)
        db.commit()
        reset_url = f"{str(request.base_url).rstrip('/')}/staff?reset_token={raw_token}"
        background_tasks.add_task(send_password_reset_email, user.email, reset_url)
        if settings.environment != "production":
            response["development_reset_url"] = reset_url
    return response


@app.post("/api/auth/reset-password")
def reset_password(payload: PasswordResetConfirm, db: Session = Depends(get_db)):
    token_hash = hashlib.sha256(payload.token.encode()).hexdigest()
    user = db.scalar(select(StaffUser).where(StaffUser.password_reset_token_hash == token_hash))
    if user is None or user.password_reset_expires_at is None:
        raise HTTPException(status_code=400, detail="This password reset link is invalid or has already been used")
    expires_at = user.password_reset_expires_at if user.password_reset_expires_at.tzinfo else user.password_reset_expires_at.replace(tzinfo=timezone.utc)
    if expires_at <= datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="This password reset link has expired. Request a new one.")
    user.password_hash = hash_password(payload.new_password)
    user.password_reset_token_hash = None
    user.password_reset_expires_at = None
    user.must_change_password = False
    user.mpin_hash = None
    user.mpin_set_at = None
    now = datetime.now(timezone.utc)
    for device in db.scalars(select(TrustedDeviceSession).where(TrustedDeviceSession.staff_user_id == user.id, TrustedDeviceSession.revoked_at.is_(None))):
        device.revoked_at = now
    audit(db, "staff.password_reset_by_email", user, user.shop_id)
    db.commit()
    return {"message": "Password reset successfully. You can now sign in."}


@app.post("/api/auth/upload-kyc-doc")
async def upload_kyc_document(document: UploadFile = File(...), db: Session = Depends(get_db)):
    extensions = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}
    if extensions.get(document.content_type or "") is None:
        raise HTTPException(status_code=415, detail="Upload a JPG, PNG or WebP photo of Aadhaar or PAN card")
    content = await document.read(5 * 1024 * 1024 + 1)
    if len(content) > 5 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="KYC document photo must be 5 MB or smaller")
    if not content:
        raise HTTPException(status_code=400, detail="The selected image is empty")
    doc_key = f"kyc_doc_{secrets.token_hex(8)}"
    url = save_media_asset(db, doc_key, content, document.content_type or "image/jpeg", f"/api/kyc-documents/{doc_key}")
    db.commit()
    return {"kyc_document_url": url}


@app.get("/api/kyc-documents/{doc_key}")
def get_kyc_document(doc_key: str, db: Session = Depends(get_db)):
    asset = db.scalar(select(MediaAsset).where(MediaAsset.asset_key == doc_key))
    if asset is None:
        raise HTTPException(status_code=404, detail="KYC document not found")
    return Response(content=asset.data, media_type=asset.content_type, headers={"Cache-Control": "public, max-age=86400", "ETag": f'"{asset.etag}"'})


@app.post("/api/auth/register-shop", response_model=TokenOut, status_code=201)
def register_shop(payload: AdminShopCreate, db: Session = Depends(get_db)):
    if not payload.terms_accepted:
        raise HTTPException(status_code=422, detail="Accept the Terms and Conditions before registering your shop")
    if re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", payload.address.strip()):
        raise HTTPException(status_code=422, detail="Please enter the shop's physical street address, not an email address.")
    email = payload.owner_email.lower()
    if db.scalar(select(StaffUser.id).where(StaffUser.email == email)):
        raise HTTPException(status_code=409, detail="This email is already registered. Sign in or ask an administrator to reset your password.")
    base_slug = slugify(payload.name) or "shop"
    slug, number = base_slug, 2
    while db.scalar(select(Shop.id).where(Shop.slug == slug)):
        slug, number = f"{base_slug}-{number}", number + 1
    shop = Shop(
        name=payload.name.strip(),
        slug=slug,
        address=payload.address.strip(),
        phone=payload.phone,
        gst_number=payload.gst_number,
        aadhaar_number=payload.aadhaar_number,
        pan_number=payload.pan_number,
        kyc_document_url=payload.kyc_document_url,
        latitude=payload.latitude,
        longitude=payload.longitude,
        gender_type=payload.gender_type or "unisex",
        approval_status="pending",
    )
    db.add(shop)
    db.flush()
    phone = normalize_phone(payload.phone)
    if phone and db.scalar(select(StaffUser.id).where(StaffUser.phone == phone)):
        raise HTTPException(status_code=409, detail="This phone number is already registered")
    owner = StaffUser(shop_id=shop.id, name=payload.owner_name.strip(), email=email, phone=phone, password_hash=hash_password(payload.owner_password), role="owner")
    db.add(owner)
    audit(db, "shop.self_registered", owner, shop.id, f"Owner {email}")
    db.commit()
    db.refresh(owner)
    return staff_session(owner, approval_status="pending")


@app.get("/api/auth/staff-profile")
def staff_self_profile(staff: StaffUser = Depends(current_staff)):
    return {"id": staff.id, "name": staff.name, "email": staff.email, "phone": staff.phone,
            "role": staff.role, "shop_id": staff.shop_id, "is_active": staff.is_active}


@app.patch("/api/auth/staff-profile")
def update_staff_self_profile(payload: StaffSelfUpdate, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    name = payload.name.strip()
    if len(name) < 2:
        raise HTTPException(status_code=422, detail="Enter a name with at least 2 characters.")
    staff.name = name
    db.commit()
    return staff_self_profile(staff)


@app.post("/api/auth/change-password")
def change_password(payload: PasswordChange, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    if not verify_password(payload.current_password, staff.password_hash):
        raise HTTPException(status_code=400, detail="Current password is incorrect")
    if payload.current_password == payload.new_password:
        raise HTTPException(status_code=400, detail="New password must be different from the current password")
    staff.password_hash = hash_password(payload.new_password)
    staff.must_change_password = False
    audit(db, "staff.password_changed", staff, staff.shop_id)
    db.commit()
    return {"message": "Password changed successfully"}


@app.post("/api/auth/set-mpin")
def set_staff_mpin(payload: MpinSetRequest, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    if payload.mpin != payload.confirm_mpin:
        raise HTTPException(status_code=422, detail="MPIN and confirmation do not match")
    if weak_mpin(payload.mpin):
        raise HTTPException(status_code=422, detail="Choose a less predictable MPIN. Avoid repeated digits and simple sequences.")
    if staff.mpin_hash:
        valid_current = bool(payload.current_mpin and verify_password(payload.current_mpin, staff.mpin_hash))
        valid_password = bool(payload.password and verify_password(payload.password, staff.password_hash))
        if not valid_current and not valid_password:
            raise HTTPException(status_code=400, detail="Enter your current MPIN or account password")
    staff.mpin_hash = hash_password(payload.mpin)
    staff.mpin_set_at = datetime.now(timezone.utc)
    staff.mpin_failed_attempts = 0
    staff.mpin_locked_until = None
    if payload.device_id:
        remember_device(db, device_id=payload.device_id, device_name=payload.device_name, staff_user_id=staff.id)
    db.commit()
    return {"message": "MPIN saved. You can use it on this trusted device for 90 days."}


@app.post("/api/auth/logout-all")
def logout_all_staff(staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    now = datetime.now(timezone.utc)
    for device in db.scalars(select(TrustedDeviceSession).where(TrustedDeviceSession.staff_user_id == staff.id, TrustedDeviceSession.revoked_at.is_(None))):
        device.revoked_at = now
    db.commit()
    return {"message": "Signed out from all trusted devices"}


def _shop_closed_notice(closed: ShopClosedDate) -> str:
    label = closed.closed_date.strftime("%d %b %Y")
    return f"Shop is closed on {label}" + (f" ({closed.reason})" if closed.reason else "")


def _serialize_shop(shop: Shop, waiting_count: int, estimated_wait_minutes: int, barbers_data: list[dict]) -> dict:
    ratings = [item.stars for item in shop.ratings]
    local_today = datetime.now(shop_zone(shop)).date()
    upcoming_closed = sorted(
        [cd for cd in getattr(shop, "closed_dates", []) if cd.closed_date >= local_today],
        key=lambda cd: cd.closed_date,
    )
    today_closed = next((cd for cd in upcoming_closed if cd.closed_date == local_today), None)
    return {
        "id": shop.id,
        "name": shop.name,
        "address": shop.address,
        "phone": shop.phone,
        "gst_number": shop.gst_number,
        "aadhaar_number": shop.aadhaar_number,
        "pan_number": shop.pan_number,
        "kyc_document_url": shop.kyc_document_url,
        "slug": shop.slug,
        "latitude": shop.latitude,
        "longitude": shop.longitude,
        "approval_status": shop.approval_status,
        "average_rating": round(sum(ratings) / len(ratings), 1) if ratings else 0,
        "rating_count": len(ratings),
        "timezone": shop.timezone,
        "opens_at": shop.opens_at,
        "closes_at": shop.closes_at,
        "queue_paused": shop.queue_paused,
        "appointments_enabled": getattr(shop, "appointments_enabled", True),
        "is_closed_today": today_closed is not None,
        "today_closed_reason": today_closed.reason if today_closed else None,
        "closed_dates": upcoming_closed,
        "photo_url": shop.photo_url,
        "gender_type": getattr(shop, "gender_type", "unisex") or "unisex",
        "waiting_count": waiting_count,
        "estimated_wait_minutes": estimated_wait_minutes,
        "services": [item for item in shop.services if item.is_active],
        "packages": [item for item in shop.packages if item.is_active],
        "barbers": barbers_data,
    }


@app.get("/api/shops/{shop_id}", response_model=ShopOut)
def get_shop(shop_id: int, db: Session = Depends(get_db)):
    shop = db.scalar(select(Shop).options(selectinload(Shop.services), selectinload(Shop.packages), selectinload(Shop.barbers), selectinload(Shop.ratings), selectinload(Shop.closed_dates)).where(Shop.id == shop_id))
    if shop is None:
        raise HTTPException(status_code=404, detail="Shop not found")
    entries = active_queue(db, shop_id)
    waiting = [item for item in entries if item.status == QueueStatus.WAITING]
    metrics, _ = queue_metrics(db, shop_id, entries=entries) if entries else ({}, 0)
    barbers_data = barber_views_batch(db, [item for item in shop.barbers if item.is_active])
    return _serialize_shop(shop, len(waiting), max((v["wait"] for v in metrics.values()), default=0), barbers_data)


@app.get("/api/shops", response_model=list[ShopOut])
def list_shops(db: Session = Depends(get_db)):
    shops = list(db.scalars(
        select(Shop)
        .options(selectinload(Shop.services), selectinload(Shop.packages), selectinload(Shop.barbers), selectinload(Shop.ratings), selectinload(Shop.closed_dates))
        .where(Shop.approval_status == "approved")
        .order_by(Shop.name)
    ).all())
    if not shops:
        return []
    shop_ids = [shop.id for shop in shops]
    all_entries = list(db.scalars(
        select(QueueEntry)
        .options(joinedload(QueueEntry.service), joinedload(QueueEntry.barber), joinedload(QueueEntry.appointment))
        .where(QueueEntry.shop_id.in_(shop_ids), QueueEntry.status.in_((QueueStatus.WAITING, QueueStatus.SERVING)))
        .order_by(QueueEntry.joined_at, QueueEntry.id)
    ).all())
    entries_by_shop: dict[int, list[QueueEntry]] = {}
    for entry in all_entries:
        entries_by_shop.setdefault(entry.shop_id, []).append(entry)
    for shop_entries in entries_by_shop.values():
        shop_entries.sort(key=lambda e: (0 if (e.source == "appointment" and e.priority_active) else 1, e.joined_at, e.id))

    all_active_barbers = [b for shop in shops for b in shop.barbers if b.is_active]
    barber_map = {item["id"]: item for item in barber_views_batch(db, all_active_barbers)}

    results = []
    for shop in shops:
        entries = entries_by_shop.get(shop.id, [])
        waiting_count = sum(1 for item in entries if item.status == QueueStatus.WAITING)
        metrics, _ = queue_metrics(db, shop.id, entries=entries) if entries else ({}, 0)
        barbers_data = [barber_map[b.id] for b in shop.barbers if b.is_active and b.id in barber_map]
        results.append(_serialize_shop(shop, waiting_count, max((v["wait"] for v in metrics.values()), default=0), barbers_data))
    return results


@app.get("/api/shops/{shop_id}/ratings")
def shop_ratings(shop_id: int, db: Session = Depends(get_db)):
    if db.get(Shop, shop_id) is None:
        raise HTTPException(status_code=404, detail="Shop not found")
    items = list(db.scalars(
        select(Rating)
        .where(Rating.shop_id == shop_id)
        .order_by(Rating.stars.desc(), Rating.created_at.desc(), Rating.id.desc())
        .limit(30)
    ).all())
    barber_ids = {r.barber_id for r in items if r.barber_id}
    barber_names = (
        {b.id: b.name for b in db.scalars(select(Barber).where(Barber.id.in_(barber_ids))).all()}
        if barber_ids else {}
    )
    stars_list = list(db.scalars(select(Rating.stars).where(Rating.shop_id == shop_id)).all())
    return {
        "average_rating": round(sum(stars_list) / len(stars_list), 1) if stars_list else 0,
        "rating_count": len(stars_list),
        "reviews": [
            {
                "id": r.id,
                "stars": r.stars,
                "comment": r.comment,
                "barber_name": barber_names.get(r.barber_id) if r.barber_id else None,
                "barber_stars": r.barber_stars,
                "barber_comment": r.barber_comment,
                "created_at": r.created_at,
            }
            for r in items
        ],
    }


@app.get("/api/feedback")
def public_feedback(db: Session = Depends(get_db)):
    items = db.scalars(select(Rating).options(joinedload(Rating.shop)).where(Rating.comment.is_not(None), Rating.comment != "").order_by(Rating.created_at.desc()).limit(10)).all()
    return [{"shop_name": item.shop.name, "stars": item.stars, "comment": item.comment, "created_at": item.created_at} for item in items]


@app.get("/api/shops/{shop_id}/qr")
def shop_qr(shop_id: int, request: Request, db: Session = Depends(get_db)):
    if db.get(Shop, shop_id) is None:
        raise HTTPException(status_code=404, detail="Shop not found")
    customer_url = str(request.base_url).rstrip("/") + f"/customer?shop={shop_id}"
    image = qrcode.make(customer_url)
    output = BytesIO()
    image.save(output, format="PNG")
    output.seek(0)
    return StreamingResponse(output, media_type="image/png", headers={"Content-Disposition": f'inline; filename="shop-{shop_id}-qr.png"'})


@app.patch("/api/shops/{shop_id}", response_model=ShopOut)
async def update_shop(shop_id: int, payload: ShopUpdate, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_shop(staff, shop_id)
    require_owner(staff)
    shop = db.get(Shop, shop_id)
    if re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", payload.address.strip()):
        raise HTTPException(status_code=422, detail="Please enter the shop's physical street address, not an email address.")
    for field, value in payload.model_dump().items():
        setattr(shop, field, value.strip() if isinstance(value, str) else value)
    db.commit()
    await manager.queue_changed(shop_id)
    return get_shop(shop_id, db)


@app.post("/api/shops/{shop_id}/photo", response_model=ShopOut)
async def upload_shop_photo(shop_id: int, photo: UploadFile = File(...), staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_shop(staff, shop_id)
    require_owner(staff)
    extensions = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}
    extension = extensions.get(photo.content_type or "")
    if extension is None:
        raise HTTPException(status_code=415, detail="Upload a JPG, PNG or WebP image")
    content = await photo.read(5 * 1024 * 1024 + 1)
    if len(content) > 5 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Shop photo must be 5 MB or smaller")
    if not content:
        raise HTTPException(status_code=400, detail="The selected image is empty")
    shop = db.get(Shop, shop_id)
    if shop is None:
        raise HTTPException(status_code=404, detail="Shop not found")
    shop.photo_url = save_media_asset(
        db,
        f"shop_photo:{shop_id}",
        content,
        photo.content_type or "image/jpeg",
        f"/api/shops/{shop_id}/photo",
    )
    audit(db, "shop.photo_updated", staff, shop_id)
    db.commit()
    return get_shop(shop_id, db)


@app.get("/api/shops/{shop_id}/photo")
def get_shop_photo(shop_id: int, db: Session = Depends(get_db)):
    asset = db.scalar(select(MediaAsset).where(MediaAsset.asset_key == f"shop_photo:{shop_id}"))
    if asset is None:
        raise HTTPException(status_code=404, detail="Shop photo not found")
    return Response(
        content=asset.data,
        media_type=asset.content_type,
        headers={"Cache-Control": "public, max-age=86400", "ETag": f'"{asset.etag}"'},
    )


@app.delete("/api/shops/{shop_id}/photo", response_model=ShopOut)
def delete_shop_photo(shop_id: int, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_shop(staff, shop_id)
    require_owner(staff)
    shop = db.get(Shop, shop_id)
    if shop is None:
        raise HTTPException(status_code=404, detail="Shop not found")
    asset = db.scalar(select(MediaAsset).where(MediaAsset.asset_key == f"shop_photo:{shop_id}"))
    if asset:
        db.delete(asset)
    shop.photo_url = None
    audit(db, "shop.photo_removed", staff, shop_id)
    db.commit()
    return get_shop(shop_id, db)


def compute_offer_price(sell_price: int, discount_type: str, discount_value: int) -> tuple[int, str, int, int]:
    dtype = (discount_type or "none").lower()
    dval = max(0, int(discount_value or 0))
    if dtype == "percent":
        if dval > 100:
            raise HTTPException(status_code=422, detail="Discount percentage cannot exceed 100%")
        disc = round(sell_price * dval / 100)
    elif dtype == "flat":
        if dval > sell_price:
            raise HTTPException(status_code=422, detail="Flat discount cannot exceed sell price")
        disc = dval
    else:
        dtype = "none"
        dval = 0
        disc = 0
    return sell_price, dtype, dval, max(0, sell_price - disc)


@app.post("/api/shops/{shop_id}/services", response_model=ServiceOut, status_code=201)
async def add_service(shop_id: int, payload: ServiceCreate, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_shop(staff, shop_id)
    require_owner(staff)
    svc_name = payload.name.strip()
    existing = db.scalar(
        select(Service).where(
            Service.shop_id == shop_id,
            Service.is_active.is_(True),
            func.lower(Service.name) == svc_name.lower(),
        )
    )
    if existing:
        raise HTTPException(status_code=409, detail="This service already exists. You can edit its price and time below.")
    base_sell = payload.sell_price_rupees if payload.sell_price_rupees is not None else (payload.price_rupees if payload.price_rupees is not None else 0)
    sell_price, dtype, dval, offer_price = compute_offer_price(base_sell, payload.discount_type, payload.discount_value)
    service = Service(
        shop_id=shop_id,
        name=svc_name,
        description=(payload.description.strip() or None) if payload.description else None,
        duration_minutes=payload.duration_minutes,
        sell_price_rupees=sell_price,
        discount_type=dtype,
        discount_value=dval,
        price_rupees=offer_price,
    )
    db.add(service)
    db.flush()
    # Existing active barbers inherit a newly created service. Owners can then
    # remove it from individual profiles in Team & Staff.
    memberships = db.scalars(select(ShopBarberMembership).where(ShopBarberMembership.shop_id == shop_id, ShopBarberMembership.is_active.is_(True))).all()
    for membership in memberships:
        db.add(BarberServiceAssignment(membership_id=membership.id, service_id=service.id))
    db.commit()
    db.refresh(service)
    await manager.queue_changed(shop_id)
    return service


@app.patch("/api/services/{service_id}", response_model=ServiceOut)
async def update_service(service_id: int, payload: ServiceUpdate, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    service = db.get(Service, service_id)
    if service is None:
        raise HTTPException(status_code=404, detail="Service not found")
    require_shop(staff, service.shop_id)
    require_owner(staff)
    base_sell = payload.sell_price_rupees if payload.sell_price_rupees is not None else (payload.price_rupees if payload.price_rupees is not None else service.sell_price_rupees or service.price_rupees)
    sell_price, dtype, dval, offer_price = compute_offer_price(base_sell, payload.discount_type, payload.discount_value)
    service.name = payload.name.strip()
    service.description = (payload.description.strip() or None) if payload.description else None
    service.duration_minutes = payload.duration_minutes
    service.sell_price_rupees = sell_price
    service.discount_type = dtype
    service.discount_value = dval
    service.price_rupees = offer_price
    service.is_active = payload.is_active
    db.commit()
    db.refresh(service)
    await manager.queue_changed(service.shop_id)
    return service


@app.get("/api/shops/{shop_id}/packages", response_model=list[ServicePackageOut])
def list_packages(shop_id: int, db: Session = Depends(get_db)):
    return list(db.scalars(select(ServicePackage).where(ServicePackage.shop_id == shop_id, ServicePackage.is_active.is_(True)).order_by(ServicePackage.id)).all())


@app.post("/api/shops/{shop_id}/packages", response_model=ServicePackageOut, status_code=201)
async def create_package(shop_id: int, payload: ServicePackageCreate, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_shop(staff, shop_id)
    require_owner(staff)
    pkg_name = payload.name.strip()
    existing = db.scalar(select(ServicePackage).where(ServicePackage.shop_id == shop_id, ServicePackage.is_active.is_(True), func.lower(ServicePackage.name) == pkg_name.lower()))
    if existing:
        raise HTTPException(status_code=409, detail="This package already exists. You can edit it below.")
    items_data = [item.model_dump() for item in payload.items]
    total_dur = payload.total_duration_minutes if payload.total_duration_minutes is not None else sum(i["duration_minutes"] for i in items_data)
    base_sell = payload.sell_price_rupees if payload.sell_price_rupees is not None else sum(i["sell_price_rupees"] for i in items_data)
    sell_price, dtype, dval, offer_price = compute_offer_price(base_sell, payload.discount_type, payload.discount_value)
    pkg = ServicePackage(
        shop_id=shop_id,
        name=pkg_name,
        day_before_label=payload.day_before_label.strip() if payload.day_before_label else None,
        items=items_data,
        total_duration_minutes=max(5, total_dur),
        sell_price_rupees=sell_price,
        discount_type=dtype,
        discount_value=dval,
        offer_price_rupees=offer_price,
        is_active=True,
    )
    db.add(pkg)
    db.commit()
    db.refresh(pkg)
    await manager.queue_changed(shop_id)
    return pkg


@app.patch("/api/packages/{package_id}", response_model=ServicePackageOut)
async def update_package(package_id: int, payload: ServicePackageUpdate, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    pkg = db.get(ServicePackage, package_id)
    if pkg is None:
        raise HTTPException(status_code=404, detail="Package not found")
    require_shop(staff, pkg.shop_id)
    require_owner(staff)
    items_data = [item.model_dump() for item in payload.items]
    total_dur = payload.total_duration_minutes if payload.total_duration_minutes is not None else sum(i["duration_minutes"] for i in items_data)
    base_sell = payload.sell_price_rupees if payload.sell_price_rupees is not None else sum(i["sell_price_rupees"] for i in items_data)
    sell_price, dtype, dval, offer_price = compute_offer_price(base_sell, payload.discount_type, payload.discount_value)
    pkg.name = payload.name.strip()
    pkg.day_before_label = payload.day_before_label.strip() if payload.day_before_label else None
    pkg.items = items_data
    pkg.total_duration_minutes = max(5, total_dur)
    pkg.sell_price_rupees = sell_price
    pkg.discount_type = dtype
    pkg.discount_value = dval
    pkg.offer_price_rupees = offer_price
    pkg.is_active = payload.is_active
    db.commit()
    db.refresh(pkg)
    await manager.queue_changed(pkg.shop_id)
    return pkg


@app.delete("/api/packages/{package_id}")
async def delete_package(package_id: int, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    pkg = db.get(ServicePackage, package_id)
    if pkg is None:
        raise HTTPException(status_code=404, detail="Package not found")
    require_shop(staff, pkg.shop_id)
    require_owner(staff)
    pkg.is_active = False
    db.commit()
    await manager.queue_changed(pkg.shop_id)
    return {"message": "Package deleted"}


@app.delete("/api/services/{service_id}")
async def delete_service(service_id: int, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    service = db.get(Service, service_id)
    if service is None:
        raise HTTPException(status_code=404, detail="Service not found")
    require_shop(staff, service.shop_id)
    require_owner(staff)
    service.is_active = False
    audit(db, "service.deleted", staff, service.shop_id, f"service_id={service.id}")
    db.commit()
    await manager.queue_changed(service.shop_id)
    return {"message": "Service deleted"}


@app.get("/api/shops/{shop_id}/staff", response_model=list[StaffOut])
def list_staff(shop_id: int, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    if not staff.is_platform_admin:
        require_shop(staff, shop_id)
        require_owner(staff)
    return list(db.scalars(select(StaffUser).where(StaffUser.shop_id == shop_id).order_by(StaffUser.name)).all())


@app.post("/api/shops/{shop_id}/staff", response_model=StaffOut, status_code=201)
def add_staff(shop_id: int, payload: StaffCreate, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_shop(staff, shop_id)
    require_owner(staff)
    email = payload.email.lower()
    if db.scalar(select(StaffUser.id).where(StaffUser.email == email)):
        raise HTTPException(status_code=409, detail="Email is already registered")
    phone = normalize_phone(payload.phone)
    if phone and db.scalar(select(StaffUser.id).where(StaffUser.phone == phone)):
        raise HTTPException(status_code=409, detail="Phone number is already registered")
    barber = db.get(Barber, payload.barber_id) if payload.barber_id else None
    if payload.role == "barber" and (barber is None or barber.shop_id != shop_id):
        raise HTTPException(status_code=400, detail="Choose the barber profile linked to this staff login")
    user = StaffUser(shop_id=shop_id, barber_id=barber.id if barber else None, barber_profile_id=barber.barber_profile_id if barber else None, name=payload.name.strip(), email=email, phone=phone, password_hash=hash_password(payload.password), role=payload.role, must_change_password=True)
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@app.patch("/api/staff/{staff_id}/password", response_model=StaffOut)
def reset_staff_password(staff_id: int, payload: StaffPasswordReset, actor: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    target = db.get(StaffUser, staff_id)
    if target is None:
        raise HTTPException(status_code=404, detail="Staff account not found")
    require_staff_manager(actor, target)
    target.password_hash = hash_password(payload.temporary_password)
    target.must_change_password = True
    target.mpin_hash = None
    target.mpin_set_at = None
    now = datetime.now(timezone.utc)
    for device in db.scalars(select(TrustedDeviceSession).where(TrustedDeviceSession.staff_user_id == target.id, TrustedDeviceSession.revoked_at.is_(None))):
        device.revoked_at = now
    audit(db, "staff.password_reset", actor, target.shop_id, f"staff_id={target.id}")
    db.commit()
    db.refresh(target)
    return target


@app.patch("/api/staff/{staff_id}/status", response_model=StaffOut)
async def update_staff_status(staff_id: int, payload: StaffStatusUpdate, actor: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    target = db.get(StaffUser, staff_id)
    if target is None:
        raise HTTPException(status_code=404, detail="Staff account not found")
    require_staff_manager(actor, target)
    if target.id == actor.id and not payload.is_active:
        raise HTTPException(status_code=400, detail="You cannot deactivate your own account")
    target.is_active = payload.is_active
    if target.barber_id:
        linked_barber = db.get(Barber, target.barber_id)
        if linked_barber:
            linked_barber.is_active = payload.is_active
            if linked_barber.membership_id:
                mem = db.get(ShopBarberMembership, linked_barber.membership_id)
                if mem:
                    mem.is_active = payload.is_active
                    mem.status = "active" if payload.is_active else "inactive"
    audit(db, "staff.status_changed", actor, target.shop_id, f"staff_id={target.id};active={payload.is_active}")
    db.commit()
    if target.shop_id:
        await manager.queue_changed(target.shop_id)
    db.refresh(target)
    return target


@app.patch("/api/staff/{staff_id}/profile", response_model=StaffOut)
def update_staff_profile(staff_id: int, payload: StaffProfileUpdate, actor: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    target = db.get(StaffUser, staff_id)
    if target is None:
        raise HTTPException(status_code=404, detail="Staff account not found")
    require_staff_manager(actor, target)
    barber = db.get(Barber, payload.barber_id) if payload.barber_id else None
    if payload.role == "barber" and (barber is None or barber.shop_id != target.shop_id):
        raise HTTPException(status_code=400, detail="Choose a barber profile from this shop")
    target.name = payload.name.strip()
    target.role = payload.role
    target.barber_id = barber.id if payload.role == "barber" else None
    target.barber_profile_id = barber.barber_profile_id if payload.role == "barber" and barber else None
    audit(db, "staff.profile_changed", actor, target.shop_id, f"staff_id={target.id};role={target.role};barber_id={target.barber_id}")
    db.commit()
    db.refresh(target)
    return target


@app.delete("/api/staff/{staff_id}")
def delete_staff(staff_id: int, actor: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    target = db.get(StaffUser, staff_id)
    if target is None:
        raise HTTPException(status_code=404, detail="Staff account not found")
    require_staff_manager(actor, target)
    if target.id == actor.id:
        raise HTTPException(status_code=400, detail="You cannot delete your own account")
    if target.role == "owner" or target.is_platform_admin:
        raise HTTPException(status_code=400, detail="Owner and platform administrator accounts cannot be deleted")
    for event in db.scalars(select(AuditEvent).where(AuditEvent.actor_id == target.id)).all():
        event.actor_id = None
    target_name, target_shop_id = target.name, target.shop_id
    db.delete(target)
    audit(db, "staff.deleted", actor, target_shop_id, f"staff_id={staff_id};name={target_name}")
    db.commit()
    return {"message": "Staff account deleted"}


@app.get("/api/shops/{shop_id}/queue", response_model=list[QueueEntryOut])
def get_queue(shop_id: int, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_shop(staff, shop_id)
    changed_shops = reset_expired_queue(db, shop_id) | promote_due_appointments(db, shop_id)
    if shop_id in changed_shops:
        notify_queue_milestones(db, shop_id)
    active_entries = active_queue(db, shop_id)
    entries = list(active_entries)
    entries += list(db.scalars(select(QueueEntry).options(joinedload(QueueEntry.service), joinedload(QueueEntry.barber)).where(QueueEntry.shop_id == shop_id, QueueEntry.status == QueueStatus.SKIPPED).order_by(QueueEntry.joined_at, QueueEntry.id)).all())
    if staff.role == "barber":
        if staff.barber_id is None:
            raise HTTPException(status_code=403, detail="Your login is not linked to a barber profile. Ask the owner to create or relink your account.")
        entries = [entry for entry in entries if entry.status != QueueStatus.SKIPPED and entry.barber_id in (None, staff.barber_id)]
    return queue_views_batch(db, shop_id, entries, active_entries=active_entries)


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def _apply_shop_promo(
    db: Session,
    shop_id: int,
    promo_code: str | None,
    service_ids: list[int],
    total_price: int | None,
    increment: bool = False,
    customer_id: int | None = None,
    customer_phone: str | None = None,
    customer_email: str | None = None,
) -> tuple[Offer | None, str | None, int, int | None]:
    if not promo_code or not promo_code.strip():
        return None, None, 0, total_price
    code = promo_code.strip()
    offer = db.scalar(select(Offer).where(Offer.shop_id == shop_id, Offer.promo_code == code))
    if offer is None or not offer.is_active or offer.promo_code != code:
        raise HTTPException(status_code=404, detail=f"Promo code '{code}' is invalid or inactive for this shop")
    now = datetime.now(timezone.utc)
    valid_from = _ensure_utc(offer.valid_from)
    valid_until = _ensure_utc(offer.valid_until)
    if valid_from and now < valid_from:
        raise HTTPException(status_code=400, detail=f"Promo code '{code}' is not active yet")
    if valid_until and now > valid_until:
        raise HTTPException(status_code=400, detail=f"This coupon ({code}) has expired.")
    if offer.max_redemptions is not None and offer.redemption_count >= offer.max_redemptions:
        raise HTTPException(status_code=409, detail=f"Promo code '{code}' has reached its maximum redemptions")
    q_ident = []
    a_ident = []
    if customer_id is not None:
        q_ident.append(QueueEntry.customer_id == customer_id)
        a_ident.append(Appointment.customer_id == customer_id)
    if customer_phone and customer_phone.strip():
        clean_phone = customer_phone.strip()
        q_ident.append(QueueEntry.phone == clean_phone)
        a_ident.append(Appointment.phone == clean_phone)
    if customer_email and customer_email.strip():
        clean_email = customer_email.strip().lower()
        q_ident.append(func.lower(QueueEntry.email) == clean_email)
    if q_ident:
        already_q = db.scalar(
            select(QueueEntry.id).where(
                QueueEntry.shop_id == shop_id,
                QueueEntry.promo_code == code,
                QueueEntry.status != QueueStatus.CANCELLED,
                or_(*q_ident),
            )
        )
        if already_q:
            raise HTTPException(status_code=409, detail="This offer is already redeemed by you.")
    if a_ident:
        already_a = db.scalar(
            select(Appointment.id).where(
                Appointment.shop_id == shop_id,
                Appointment.promo_code == code,
                Appointment.status != "cancelled",
                or_(*a_ident),
            )
        )
        if already_a:
            raise HTTPException(status_code=409, detail="This offer is already redeemed by you.")
    if offer.service_ids and service_ids:
        allowed = set(offer.service_ids)
        if not any(sid in allowed for sid in service_ids):
            raise HTTPException(status_code=400, detail=f"Promo code '{code}' does not apply to the selected service(s)")
    base_price = total_price or 0
    if offer.discount_type == "percent":
        discount = round(base_price * offer.discount_value / 100)
    else:
        discount = offer.discount_value
    discount = max(0, min(discount, base_price))
    final_price = max(0, base_price - discount) if total_price is not None else None
    if increment:
        offer.redemption_count += 1
    return offer, code, discount, final_price


@app.post("/api/shops/{shop_id}/queue", response_model=QueueEntryOut, status_code=201)
async def join_queue(shop_id: int, payload: QueueJoin, request: Request, db: Session = Depends(get_db)):
    # Serialize joins for this shop so two simultaneous requests cannot receive
    # the same shop-local daily token number.
    shop = db.scalar(select(Shop).where(Shop.id == shop_id).with_for_update())
    service_ids = list(dict.fromkeys(payload.service_ids or ([payload.service_id] if payload.service_id else [])))
    package_ids = list(dict.fromkeys(payload.package_ids or []))
    services = list(db.scalars(select(Service).where(Service.id.in_(service_ids), Service.shop_id == shop_id, Service.is_active.is_(True))).all()) if service_ids else []
    packages = list(db.scalars(select(ServicePackage).where(ServicePackage.id.in_(package_ids), ServicePackage.shop_id == shop_id, ServicePackage.is_active.is_(True))).all()) if package_ids else []
    service = services[0] if services else None
    if shop is None or len(services) != len(service_ids) or len(packages) != len(package_ids):
        raise HTTPException(status_code=404, detail="Shop, service, or package not found")
    if payload.source == "walk_in" and not services and not packages:
        raise HTTPException(status_code=400, detail="Choose a service or package for the walk-in customer")
    if shop.queue_paused:
        raise HTTPException(status_code=409, detail="This shop has temporarily paused new queue entries")
    customer = optional_customer(request, db)
    total_duration = (sum(s.duration_minutes for s in services) if services else 0) + (sum(p.total_duration_minutes for p in packages) if packages else 0)
    if not services and not packages:
        total_duration = None
    total_price = (sum(s.price_rupees for s in services) if services else 0) + (sum(p.offer_price_rupees for p in packages) if packages else 0)
    if not services and not packages:
        total_price = None
    pkg_service_ids = [int(it["service_id"]) for p in packages for it in (p.items or []) if it.get("service_id")]
    promo_service_ids = list(dict.fromkeys([*service_ids, *pkg_service_ids]))
    _, applied_promo, discount_rupees, total_price = _apply_shop_promo(
        db,
        shop_id,
        payload.promo_code,
        promo_service_ids,
        total_price,
        increment=True,
        customer_id=customer.id if customer else None,
        customer_phone=payload.phone or (customer.phone if customer else None),
        customer_email=(str(payload.email) if payload.email else None) or (customer.email if customer else None),
    )
    name_parts = [s.name for s in services] + [f"📦 {p.name}" for p in packages]
    service_names = ", ".join(name_parts) if name_parts else None
    barber = db.get(Barber, payload.barber_id) if payload.barber_id else None
    if barber and (barber.shop_id != shop_id or not barber.is_active):
        raise HTTPException(status_code=400, detail="Selected barber is unavailable")
    try:
        shop_timezone = ZoneInfo(shop.timezone)
    except ZoneInfoNotFoundError:
        shop_timezone = ZoneInfo("Asia/Kolkata")
    local_now = datetime.now(shop_timezone)
    queue_day = local_now.date()
    closed_today = db.scalar(select(ShopClosedDate).where(ShopClosedDate.shop_id == shop_id, ShopClosedDate.closed_date == queue_day))
    if closed_today:
        raise HTTPException(status_code=409, detail=_shop_closed_notice(closed_today))
    opening_time = dt_time.fromisoformat(shop.opens_at)
    closing_time = dt_time.fromisoformat(shop.closes_at)
    opening_at = datetime.combine(queue_day, opening_time, tzinfo=shop_timezone)
    closing_at = datetime.combine(queue_day, closing_time, tzinfo=shop_timezone)
    if closing_at <= opening_at:
        closing_at += timedelta(days=1)
        if local_now < opening_at:
            opening_at -= timedelta(days=1)
            closing_at -= timedelta(days=1)
    closes_label = closing_at.strftime("%I:%M %p").lstrip("0")
    opens_label = opening_at.strftime("%I:%M %p").lstrip("0")
    if local_now >= closing_at:
        raise HTTPException(
            status_code=409,
            detail=f"Shop closing time is {closes_label}. The shop is closed right now — please come tomorrow (opens at {opens_label}) or book an appointment for tomorrow.",
        )
    current_wait = estimated_new_join_wait(db, shop_id, barber.id if barber else None)
    service_minutes = total_duration or 20
    if local_now + timedelta(minutes=current_wait + service_minutes) > closing_at:
        remaining_mins = max(0, int((closing_at - local_now).total_seconds() // 60))
        if current_wait > 0:
            total_needed = current_wait + service_minutes
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Shop closing time is {closes_label} ({remaining_mins} min left). "
                    f"Current queue wait is approx. {current_wait} min and this service takes approx. {service_minutes} min "
                    f"(total ~{total_needed} min), so it cannot fit before closing today. Please come tomorrow or book an appointment for tomorrow."
                ),
            )
        raise HTTPException(
            status_code=409,
            detail=(
                f"Shop closing time is {closes_label} ({remaining_mins} min left) and this service takes approx. {service_minutes} min, "
                f"so it cannot fit before closing today. Please come tomorrow or book an appointment for tomorrow."
            ),
        )
    next_token_number = (db.scalar(select(func.max(QueueEntry.daily_token_number)).where(
        QueueEntry.shop_id == shop_id, QueueEntry.queue_day == queue_day
    )) or 0) + 1
    identity_filters = []
    MAX_ACTIVE_QUEUE_TICKETS = 3
    if customer:
        # Lock the verified customer row so simultaneous requests cannot bypass the limit.
        db.execute(select(CustomerUser.id).where(CustomerUser.id == customer.id).with_for_update()).scalar_one()
        active_in_shop_list = list(db.scalars(select(QueueEntry).where(
            QueueEntry.shop_id == shop_id,
            QueueEntry.source == "online",
            QueueEntry.status.in_([QueueStatus.WAITING, QueueStatus.SERVING]),
            QueueEntry.customer_id == customer.id
        )).all())
        if len(active_in_shop_list) >= MAX_ACTIVE_QUEUE_TICKETS:
            tokens_str = ", ".join(f"#{item.token_display}" for item in active_in_shop_list)
            raise HTTPException(
                status_code=409,
                detail=f"You already have {len(active_in_shop_list)} active tickets ({tokens_str}) in this shop's queue. Maximum 3 active tickets are allowed at a time."
            )
        identity_filters.append(QueueEntry.customer_id == customer.id)
        if customer.phone:
            identity_filters.append(QueueEntry.phone == customer.phone)
        if customer.email:
            identity_filters.append(func.lower(QueueEntry.email) == customer.email.lower())
    else:
        if payload.phone or payload.email:
            filters = []
            if payload.phone:
                filters.append(QueueEntry.phone == payload.phone)
            if payload.email:
                filters.append(func.lower(QueueEntry.email) == str(payload.email).lower())
            active_anon_list = list(db.scalars(select(QueueEntry).where(
                QueueEntry.shop_id == shop_id,
                QueueEntry.source == "online",
                QueueEntry.status.in_([QueueStatus.WAITING, QueueStatus.SERVING]),
                or_(*filters)
            )).all())
            if len(active_anon_list) >= MAX_ACTIVE_QUEUE_TICKETS:
                tokens_str = ", ".join(f"#{item.token_display}" for item in active_anon_list)
                raise HTTPException(
                    status_code=409,
                    detail=f"You already have {len(active_anon_list)} active tickets ({tokens_str}) in this shop's queue. Maximum 3 active tickets are allowed at a time."
                )
        if payload.phone:
            identity_filters.append(QueueEntry.phone == payload.phone)
        if payload.email:
            identity_filters.append(func.lower(QueueEntry.email) == str(payload.email).lower())
    if payload.source == "online" and identity_filters:
        local_day_start = local_now.replace(hour=0, minute=0, second=0, microsecond=0)
        day_start_utc = local_day_start.astimezone(timezone.utc)
        next_day_start_utc = (local_day_start + timedelta(days=1)).astimezone(timezone.utc)
        daily_join_count = db.scalar(
            select(func.count(QueueEntry.id)).where(
                QueueEntry.source == "online",
                QueueEntry.joined_at >= day_start_utc,
                QueueEntry.joined_at < next_day_start_utc,
                QueueEntry.status.in_([QueueStatus.WAITING, QueueStatus.SERVING, QueueStatus.COMPLETED]),
                or_(*identity_filters),
            )
        ) or 0
        if daily_join_count >= 3:
            raise HTTPException(status_code=409, detail="You already have three non-completed live-queue joins today. Complete an active service or try again tomorrow before joining another queue with the same customer account, phone number, or email address.")
    entry = QueueEntry(shop_id=shop_id, customer_id=customer.id if customer else None, service_id=service.id if service else None, service_ids=service_ids, service_names=service_names, total_duration_minutes=total_duration, total_price_rupees=total_price, promo_code=applied_promo, discount_rupees=discount_rupees, barber_id=barber.id if barber else None, barber_profile_id=barber.barber_profile_id if barber else None, customer_name=payload.customer_name.strip(), phone=payload.phone, email=str(payload.email).lower() if payload.email else None, source=payload.source, queue_day=queue_day, daily_token_number=next_token_number)
    db.add(entry)
    db.commit()
    db.refresh(entry)
    entry.service, entry.barber = service, barber
    notify_queue_milestones(db, shop_id)
    await manager.queue_changed(shop_id)
    if payload.source == "online":
        await manager.notify_shop_event(
            shop_id,
            "new_queue_entry",
            {
                "token": entry.token_display,
                "customer_name": entry.customer_name,
                "service_name": service_names or "Service",
                "barber_id": barber.id if barber else None,
                "barber_name": barber.name if barber else None,
            },
        )
        notify_shop_new_visit(
            db,
            shop_id,
            kind="queue",
            token=entry.token_display,
            customer_name=entry.customer_name,
            service_name=service_names or "Service",
            barber_id=barber.id if barber else None,
        )
    return queue_view(db, entry)


@app.get("/api/my-queue/{public_token}", response_model=QueueEntryOut)
def get_queue_entry(public_token: str, db: Session = Depends(get_db)):
    entry = db.scalar(select(QueueEntry).options(joinedload(QueueEntry.service), joinedload(QueueEntry.barber)).where(QueueEntry.public_token == public_token))
    if entry is None:
        raise HTTPException(status_code=404, detail="Queue entry not found")
    return queue_view(db, entry)


@app.post("/api/my-queue/cancel", response_model=QueueEntryOut)
async def cancel_own_entry(payload: CustomerAction, db: Session = Depends(get_db)):
    entry = db.scalar(select(QueueEntry).options(joinedload(QueueEntry.service), joinedload(QueueEntry.barber)).where(QueueEntry.public_token == payload.public_token))
    if entry is None:
        raise HTTPException(status_code=404, detail="Queue entry not found")
    if entry.status not in (QueueStatus.WAITING, QueueStatus.SKIPPED):
        raise HTTPException(status_code=409, detail="This queue entry can no longer be cancelled")
    entry.status = QueueStatus.CANCELLED
    db.commit()
    notify_queue_milestones(db, entry.shop_id)
    await manager.queue_changed(entry.shop_id)
    return queue_view(db, entry)


@app.post("/api/queue/{entry_id}/action", response_model=QueueEntryOut)
async def update_queue_entry(entry_id: int, payload: StaffAction, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    entry = load_entry(db, entry_id)
    require_shop(staff, entry.shop_id)
    if staff.role == "barber":
        if staff.barber_id is None:
            raise HTTPException(status_code=403, detail="Your login is not linked to a barber profile")
        if payload.action not in ("start", "complete"):
            raise HTTPException(status_code=403, detail="Barbers can only start and complete their own customers")
        if entry.barber_id not in (None, staff.barber_id):
            raise HTTPException(status_code=403, detail="This customer is assigned to another barber")
        payload.barber_id = staff.barber_id
    allowed = {
        QueueStatus.WAITING: {"start", "skip", "cancel"},
        QueueStatus.SERVING: {"complete", "cancel"},
        QueueStatus.SKIPPED: {"restore", "cancel"},
    }
    if payload.action not in allowed.get(entry.status, set()):
        raise HTTPException(status_code=409, detail=f"Cannot {payload.action} an entry that is {entry.status.value}")
    if payload.barber_id:
        barber = db.scalar(select(Barber).where(Barber.id == payload.barber_id).with_for_update())
        if barber is None or barber.shop_id != entry.shop_id or not barber.is_active:
            raise HTTPException(status_code=400, detail="Selected barber is unavailable")
        entry.barber_id = barber.id
        entry.barber_profile_id = barber.barber_profile_id
        entry.barber = barber
    if payload.service_ids and entry.source != "appointment":
        service_ids = list(dict.fromkeys(payload.service_ids))
        services = list(db.scalars(select(Service).where(Service.id.in_(service_ids))).all()) if service_ids else []
        services_by_id = {service.id: service for service in services}
        services = [services_by_id[service_id] for service_id in service_ids if service_id in services_by_id]
        if not services or len(services) != len(service_ids) or any(service.shop_id != entry.shop_id or not service.is_active for service in services):
            raise HTTPException(status_code=400, detail="Choose at least one available service")
        entry.service_id = services[0].id
        entry.service_ids = service_ids
        entry.service_names = ", ".join(service.name for service in services)
        entry.total_duration_minutes = sum(service.duration_minutes for service in services)
        entry.total_price_rupees = sum(service.price_rupees for service in services)
        entry.service = services[0]
    elif payload.service_id and entry.source != "appointment":
        service = db.get(Service, payload.service_id)
        if service is None or service.shop_id != entry.shop_id or not service.is_active:
            raise HTTPException(status_code=400, detail="Selected service is unavailable")
        entry.service_id, entry.service_ids, entry.service_names = service.id, [service.id], service.name
        entry.total_duration_minutes, entry.total_price_rupees, entry.service = service.duration_minutes, service.price_rupees, service
    transitions = {"start": QueueStatus.SERVING, "complete": QueueStatus.COMPLETED, "skip": QueueStatus.WAITING, "cancel": QueueStatus.CANCELLED, "restore": QueueStatus.WAITING}
    entry.status = transitions[payload.action]
    now = datetime.now(timezone.utc)
    if payload.action == "start":
        active_barbers = list(db.scalars(select(Barber).where(Barber.shop_id == entry.shop_id, Barber.is_active.is_(True)).order_by(Barber.id)).all())
        if not entry.barber_id and len(active_barbers) == 1:
            only_barber = active_barbers[0]
            entry.barber_id = only_barber.id
            entry.barber_profile_id = only_barber.barber_profile_id
            entry.barber = only_barber
        service_missing = not entry.service_ids and not entry.service_names and not entry.appointment_id
        solo_owner_mode = not entry.barber_id and len(active_barbers) == 0
        barber_missing = not entry.barber_id and not solo_owner_mode
        if service_missing and barber_missing:
            raise HTTPException(status_code=400, detail="Please choose a service and assign a barber before starting")
        if service_missing:
            raise HTTPException(status_code=400, detail="Please choose at least one service before starting")
        if barber_missing:
            raise HTTPException(status_code=400, detail="Please assign a barber before starting")
        shop = db.get(Shop, entry.shop_id)
        service_end = now + timedelta(minutes=entry.total_duration_minutes or 20)
        if solo_owner_mode:
            busy = db.scalar(select(QueueEntry.id).where(QueueEntry.shop_id == entry.shop_id, QueueEntry.status == QueueStatus.SERVING, QueueEntry.id != entry.id))
            if busy:
                raise HTTPException(status_code=409, detail="You are already serving another customer. Complete the current service first.")
            upcoming = db.scalar(select(Appointment).where(
                Appointment.shop_id == entry.shop_id,
                Appointment.status.in_(("booked", "confirmed", "queued", "serving")),
                Appointment.scheduled_at >= now,
            ).order_by(Appointment.scheduled_at))
            if upcoming and service_end > (upcoming.scheduled_at if upcoming.scheduled_at.tzinfo else upcoming.scheduled_at.replace(tzinfo=timezone.utc)):
                raise HTTPException(status_code=409, detail=f"This service would overlap the {upcoming.scheduled_at.astimezone(shop_zone(shop)).strftime('%I:%M %p')} appointment. Serve it after the appointment.")
        else:
            if not payload.barber_id:
                db.scalar(select(Barber).where(Barber.id == entry.barber_id).with_for_update())
            busy = db.scalar(select(QueueEntry.id).where(QueueEntry.barber_id == entry.barber_id, QueueEntry.status == QueueStatus.SERVING, QueueEntry.id != entry.id))
            if busy:
                raise HTTPException(status_code=409, detail="This barber is already serving another customer. Please choose a different barber or wait until this barber is free.")
            assigned = db.get(Barber, entry.barber_id)
            if not barber_provides_services(db, assigned, entry.service_ids or []):
                raise HTTPException(status_code=409, detail="This barber is not assigned to all selected services. Choose another barber or update their services.")
            local_day = now.astimezone(shop_zone(shop)).date()
            windows = [(start.astimezone(timezone.utc), end.astimezone(timezone.utc)) for start, end in scheduled_windows(db, shop, assigned, local_day)]
            if settings.environment == "production" and windows and not any(start <= now and service_end <= end for start, end in windows):
                raise HTTPException(status_code=409, detail="The complete service does not fit within this barber's current shift.")
            reservation = next_reservation(db, entry.barber_id, now)
            if reservation and service_end > (reservation.scheduled_at if reservation.scheduled_at.tzinfo else reservation.scheduled_at.replace(tzinfo=timezone.utc)):
                raise HTTPException(status_code=409, detail=f"This service would overlap the barber's {reservation.scheduled_at.astimezone(shop_zone(shop)).strftime('%I:%M %p')} appointment. Choose another barber or serve it after the appointment.")
        entry.started_at = now
    if payload.action == "complete":
        entry.completed_at = now
    if payload.action in ("skip", "restore"):
        entry.joined_at = now
        if payload.action == "skip":
            entry.priority_active = False
        entry.two_ahead_notified_at = None
        entry.next_notified_at = None
    if entry.appointment_id and payload.action == "cancel":
        appointment = db.get(Appointment, entry.appointment_id)
        if appointment and appointment.status != "cancelled":
            shop_for_cancel = db.get(Shop, entry.shop_id)
            if shop_for_cancel:
                enforce_shop_daily_cancel_limit(db, shop_for_cancel, staff)
            appointment.status = "cancelled"
            appointment.cancelled_by_role = "admin" if staff.is_platform_admin else "staff"
            appointment.cancelled_at = now
            # Phase 1 Wallet refund disabled for now
            # refund_appointment_to_wallet(
            #     db,
            #     appointment,
            #     tx_type="admin_cancel_refund" if staff.is_platform_admin else "barber_cancel_refund",
            #     note=f"Refund for appointment cancelled by {'admin' if staff.is_platform_admin else 'shop'}",
            # )
    elif entry.appointment_id and payload.action == "complete":
        appointment = db.get(Appointment, entry.appointment_id)
        if appointment:
            appointment.status = "completed"
    # Phase 1 Referral wallet reward disabled for now
    # if payload.action == "complete":
    #     award_referral_on_first_completion(db, entry.customer_id)
    db.commit()
    db.refresh(entry)
    notify_queue_milestones(db, entry.shop_id)
    await manager.queue_changed(entry.shop_id)
    return queue_view(db, entry)


@app.get("/api/staff/shops/{shop_id}/barbers", response_model=list[BarberOut])
def list_staff_barbers(shop_id: int, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_shop(staff, shop_id)
    barbers = list(db.scalars(select(Barber).where(Barber.shop_id == shop_id).order_by(Barber.id)).all())
    return [barber_view(db, b) for b in barbers]


@app.post("/api/shops/{shop_id}/barbers", response_model=BarberOut, status_code=201)
async def add_barber(shop_id: int, payload: BarberCreate, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_shop(staff, shop_id)
    require_owner(staff)
    if payload.career_started_on and payload.career_started_on > date.today():
        raise HTTPException(status_code=422, detail="Career start date cannot be in the future")
    shop = db.get(Shop, shop_id)
    profile = BarberProfile(barber_number=new_barber_number(db), full_name=payload.name.strip(), email=str(payload.email).lower() if payload.email else None,
        phone=normalize_phone(payload.phone), career_started_on=payload.career_started_on, biography=payload.biography,
        specialities=payload.specialities, certifications=[])
    db.add(profile)
    db.flush()
    membership = ShopBarberMembership(barber_profile_id=profile.id, shop_id=shop_id, display_name=payload.name.strip(), status="active", is_active=True)
    db.add(membership)
    db.flush()
    barber = Barber(shop_id=shop_id, barber_profile_id=profile.id, membership_id=membership.id, name=payload.name.strip())
    db.add(barber)
    service_ids = payload.service_ids or list(db.scalars(select(Service.id).where(Service.shop_id == shop_id, Service.is_active.is_(True))).all())
    for service_id in service_ids:
        if db.scalar(select(Service.id).where(Service.id == service_id, Service.shop_id == shop_id)):
            db.add(BarberServiceAssignment(membership_id=membership.id, service_id=service_id))
    for weekday in range(7):
        db.add(BarberWeeklyAvailability(membership_id=membership.id, weekday=weekday, starts_at=dt_time.fromisoformat(shop.opens_at), ends_at=dt_time.fromisoformat(shop.closes_at)))
    db.commit()
    db.refresh(barber)
    await manager.queue_changed(shop_id)
    return barber_view(db, barber)


@app.patch("/api/barbers/{barber_id}", response_model=BarberOut)
async def update_barber(barber_id: int, payload: BarberUpdate, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    barber = db.get(Barber, barber_id)
    if barber is None:
        raise HTTPException(status_code=404, detail="Barber not found")
    require_shop(staff, barber.shop_id)
    require_owner(staff)
    barber.name = payload.name.strip()
    barber.is_active = payload.is_active
    for linked_user in db.scalars(select(StaffUser).where(StaffUser.barber_id == barber.id)).all():
        linked_user.is_active = payload.is_active
    if barber.membership_id:
        mem = db.get(ShopBarberMembership, barber.membership_id)
        if mem:
            mem.display_name = barber.name
            mem.is_active = payload.is_active
            mem.status = "active" if payload.is_active else "inactive"
    db.commit()
    db.refresh(barber)
    await manager.queue_changed(barber.shop_id)
    return barber_view(db, barber)


@app.get("/api/barbers/{barber_id}/profile")
def get_barber_profile(barber_id: int, db: Session = Depends(get_db)):
    barber = db.get(Barber, barber_id)
    if barber is None:
        raise HTTPException(status_code=404, detail="Barber not found")
    profile = db.get(BarberProfile, barber.barber_profile_id) if barber.barber_profile_id else None
    membership = db.get(ShopBarberMembership, barber.membership_id) if barber.membership_id else None
    view = barber_view(db, barber)
    view.update({"full_name": profile.full_name if profile else barber.name, "phone": profile.phone if profile else None,
        "email": profile.email if profile else None, "gender": profile.gender if profile else None,
        "career_started_on": profile.career_started_on if profile else None, "biography": profile.biography if profile else None,
        "certifications": profile.certifications or [] if profile else [], "membership_id": membership.id if membership else None,
        "services": list(db.scalars(select(BarberServiceAssignment.service_id).where(BarberServiceAssignment.membership_id == membership.id, BarberServiceAssignment.is_active.is_(True))).all()) if membership else [],
        "weekly_availability": [{"id": row.id, "weekday": row.weekday, "starts_at": row.starts_at.strftime("%H:%M"), "ends_at": row.ends_at.strftime("%H:%M"), "is_active": row.is_active} for row in db.scalars(select(BarberWeeklyAvailability).where(BarberWeeklyAvailability.membership_id == membership.id).order_by(BarberWeeklyAvailability.weekday, BarberWeeklyAvailability.starts_at)).all()] if membership else [],
        "exceptions": [{"id": row.id, "type": row.exception_type, "starts_at": row.starts_at, "ends_at": row.ends_at, "reason": row.reason, "approval_status": row.approval_status} for row in db.scalars(select(BarberAvailabilityException).where(BarberAvailabilityException.membership_id == membership.id).order_by(BarberAvailabilityException.starts_at.desc()).limit(50)).all()] if membership else [],
        "memberships": [{"shop_id": row.shop_id, "shop_name": db.get(Shop, row.shop_id).name, "joined_on": row.joined_on, "left_on": row.left_on, "status": row.status} for row in db.scalars(select(ShopBarberMembership).where(ShopBarberMembership.barber_profile_id == profile.id).order_by(ShopBarberMembership.joined_on.desc())).all()] if profile else []})
    return view


@app.patch("/api/barbers/{barber_id}/profile")
def update_barber_profile(barber_id: int, payload: BarberProfileUpdate, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    barber = db.get(Barber, barber_id)
    if barber is None:
        raise HTTPException(status_code=404, detail="Barber not found")
    if not (staff.is_platform_admin or (staff.shop_id == barber.shop_id and staff.role in ("owner", "manager")) or staff.barber_profile_id == barber.barber_profile_id):
        raise HTTPException(status_code=403, detail="You cannot edit this barber profile")
    if payload.career_started_on and payload.career_started_on > date.today():
        raise HTTPException(status_code=422, detail="Career start date cannot be in the future")
    profile = db.get(BarberProfile, barber.barber_profile_id)
    for field, value in payload.model_dump().items():
        setattr(profile, field, str(value).lower() if field == "email" and value else value)
    barber.name = payload.full_name
    db.commit()
    return get_barber_profile(barber_id, db)


@app.put("/api/barbers/{barber_id}/services")
def update_barber_services(barber_id: int, payload: BarberServicesUpdate, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    barber = db.get(Barber, barber_id)
    if barber is None or not barber.membership_id:
        raise HTTPException(status_code=404, detail="Barber membership not found")
    require_shop(staff, barber.shop_id); require_owner(staff)
    service_ids = list(dict.fromkeys(payload.service_ids))
    valid = set(db.scalars(select(Service.id).where(Service.shop_id == barber.shop_id, Service.id.in_(service_ids), Service.is_active.is_(True))).all())
    if valid != set(service_ids):
        raise HTTPException(status_code=422, detail="Choose active services from this shop")
    for row in db.scalars(select(BarberServiceAssignment).where(BarberServiceAssignment.membership_id == barber.membership_id)).all():
        db.delete(row)
    db.flush()
    for service_id in service_ids:
        db.add(BarberServiceAssignment(membership_id=barber.membership_id, service_id=service_id))
    db.commit()
    return get_barber_profile(barber_id, db)


@app.put("/api/barbers/{barber_id}/availability")
def update_barber_availability(barber_id: int, payload: WeeklyAvailabilityUpdate, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    barber = db.get(Barber, barber_id)
    if barber is None or not barber.membership_id:
        raise HTTPException(status_code=404, detail="Barber membership not found")
    require_shop(staff, barber.shop_id); require_owner(staff)
    for row in db.scalars(select(BarberWeeklyAvailability).where(BarberWeeklyAvailability.membership_id == barber.membership_id)).all():
        db.delete(row)
    for period in payload.periods:
        db.add(BarberWeeklyAvailability(membership_id=barber.membership_id, weekday=period.weekday, starts_at=dt_time.fromisoformat(period.starts_at), ends_at=dt_time.fromisoformat(period.ends_at), is_active=period.is_active))
    db.commit()
    return get_barber_profile(barber_id, db)


@app.post("/api/barbers/{barber_id}/exceptions", status_code=201)
def add_barber_exception(barber_id: int, payload: AvailabilityExceptionCreate, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    barber = db.get(Barber, barber_id)
    if barber is None or not barber.membership_id:
        raise HTTPException(status_code=404, detail="Barber membership not found")
    require_shop(staff, barber.shop_id)
    if payload.ends_at <= payload.starts_at:
        raise HTTPException(status_code=422, detail="Exception end must be after its start")
    approval = payload.approval_status if staff.role in ("owner", "manager") else "pending"
    item = BarberAvailabilityException(membership_id=barber.membership_id, exception_type=payload.exception_type, starts_at=payload.starts_at, ends_at=payload.ends_at, reason=payload.reason, approval_status=approval)
    db.add(item); db.commit(); db.refresh(item)
    return {"id": item.id, "approval_status": item.approval_status}


@app.delete("/api/barbers/{barber_id}", status_code=204)
async def delete_barber(barber_id: int, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    barber = db.get(Barber, barber_id)
    if barber is None:
        raise HTTPException(status_code=404, detail="Barber not found")
    require_shop(staff, barber.shop_id)
    require_owner(staff)
    serving = db.scalar(select(QueueEntry.id).where(QueueEntry.barber_id == barber.id, QueueEntry.status == QueueStatus.SERVING))
    if serving:
        raise HTTPException(status_code=409, detail="Complete or reassign this barber's active service before deleting them")
    for staff_user in db.scalars(select(StaffUser).where(StaffUser.barber_id == barber.id)).all():
        staff_user.barber_id = None
    for entry in db.scalars(select(QueueEntry).where(QueueEntry.barber_id == barber.id)).all():
        entry.barber_id = None
    for appointment in db.scalars(select(Appointment).where(Appointment.barber_id == barber.id)).all():
        appointment.barber_id = None
    for rating in db.scalars(select(Rating).where(Rating.barber_id == barber.id)).all():
        rating.barber_id = None
    for invite in db.scalars(select(TeamInvitation).where(TeamInvitation.barber_id == barber.id)).all():
        invite.barber_id = None
    if barber.membership_id:
        membership = db.get(ShopBarberMembership, barber.membership_id)
        if membership:
            membership.is_active = False
            membership.status = "ended"
            membership.left_on = date.today()
    barber_shop_id, barber_name = barber.shop_id, barber.name
    db.delete(barber)
    audit(db, "barber.deleted", staff, barber_shop_id, f"{barber_id}:{barber_name}")
    db.commit()
    await manager.queue_changed(barber_shop_id)


@app.get("/api/barber-profiles/search")
def search_barber_profile(barber_number: str, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    profile = db.scalar(select(BarberProfile).where(func.upper(BarberProfile.barber_number) == barber_number.strip().upper()))
    if profile is None:
        raise HTTPException(status_code=404, detail="No barber profile was found with this number")
    values = list(db.scalars(select(Rating.barber_stars).where(Rating.barber_profile_id == profile.id, Rating.barber_stars.is_not(None))).all())
    return {"barber_number": profile.barber_number, "full_name": profile.full_name, "photo_url": profile.photo_url,
        "specialities": profile.specialities or [], "experience_years": max(0, date.today().year - profile.career_started_on.year) if profile.career_started_on else 0,
        "career_rating": round(sum(values) / len(values), 1) if values else 0, "career_rating_count": len(values)}


@app.post("/api/shops/{shop_id}/barber-invitations", status_code=201)
def invite_barber(shop_id: int, payload: BarberInvitationCreate, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_shop(staff, shop_id); require_owner(staff)
    profile = db.scalar(select(BarberProfile).where(func.upper(BarberProfile.barber_number) == payload.barber_number.strip().upper()))
    if profile is None:
        raise HTTPException(status_code=404, detail="No barber profile was found with this number")
    pending = db.scalar(select(BarberMembershipRequest).where(BarberMembershipRequest.barber_profile_id == profile.id, BarberMembershipRequest.shop_id == shop_id, BarberMembershipRequest.status == "pending"))
    if pending:
        raise HTTPException(status_code=409, detail="An invitation is already pending")
    item = BarberMembershipRequest(barber_profile_id=profile.id, shop_id=shop_id, requested_by_id=staff.id, message=payload.message)
    db.add(item); audit(db, "barber.invited", staff, shop_id, profile.barber_number); db.commit(); db.refresh(item)
    return {"id": item.id, "status": item.status, "barber_number": profile.barber_number}


@app.get("/api/my-barber/invitations")
def my_barber_invitations(staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    if not staff.barber_profile_id:
        return []
    rows = db.scalars(select(BarberMembershipRequest).where(BarberMembershipRequest.barber_profile_id == staff.barber_profile_id).order_by(BarberMembershipRequest.created_at.desc())).all()
    return [{"id": item.id, "shop_id": item.shop_id, "shop_name": db.get(Shop, item.shop_id).name, "status": item.status, "message": item.message, "created_at": item.created_at} for item in rows]


@app.post("/api/barber-invitations/{request_id}/action")
def respond_barber_invitation(request_id: int, payload: MembershipRequestAction, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    item = db.scalar(select(BarberMembershipRequest).where(BarberMembershipRequest.id == request_id).with_for_update())
    if item is None or item.barber_profile_id != staff.barber_profile_id:
        raise HTTPException(status_code=404, detail="Invitation not found")
    if item.status != "pending":
        raise HTTPException(status_code=409, detail="This invitation has already been answered")
    item.status = "approved" if payload.action == "approve" else "rejected"
    item.responded_at = datetime.now(timezone.utc)
    if payload.action == "approve":
        for old in db.scalars(select(ShopBarberMembership).where(ShopBarberMembership.barber_profile_id == item.barber_profile_id, ShopBarberMembership.is_active.is_(True))).all():
            old.is_active = False; old.status = "transferred"; old.left_on = date.today()
            for old_barber in db.scalars(select(Barber).where(Barber.membership_id == old.id)).all():
                old_barber.is_active = False
        profile = db.get(BarberProfile, item.barber_profile_id)
        membership = ShopBarberMembership(barber_profile_id=profile.id, shop_id=item.shop_id, display_name=profile.full_name, status="active", is_active=True)
        db.add(membership); db.flush()
        barber = Barber(shop_id=item.shop_id, barber_profile_id=profile.id, membership_id=membership.id, name=profile.full_name)
        db.add(barber); db.flush()
        shop = db.get(Shop, item.shop_id)
        for service_id in db.scalars(select(Service.id).where(Service.shop_id == item.shop_id, Service.is_active.is_(True))).all():
            db.add(BarberServiceAssignment(membership_id=membership.id, service_id=service_id))
        for weekday in range(7):
            db.add(BarberWeeklyAvailability(membership_id=membership.id, weekday=weekday, starts_at=dt_time.fromisoformat(shop.opens_at), ends_at=dt_time.fromisoformat(shop.closes_at)))
        staff.shop_id, staff.barber_id = item.shop_id, barber.id
    db.commit()
    return {"status": item.status}


@app.patch("/api/shops/{shop_id}/state", response_model=ShopOut)
async def update_shop_state(shop_id: int, payload: ShopStateUpdate, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_shop(staff, shop_id)
    shop = db.get(Shop, shop_id)
    if shop is None:
        raise HTTPException(status_code=404, detail="Shop not found")
    if payload.queue_paused is not None:
        shop.queue_paused = payload.queue_paused
    if payload.appointments_enabled is not None:
        shop.appointments_enabled = payload.appointments_enabled
    db.commit()
    await manager.queue_changed(shop_id)
    return get_shop(shop_id, db)


@app.post("/api/shops/{shop_id}/closed-dates", response_model=ShopOut)
async def add_shop_closed_date(shop_id: int, payload: ShopClosedDateCreate, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_shop(staff, shop_id)
    require_owner(staff)
    shop = db.get(Shop, shop_id)
    if shop is None:
        raise HTTPException(status_code=404, detail="Shop not found")
    local_today = datetime.now(shop_zone(shop)).date()
    start_date = payload.closed_date
    end_date = payload.closed_to or start_date
    if start_date < local_today:
        raise HTTPException(status_code=422, detail="Closed date cannot be in the past")
    if end_date < start_date:
        raise HTTPException(status_code=422, detail="End date must be on or after start date")
    if (end_date - start_date).days > 60:
        raise HTTPException(status_code=422, detail="Select a closed date range of 60 days or fewer")
    reason = payload.reason.strip() if payload.reason and payload.reason.strip() else None
    total_affected = 0
    total_refunded = 0
    cur = start_date
    while cur <= end_date:
        existing = db.scalar(select(ShopClosedDate).where(ShopClosedDate.shop_id == shop_id, ShopClosedDate.closed_date == cur))
        if existing:
            existing.reason = reason
        else:
            db.add(ShopClosedDate(shop_id=shop_id, closed_date=cur, reason=reason))
        emergency = handle_emergency_closed_date(db, shop, cur, reason, staff)
        total_affected += emergency["affected_count"]
        total_refunded += emergency["refunded_rupees"]
        cur += timedelta(days=1)
    date_label = start_date.isoformat() if end_date == start_date else f"{start_date.isoformat()}..{end_date.isoformat()}"
    audit(
        db,
        "shop.closed_date_added",
        staff,
        shop_id,
        f"{date_label}: {reason or ''} (affected={total_affected}, refunded=₹{total_refunded})",
    )
    db.commit()
    await manager.queue_changed(shop_id)
    return get_shop(shop_id, db)


@app.delete("/api/shops/{shop_id}/closed-dates/{closed_date_id}", response_model=ShopOut)
async def delete_shop_closed_date(shop_id: int, closed_date_id: int, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_shop(staff, shop_id)
    require_owner(staff)
    row = db.scalar(select(ShopClosedDate).where(ShopClosedDate.id == closed_date_id, ShopClosedDate.shop_id == shop_id))
    if row is None:
        raise HTTPException(status_code=404, detail="Closed date not found")
    db.delete(row)
    audit(db, "shop.closed_date_removed", staff, shop_id, row.closed_date.isoformat())
    db.commit()
    await manager.queue_changed(shop_id)
    return get_shop(shop_id, db)


@app.get("/api/admin/shops", response_model=list[ShopOut])
def admin_shops(staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_platform_admin(staff)
    shops = [get_shop(shop_id, db) for shop_id in db.scalars(select(Shop.id).order_by(Shop.id.desc())).all()]
    shops.sort(key=lambda s: (0 if s["approval_status"] == "pending" else 1 if s["approval_status"] == "approved" else 2))
    return shops


@app.get("/api/admin/alerts", response_model=list[PlatformAlertOut])
def admin_alerts(include_resolved: bool = Query(default=False), staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_platform_admin(staff)
    stmt = select(PlatformAlert).order_by(PlatformAlert.is_resolved.asc(), PlatformAlert.created_at.desc())
    if not include_resolved:
        stmt = stmt.where(PlatformAlert.is_resolved.is_(False))
    rows = list(db.scalars(stmt.limit(100)).all())
    shop_ids = {r.shop_id for r in rows if r.shop_id}
    shop_names = {s.id: s.name for s in db.scalars(select(Shop).where(Shop.id.in_(shop_ids))).all()} if shop_ids else {}
    return [
        {
            "id": r.id,
            "shop_id": r.shop_id,
            "shop_name": shop_names.get(r.shop_id) if r.shop_id else None,
            "alert_type": r.alert_type,
            "severity": r.severity,
            "title": r.title,
            "message": r.message,
            "is_resolved": r.is_resolved,
            "created_at": r.created_at,
            "resolved_at": r.resolved_at,
        }
        for r in rows
    ]


@app.patch("/api/admin/alerts/{alert_id}/resolve", response_model=PlatformAlertOut)
def resolve_admin_alert(alert_id: int, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_platform_admin(staff)
    row = db.get(PlatformAlert, alert_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Alert not found")
    row.is_resolved = True
    row.resolved_at = datetime.now(timezone.utc)
    audit(db, "admin.alert_resolved", staff, row.shop_id, f"alert:{row.id}")
    db.commit()
    shop = db.get(Shop, row.shop_id) if row.shop_id else None
    return {
        "id": row.id,
        "shop_id": row.shop_id,
        "shop_name": shop.name if shop else None,
        "alert_type": row.alert_type,
        "severity": row.severity,
        "title": row.title,
        "message": row.message,
        "is_resolved": row.is_resolved,
        "created_at": row.created_at,
        "resolved_at": row.resolved_at,
    }


@app.post("/api/admin/shops", response_model=ShopOut, status_code=201)
def admin_create_shop(payload: AdminShopCreate, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_platform_admin(staff)
    email = payload.owner_email.lower()
    if db.scalar(select(StaffUser.id).where(StaffUser.email == email)):
        raise HTTPException(status_code=409, detail="Owner email is already registered")
    base_slug = slugify(payload.name) or "shop"
    slug = base_slug
    number = 2
    while db.scalar(select(Shop.id).where(Shop.slug == slug)):
        slug, number = f"{base_slug}-{number}", number + 1
    shop = Shop(name=payload.name.strip(), slug=slug, address=payload.address.strip(), phone=payload.phone, gst_number=payload.gst_number, latitude=payload.latitude, longitude=payload.longitude, gender_type=payload.gender_type or "unisex", approval_status="approved")
    db.add(shop)
    db.flush()
    phone = normalize_phone(payload.phone)
    if phone and db.scalar(select(StaffUser.id).where(StaffUser.phone == phone)):
        raise HTTPException(status_code=409, detail="Owner phone number is already registered")
    db.add(StaffUser(shop_id=shop.id, name=payload.owner_name.strip(), email=email, phone=phone, password_hash=hash_password(payload.owner_password), role="owner", must_change_password=True))
    audit(db, "shop.created", staff, shop.id, f"Created {shop.name} with owner {email}")
    db.commit()
    return get_shop(shop.id, db)


@app.patch("/api/admin/shops/{shop_id}/approval", response_model=ShopOut)
def admin_approve_shop(shop_id: int, payload: ApprovalUpdate, background_tasks: BackgroundTasks, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_platform_admin(staff)
    shop = db.get(Shop, shop_id)
    if shop is None:
        raise HTTPException(status_code=404, detail="Shop not found")
    previous_status = shop.approval_status
    shop.approval_status = payload.approval_status
    audit(db, "shop.approval_changed", staff, shop.id, payload.approval_status)
    db.commit()
    if previous_status != "approved" and payload.approval_status == "approved":
        owner = db.scalar(select(StaffUser).where(StaffUser.shop_id == shop.id, StaffUser.role == "owner").order_by(StaffUser.id.asc()))
        if owner and owner.email:
            background_tasks.add_task(send_shop_approval_email, owner.email, owner.name, shop.name)
    return get_shop(shop.id, db)


@app.patch("/api/admin/shops/{shop_id}/appointments-feature", response_model=ShopOut)
def admin_toggle_appointments(shop_id: int, payload: ShopAppointmentsFeatureUpdate, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_platform_admin(staff)
    shop = db.get(Shop, shop_id)
    if shop is None:
        raise HTTPException(status_code=404, detail="Shop not found")
    shop.appointments_enabled = payload.appointments_enabled
    audit(db, "shop.appointments_feature_changed", staff, shop.id, f"appointments_enabled={payload.appointments_enabled}")
    db.commit()
    return get_shop(shop.id, db)


class AdminCustomerUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=100)
    phone: str | None = Field(default=None, max_length=20)
    age: int | None = Field(default=None, ge=5, le=110)
    gender: str | None = Field(default=None, max_length=30)
    is_active: bool | None = None


@app.get("/api/admin/customers")
def admin_list_customers(staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_platform_admin(staff)
    customers = list(db.scalars(select(CustomerUser).order_by(CustomerUser.id.desc())).all())
    result = []
    for c in customers:
        q_count = db.scalar(select(func.count(QueueEntry.id)).where(QueueEntry.customer_id == c.id)) or 0
        a_count = db.scalar(select(func.count(Appointment.id)).where(Appointment.customer_id == c.id)) or 0
        result.append({
            "id": c.id,
            "name": c.name,
            "email": c.email,
            "phone": c.phone,
            "age": c.age,
            "gender": c.gender,
            "is_active": c.is_active,
            "is_verified": c.is_verified,
            "queue_count": q_count,
            "appointment_count": a_count,
            "created_at": c.created_at,
        })
    return result


@app.patch("/api/admin/customers/{customer_id}")
def admin_update_customer(customer_id: int, payload: AdminCustomerUpdate, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_platform_admin(staff)
    customer = db.get(CustomerUser, customer_id)
    if customer is None:
        raise HTTPException(status_code=404, detail="Customer not found")
    if payload.name is not None:
        customer.name = payload.name.strip()
    if payload.phone is not None:
        clean_phone = normalize_phone(payload.phone)
        if clean_phone:
            existing_phone = db.scalar(select(CustomerUser.id).where(CustomerUser.phone == clean_phone, CustomerUser.id != customer.id))
            if existing_phone:
                raise HTTPException(status_code=409, detail="This phone number is already used by another customer")
        customer.phone = clean_phone
    if payload.age is not None:
        customer.age = payload.age
    if payload.gender is not None:
        customer.gender = payload.gender.strip()
    if payload.is_active is not None:
        customer.is_active = payload.is_active
    audit(db, "admin.customer_updated", staff, None, f"customer_id={customer.id}")
    db.commit()
    db.refresh(customer)
    return {
        "id": customer.id,
        "name": customer.name,
        "email": customer.email,
        "phone": customer.phone,
        "age": customer.age,
        "gender": customer.gender,
        "is_active": customer.is_active,
        "is_verified": customer.is_verified,
    }


@app.delete("/api/admin/customers/{customer_id}")
def admin_delete_customer(customer_id: int, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_platform_admin(staff)
    customer = db.get(CustomerUser, customer_id)
    if customer is None:
        raise HTTPException(status_code=404, detail="Customer not found")
    for q in db.scalars(select(QueueEntry).where(QueueEntry.customer_id == customer.id)).all():
        q.customer_id = None
    for a in db.scalars(select(Appointment).where(Appointment.customer_id == customer.id)).all():
        a.customer_id = None
    for dev in db.scalars(select(TrustedDeviceSession).where(TrustedDeviceSession.customer_user_id == customer.id)).all():
        db.delete(dev)
    c_email = customer.email
    db.delete(customer)
    audit(db, "admin.customer_deleted", staff, None, f"customer_id={customer_id};email={c_email}")
    db.commit()
    return {"message": "Customer account deleted"}


@app.get("/api/marketplace/nearby", response_model=list[ShopOut])
def nearby_shops(latitude: float, longitude: float, radius_km: float = 10, db: Session = Depends(get_db)):
    candidates = list(db.scalars(select(Shop).where(Shop.approval_status == "approved", Shop.latitude.is_not(None), Shop.longitude.is_not(None))).all())
    def distance(shop: Shop) -> float:
        lat1, lon1, lat2, lon2 = map(radians, [latitude, longitude, shop.latitude, shop.longitude])
        return 6371 * 2 * asin(sqrt(sin((lat2-lat1)/2)**2 + cos(lat1)*cos(lat2)*sin((lon2-lon1)/2)**2))
    matches = sorted(((distance(shop), shop.id) for shop in candidates), key=lambda item: item[0])
    return [get_shop(shop_id, db) for km, shop_id in matches if km <= radius_km]


def appointment_interval(item: Appointment) -> tuple[datetime, datetime]:
    start = item.scheduled_at if item.scheduled_at.tzinfo else item.scheduled_at.replace(tzinfo=timezone.utc)
    return start, start + timedelta(minutes=appointment_duration(item))


def available_barbers_for_slot(db: Session, shop_id: int, start: datetime, duration_minutes: int, service_ids: list[int], barber_id: int | None = None, buffer_minutes: int | None = None) -> list[Barber]:
    shop = db.get(Shop, shop_id)
    return eligible_barbers(db, shop, start, duration_minutes, service_ids, barber_id, buffer_minutes=buffer_minutes)


@app.get("/api/shops/{shop_id}/appointment-slots")
def appointment_slots(shop_id: int, appointment_date: date, service_ids: list[int] = Query(default=[]), service_id: int | None = None, package_ids: list[int] = Query(default=[]), package_id: int | None = None, barber_id: int | None = None, db: Session = Depends(get_db)):
    shop = db.get(Shop, shop_id)
    unique_service_ids = list(dict.fromkeys(service_ids or ([service_id] if service_id else [])))
    unique_package_ids = list(dict.fromkeys(package_ids or ([package_id] if package_id else [])))
    services = list(db.scalars(select(Service).where(Service.id.in_(unique_service_ids))).all()) if unique_service_ids else []
    packages = list(db.scalars(select(ServicePackage).where(ServicePackage.id.in_(unique_package_ids))).all()) if unique_package_ids else []
    barber = db.get(Barber, barber_id) if barber_id else None
    if shop is None or len(services) != len(unique_service_ids) or any(service.shop_id != shop_id or not service.is_active for service in services):
        raise HTTPException(status_code=404, detail="Shop or service is unavailable")
    if len(packages) != len(unique_package_ids) or any(pkg.shop_id != shop_id or not pkg.is_active for pkg in packages):
        raise HTTPException(status_code=404, detail="Selected package is unavailable")
    if not services and not packages:
        raise HTTPException(status_code=400, detail="Select at least one service or package")
    if not getattr(shop, "appointments_enabled", True):
        return {"date": appointment_date.isoformat(), "service_duration_minutes": 0, "slots": [], "closed": False, "closed_reason": None}
    closed_row = db.scalar(select(ShopClosedDate).where(ShopClosedDate.shop_id == shop_id, ShopClosedDate.closed_date == appointment_date))
    if closed_row:
        return {"date": appointment_date.isoformat(), "service_duration_minutes": 0, "slots": [], "closed": True, "closed_reason": closed_row.reason}
    duration_minutes = sum(service.duration_minutes for service in services) + sum(pkg.total_duration_minutes for pkg in packages)
    if barber and (barber.shop_id != shop_id or not barber.is_active):
        raise HTTPException(status_code=400, detail="Selected barber is unavailable")
    pkg_service_ids = [int(it["service_id"]) for pkg in packages for it in (pkg.items or []) if it.get("service_id")]
    check_service_ids = list(dict.fromkeys([*unique_service_ids, *pkg_service_ids]))
    buffer_minutes = appointment_buffer_minutes(shop, has_package=bool(packages))
    slots = calculate_available_slots_fast(
        db, shop, appointment_date, duration_minutes, check_service_ids, barber_id, buffer_minutes=buffer_minutes
    )
    return {"date": appointment_date.isoformat(), "service_duration_minutes": duration_minutes, "buffer_minutes": buffer_minutes, "slot_duration_minutes": duration_minutes + buffer_minutes, "slots": slots}


@app.post("/api/shops/{shop_id}/appointments", response_model=AppointmentOut, status_code=201)
async def create_appointment(shop_id: int, payload: AppointmentCreate, request: Request, db: Session = Depends(get_db)):
    # Serialize appointment creation per shop so each service date receives a
    # collision-free B01, B02... sequence.
    shop = db.scalar(select(Shop).where(Shop.id == shop_id).with_for_update())
    service_ids = list(dict.fromkeys(payload.service_ids or ([payload.service_id] if payload.service_id else [])))
    package_ids = list(dict.fromkeys(payload.package_ids or ([payload.package_id] if payload.package_id else [])))
    services = list(db.scalars(select(Service).where(Service.id.in_(service_ids))).all()) if service_ids else []
    services_by_id = {service.id: service for service in services}
    services = [services_by_id[service_id] for service_id in service_ids if service_id in services_by_id]
    packages = list(db.scalars(select(ServicePackage).where(ServicePackage.id.in_(package_ids))).all()) if package_ids else []
    packages_by_id = {pkg.id: pkg for pkg in packages}
    packages = [packages_by_id[pid] for pid in package_ids if pid in packages_by_id]
    service = services[0] if services else None
    barber = db.get(Barber, payload.barber_id) if payload.barber_id else None
    if shop is None or shop.approval_status != "approved" or len(services) != len(service_ids) or any(item.shop_id != shop_id or not item.is_active for item in services):
        raise HTTPException(status_code=404, detail="Shop or service is unavailable")
    if len(packages) != len(package_ids) or any(pkg.shop_id != shop_id or not pkg.is_active for pkg in packages):
        raise HTTPException(status_code=404, detail="Selected package is unavailable")
    if not services and not packages:
        raise HTTPException(status_code=400, detail="Select at least one service or package")
    if not getattr(shop, "appointments_enabled", True):
        raise HTTPException(status_code=400, detail="Appointments are not enabled for this shop")
    customer = optional_customer(request, db)
    total_duration = sum(item.duration_minutes for item in services) + sum(pkg.total_duration_minutes for pkg in packages)
    total_price = sum(item.price_rupees for item in services) + sum(pkg.offer_price_rupees for pkg in packages)
    pkg_service_ids = [int(it["service_id"]) for pkg in packages for it in (pkg.items or []) if it.get("service_id")]
    promo_service_ids = list(dict.fromkeys([*service_ids, *pkg_service_ids]))
    _, applied_promo, discount_rupees, final_price = _apply_shop_promo(
        db,
        shop_id,
        payload.promo_code,
        promo_service_ids,
        total_price,
        increment=True,
        customer_id=customer.id if customer else None,
        customer_phone=payload.phone or (customer.phone if customer else None),
        customer_email=customer.email if customer else None,
    )
    total_price = final_price if final_price is not None else total_price
    name_parts = [item.name for item in services] + [f"📦 {pkg.name}" for pkg in packages]
    service_names = ", ".join(name_parts)
    if payload.scheduled_at.tzinfo is None or payload.scheduled_at <= datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="Appointment must be in the future")
    try:
        shop_timezone = ZoneInfo(shop.timezone)
    except ZoneInfoNotFoundError:
        shop_timezone = timezone.utc
    local_appointment = payload.scheduled_at.astimezone(shop_timezone)
    booking_day = local_appointment.date()
    closed_day = db.scalar(select(ShopClosedDate).where(ShopClosedDate.shop_id == shop_id, ShopClosedDate.closed_date == booking_day))
    if closed_day:
        raise HTTPException(status_code=409, detail=_shop_closed_notice(closed_day))
    next_booking_number = (db.scalar(select(func.max(Appointment.daily_booking_number)).where(
        Appointment.shop_id == shop_id, Appointment.booking_day == booking_day
    )) or 0) + 1
    opening_time = dt_time.fromisoformat(shop.opens_at)
    closing_time = dt_time.fromisoformat(shop.closes_at)
    opening_at = datetime.combine(local_appointment.date(), opening_time, tzinfo=shop_timezone)
    closing_at = datetime.combine(local_appointment.date(), closing_time, tzinfo=shop_timezone)
    if closing_at <= opening_at:
        closing_at += timedelta(days=1)
        if local_appointment < opening_at:
            opening_at -= timedelta(days=1)
            closing_at -= timedelta(days=1)
    buffer_minutes = appointment_buffer_minutes(shop, has_package=bool(packages))
    service_finishes_at = local_appointment + timedelta(minutes=total_duration + buffer_minutes)
    within_hours = opening_at <= local_appointment and service_finishes_at <= closing_at
    if not within_hours:
        closes_label = closing_at.strftime("%I:%M %p").lstrip("0")
        opens_label = opening_at.strftime("%I:%M %p").lstrip("0")
        raise HTTPException(
            status_code=409,
            detail=(
                f"Shop closing time is {closes_label} and this service takes approx. {total_duration} min, "
                f"so it cannot finish before closing. Please choose an earlier slot or book for tomorrow (opens at {opens_label})."
            ),
        )
    if barber and (barber.shop_id != shop_id or not barber.is_active):
        raise HTTPException(status_code=400, detail="Selected barber is unavailable")
    available = available_barbers_for_slot(db, shop_id, payload.scheduled_at.astimezone(timezone.utc), total_duration, promo_service_ids, payload.barber_id, buffer_minutes=buffer_minutes)
    if barber and barber not in available:
        raise HTTPException(status_code=409, detail=f"{barber.name} is unavailable for the full {total_duration}-minute booking. Choose another barber or slot.")
    if barber is None:
        if not available:
            has_active_barbers = bool(db.scalar(select(Barber.id).where(Barber.shop_id == shop_id, Barber.is_active.is_(True))))
            if has_active_barbers:
                raise HTTPException(status_code=409, detail="All barbers are busy during this service slot. Choose another time.")
            slot_start_utc = payload.scheduled_at.astimezone(timezone.utc)
            slot_end_utc = slot_start_utc + timedelta(minutes=total_duration + buffer_minutes)
            for existing in db.scalars(select(Appointment).where(Appointment.shop_id == shop_id, Appointment.status.in_(("booked", "confirmed", "queued", "serving")))).all():
                ex_start = existing.scheduled_at if existing.scheduled_at.tzinfo else existing.scheduled_at.replace(tzinfo=timezone.utc)
                ex_buf = getattr(existing, "buffer_minutes", None)
                ex_end = ex_start + timedelta(minutes=existing.total_duration_minutes + (ex_buf if ex_buf is not None else appointment_buffer_minutes(shop)))
                if ex_start < slot_end_utc and slot_start_utc < ex_end:
                    raise HTTPException(status_code=409, detail="This time slot is already booked. Choose another time.")
        else:
            barber = available[0]
    existing_conds = [
        Appointment.shop_id == shop_id,
        Appointment.status.in_(("booked", "confirmed", "queued"))
    ]
    booked_name = payload.customer_name.strip()
    if payload.book_for_other and payload.age:
        booked_name = f"{booked_name} (Age: {payload.age})"

    if not payload.book_for_other:
        ident_checks = []
        if customer:
            ident_checks.append(and_(Appointment.customer_id == customer.id, ~Appointment.customer_name.contains("(Age: ")))
        if payload.phone:
            ident_checks.append(and_(Appointment.phone == payload.phone, ~Appointment.customer_name.contains("(Age: ")))
        if ident_checks:
            existing_active = db.scalar(select(Appointment).where(*existing_conds, or_(*ident_checks)))
            if existing_active:
                time_str = existing_active.scheduled_at.astimezone(shop_timezone).strftime("%I:%M %p, %d %b")
                token_str = f"B{(existing_active.daily_booking_number or existing_active.id):02d}"
                raise HTTPException(
                    status_code=409,
                    detail=f"You already have an active appointment scheduled for {time_str} (Token: {token_str}). Please change your time slot or view your existing ticket."
                )
    else:
        other_name_checks = [
            Appointment.shop_id == shop_id,
            Appointment.status.in_(("booked", "confirmed", "queued")),
            Appointment.customer_name == booked_name
        ]
        if payload.phone:
            other_name_checks.append(Appointment.phone == payload.phone)
        existing_other = db.scalar(select(Appointment).where(*other_name_checks))
        if existing_other:
            time_str = existing_other.scheduled_at.astimezone(shop_timezone).strftime("%I:%M %p, %d %b")
            token_str = f"B{(existing_other.daily_booking_number or existing_other.id):02d}"
            raise HTTPException(
                status_code=409,
                detail=f"An appointment for {booked_name} is already scheduled for {time_str} (Token: {token_str})."
            )

    item = Appointment(
        shop_id=shop_id,
        customer_id=customer.id if customer else None,
        service_id=service.id if service else None,
        service_ids=service_ids,
        package_ids=package_ids or None,
        service_names=service_names,
        total_duration_minutes=total_duration,
        buffer_minutes=buffer_minutes,
        total_price_rupees=total_price,
        promo_code=applied_promo,
        discount_rupees=discount_rupees,
        barber_id=barber.id if barber else None,
        barber_profile_id=barber.barber_profile_id if barber else None,
        customer_name=booked_name,
        phone=payload.phone,
        scheduled_at=payload.scheduled_at.astimezone(timezone.utc),
        booking_day=booking_day,
        daily_booking_number=next_booking_number
    )
    db.add(item)
    db.flush()

    now_utc = datetime.now(timezone.utc)
    grace = shop.appointment_grace_minutes if shop else 10
    queue_entry_time = item.scheduled_at - timedelta(minutes=grace)
    booking_local_date = item.scheduled_at.astimezone(shop_timezone).date()
    current_local_date = datetime.now(shop_timezone).date()
    is_today_or_due = (booking_local_date <= current_local_date) or (now_utc >= queue_entry_time)

    if is_today_or_due:
        queue_entry = QueueEntry(
            appointment_id=item.id,
            shop_id=shop_id,
            customer_id=item.customer_id,
            service_id=item.service_id,
            service_ids=item.service_ids,
            service_names=item.service_names,
            total_duration_minutes=item.total_duration_minutes,
            total_price_rupees=item.total_price_rupees,
            promo_code=item.promo_code,
            discount_rupees=item.discount_rupees,
            barber_id=item.barber_id,
            barber_profile_id=item.barber_profile_id,
            customer_name=item.customer_name,
            phone=item.phone,
            source="appointment",
            priority_active=now_utc >= item.scheduled_at,
            joined_at=item.scheduled_at
        )
        db.add(queue_entry)
        item.status = "queued"
    else:
        item.status = "confirmed"

    db.commit()
    db.refresh(item)
    item.service, item.barber = service, barber
    await manager.queue_changed(shop_id)
    booking_token = f"B{(item.daily_booking_number or item.id):02d}"
    scheduled_label = item.scheduled_at.astimezone(shop_timezone).strftime("%d %b, %I:%M %p")
    await manager.notify_shop_event(
        shop_id,
        "new_appointment",
        {
            "token": booking_token,
            "customer_name": booked_name,
            "service_name": service_names,
            "barber_id": barber.id if barber else None,
            "barber_name": barber.name if barber else None,
            "scheduled_label": scheduled_label,
        },
    )
    notify_shop_new_visit(
        db,
        shop_id,
        kind="appointment",
        token=booking_token,
        customer_name=booked_name,
        service_name=service_names,
        barber_id=barber.id if barber else None,
        scheduled_label=scheduled_label,
    )
    return appointment_view(item)


@app.get("/api/my-appointment/{public_token}", response_model=AppointmentOut)
def get_customer_appointment(public_token: str, db: Session = Depends(get_db)):
    item = db.scalar(select(Appointment).options(joinedload(Appointment.service), joinedload(Appointment.barber)).where(Appointment.public_token == public_token))
    if item is None:
        raise HTTPException(status_code=404, detail="Appointment not found")
    return appointment_view(item)


@app.post("/api/my-appointment/cancel", response_model=AppointmentOut)
async def cancel_customer_appointment(payload: CustomerAction, db: Session = Depends(get_db)):
    item = db.scalar(select(Appointment).options(joinedload(Appointment.service), joinedload(Appointment.barber)).where(Appointment.public_token == payload.public_token))
    if item is None:
        raise HTTPException(status_code=404, detail="Appointment not found")
    if item.status not in ("booked", "confirmed", "queued"):
        raise HTTPException(status_code=409, detail=f"This appointment cannot be cancelled because it is {item.status}")
    linked_entry = db.scalar(select(QueueEntry).where(QueueEntry.appointment_id == item.id))
    if linked_entry and linked_entry.status == QueueStatus.SERVING:
        raise HTTPException(status_code=409, detail="This appointment is already being served and can no longer be cancelled")
    if linked_entry and linked_entry.status in (QueueStatus.WAITING, QueueStatus.SKIPPED):
        linked_entry.status = QueueStatus.CANCELLED
    item.status = "cancelled"
    item.cancelled_by_role = "customer"
    item.cancelled_at = datetime.now(timezone.utc)
    db.commit()
    await manager.queue_changed(item.shop_id)
    return appointment_view(item)


@app.get("/api/shops/{shop_id}/cancel-quota", response_model=ShopCancelQuotaOut)
def get_shop_cancel_quota(shop_id: int, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_shop(staff, shop_id)
    shop = db.get(Shop, shop_id)
    if shop is None:
        raise HTTPException(status_code=404, detail="Shop not found")
    used = shop_cancellations_today(db, shop)
    return {
        "used_today": used,
        "max_per_day": MAX_SHOP_CANCELS_PER_DAY,
        "remaining_today": max(0, MAX_SHOP_CANCELS_PER_DAY - used),
    }


@app.get("/api/shops/{shop_id}/appointments", response_model=list[AppointmentOut])
def staff_appointments(shop_id: int, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_shop(staff, shop_id)
    shop = db.get(Shop, shop_id)
    if shop is None:
        raise HTTPException(status_code=404, detail="Shop not found")
    try:
        shop_timezone = ZoneInfo(shop.timezone)
    except ZoneInfoNotFoundError:
        shop_timezone = ZoneInfo("Asia/Kolkata")
    local_now = datetime.now(shop_timezone)
    today_start_utc = local_now.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)
    statement = select(Appointment).options(joinedload(Appointment.service), joinedload(Appointment.barber)).where(
        Appointment.shop_id == shop_id,
        Appointment.status.not_in(("cancelled", "completed")),
        Appointment.scheduled_at >= today_start_utc,
    )
    if staff.role == "barber":
        if staff.barber_id is None:
            raise HTTPException(status_code=403, detail="Your login is not linked to a barber profile")
        statement = statement.where(Appointment.barber_id == staff.barber_id)
    items = db.scalars(statement.order_by(Appointment.scheduled_at)).all()
    return [appointment_view(item) for item in items]


def _resolve_visit_selection_totals(db: Session, shop_id: int, service_ids: list[int], package_ids: list[int]) -> dict:
    clean_sids = list(dict.fromkeys(service_ids or []))
    clean_pids = list(dict.fromkeys(package_ids or []))
    services = list(db.scalars(select(Service).where(Service.id.in_(clean_sids), Service.shop_id == shop_id, Service.is_active.is_(True))).all()) if clean_sids else []
    packages = list(db.scalars(select(ServicePackage).where(ServicePackage.id.in_(clean_pids), ServicePackage.shop_id == shop_id, ServicePackage.is_active.is_(True))).all()) if clean_pids else []
    if len(services) != len(clean_sids) or len(packages) != len(clean_pids) or (not services and not packages):
        raise HTTPException(status_code=400, detail="Select at least one active service or package for this shop")
    s_by_id = {s.id: s for s in services}
    p_by_id = {p.id: p for p in packages}
    ordered_services = [s_by_id[sid] for sid in clean_sids if sid in s_by_id]
    ordered_packages = [p_by_id[pid] for pid in clean_pids if pid in p_by_id]
    name_parts = [s.name for s in ordered_services] + [f"📦 {p.name}" for p in ordered_packages]
    total_duration = sum(s.duration_minutes for s in ordered_services) + sum(p.total_duration_minutes for p in ordered_packages)
    subtotal_price = sum(s.price_rupees for s in ordered_services) + sum(p.offer_price_rupees for p in ordered_packages)
    all_service_ids = list(dict.fromkeys(
        [s.id for s in ordered_services] + [int(it["service_id"]) for p in ordered_packages for it in (p.items or []) if it.get("service_id")]
    ))
    return {
        "primary_service": ordered_services[0] if ordered_services else None,
        "service_ids": all_service_ids,
        "package_ids": clean_pids,
        "service_names": ", ".join(name_parts),
        "total_duration": total_duration,
        "subtotal_price": subtotal_price,
    }


def _apply_visit_services_to_queue(db: Session, entry: QueueEntry, resolved: dict) -> None:
    subtotal = resolved["subtotal_price"]
    discount = 0
    if entry.promo_code:
        offer = db.scalar(select(Offer).where(Offer.shop_id == entry.shop_id, Offer.promo_code == entry.promo_code))
        if offer:
            discount = min(subtotal, int(round(subtotal * offer.discount_value / 100)) if offer.discount_type == "percent" else offer.discount_value)
    entry.service_id = resolved["primary_service"].id if resolved["primary_service"] else None
    entry.service_ids = resolved["service_ids"]
    entry.service_names = resolved["service_names"]
    entry.total_duration_minutes = resolved["total_duration"]
    entry.discount_rupees = discount
    entry.total_price_rupees = max(0, subtotal - discount)
    entry.service = resolved["primary_service"]


def _apply_visit_services_to_appointment(db: Session, item: Appointment, resolved: dict) -> None:
    subtotal = resolved["subtotal_price"]
    discount = 0
    if item.promo_code:
        offer = db.scalar(select(Offer).where(Offer.shop_id == item.shop_id, Offer.promo_code == item.promo_code))
        if offer:
            discount = min(subtotal, int(round(subtotal * offer.discount_value / 100)) if offer.discount_type == "percent" else offer.discount_value)
    item.service_id = resolved["primary_service"].id if resolved["primary_service"] else None
    item.service_ids = resolved["service_ids"]
    item.package_ids = resolved["package_ids"] or None
    item.service_names = resolved["service_names"]
    item.total_duration_minutes = resolved["total_duration"]
    item.discount_rupees = discount
    item.total_price_rupees = max(0, subtotal - discount)
    item.service = resolved["primary_service"]
    linked_entry = db.scalar(select(QueueEntry).where(
        QueueEntry.appointment_id == item.id,
        QueueEntry.status.in_((QueueStatus.WAITING, QueueStatus.SERVING, QueueStatus.SKIPPED)),
    ))
    if linked_entry:
        _apply_visit_services_to_queue(db, linked_entry, resolved)


@app.patch("/api/queue-entries/{entry_id}/services", response_model=QueueEntryOut)
async def staff_update_queue_services(entry_id: int, payload: VisitServicesUpdate, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    entry = db.scalar(select(QueueEntry).where(QueueEntry.id == entry_id).with_for_update())
    if entry is None:
        raise HTTPException(status_code=404, detail="Queue entry not found")
    require_shop(staff, entry.shop_id)
    if entry.status not in (QueueStatus.WAITING, QueueStatus.SERVING, QueueStatus.SKIPPED):
        raise HTTPException(status_code=409, detail="Cannot edit services on a finished or cancelled visit")
    resolved = _resolve_visit_selection_totals(db, entry.shop_id, payload.service_ids, payload.package_ids)
    _apply_visit_services_to_queue(db, entry, resolved)
    if entry.appointment_id:
        appt = db.get(Appointment, entry.appointment_id)
        if appt and appt.status in ("booked", "confirmed", "queued", "serving"):
            _apply_visit_services_to_appointment(db, appt, resolved)
    audit(db, "queue.services_updated", staff, entry.shop_id, f"{entry.id}:{resolved['service_names']}")
    db.commit()
    await manager.queue_changed(entry.shop_id)
    return queue_view(db, entry)


@app.patch("/api/appointments/{appointment_id}/services", response_model=AppointmentOut)
async def staff_update_appointment_services(appointment_id: int, payload: VisitServicesUpdate, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    item = db.scalar(select(Appointment).options(joinedload(Appointment.service), joinedload(Appointment.barber)).where(Appointment.id == appointment_id))
    if item is None:
        raise HTTPException(status_code=404, detail="Appointment not found")
    require_shop(staff, item.shop_id)
    if item.status not in ("booked", "confirmed", "queued", "serving"):
        raise HTTPException(status_code=409, detail="Cannot edit services on a finished or cancelled appointment")
    resolved = _resolve_visit_selection_totals(db, item.shop_id, payload.service_ids, payload.package_ids)
    _apply_visit_services_to_appointment(db, item, resolved)
    audit(db, "appointment.services_updated", staff, item.shop_id, f"{item.id}:{resolved['service_names']}")
    db.commit()
    await manager.queue_changed(item.shop_id)
    return appointment_view(item)


@app.patch("/api/customer-auth/queue-entries/{public_token}/services", response_model=QueueEntryOut)
async def customer_update_queue_services(public_token: str, payload: VisitServicesUpdate, request: Request, db: Session = Depends(get_db)):
    customer = optional_customer(request, db)
    if customer is None:
        raise HTTPException(status_code=401, detail="Sign in required")
    entry = db.scalar(select(QueueEntry).where(QueueEntry.public_token == public_token, QueueEntry.customer_id == customer.id).with_for_update())
    if entry is None:
        raise HTTPException(status_code=404, detail="Queue entry not found")
    if entry.status not in (QueueStatus.WAITING, QueueStatus.SERVING, QueueStatus.SKIPPED):
        raise HTTPException(status_code=409, detail="Cannot edit services on a finished or cancelled visit")
    resolved = _resolve_visit_selection_totals(db, entry.shop_id, payload.service_ids, payload.package_ids)
    _apply_visit_services_to_queue(db, entry, resolved)
    if entry.appointment_id:
        appt = db.get(Appointment, entry.appointment_id)
        if appt and appt.status in ("booked", "confirmed", "queued", "serving"):
            _apply_visit_services_to_appointment(db, appt, resolved)
    db.commit()
    await manager.queue_changed(entry.shop_id)
    return queue_view(db, entry)


@app.patch("/api/customer-auth/appointments/{public_token}/services", response_model=AppointmentOut)
async def customer_update_appointment_services(public_token: str, payload: VisitServicesUpdate, request: Request, db: Session = Depends(get_db)):
    customer = optional_customer(request, db)
    if customer is None:
        raise HTTPException(status_code=401, detail="Sign in required")
    item = db.scalar(select(Appointment).options(joinedload(Appointment.service), joinedload(Appointment.barber)).where(Appointment.public_token == public_token, Appointment.customer_id == customer.id))
    if item is None:
        raise HTTPException(status_code=404, detail="Appointment not found")
    if item.status not in ("booked", "confirmed", "queued", "serving"):
        raise HTTPException(status_code=409, detail="Cannot edit services on a finished or cancelled appointment")
    resolved = _resolve_visit_selection_totals(db, item.shop_id, payload.service_ids, payload.package_ids)
    _apply_visit_services_to_appointment(db, item, resolved)
    db.commit()
    await manager.queue_changed(item.shop_id)
    return appointment_view(item)


@app.patch("/api/appointments/{appointment_id}", response_model=AppointmentOut)
async def update_appointment(appointment_id: int, payload: AppointmentAction, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    item = db.scalar(select(Appointment).options(joinedload(Appointment.service), joinedload(Appointment.barber)).where(Appointment.id == appointment_id))
    if item is None:
        raise HTTPException(status_code=404, detail="Appointment not found")
    require_shop(staff, item.shop_id)
    if staff.role == "barber" and item.barber_id != staff.barber_id:
        raise HTTPException(status_code=403, detail="You can only update your own appointments")
    if staff.role == "barber" and payload.status not in ("serving", "completed"):
        raise HTTPException(status_code=403, detail="Barbers can only start or complete their own appointments")
    now = datetime.now(timezone.utc)
    if payload.status == "cancelled" and item.status != "cancelled":
        shop_for_cancel = db.get(Shop, item.shop_id)
        if shop_for_cancel:
            enforce_shop_daily_cancel_limit(db, shop_for_cancel, staff)
        item.cancelled_by_role = "admin" if staff.is_platform_admin else "staff"
        item.cancelled_at = now
        # Phase 1 Wallet refund disabled for now
        # refund_appointment_to_wallet(
        #     db,
        #     item,
        #     tx_type="admin_cancel_refund" if staff.is_platform_admin else "barber_cancel_refund",
        #     note=f"Refund for appointment cancelled by {'admin' if staff.is_platform_admin else 'shop'}",
        # )
    item.status = payload.status
    if payload.status in ("cancelled", "completed", "no_show"):
        linked_entry = db.scalar(select(QueueEntry).where(QueueEntry.appointment_id == item.id, QueueEntry.status.in_((QueueStatus.WAITING, QueueStatus.SERVING, QueueStatus.SKIPPED))))
        if linked_entry:
            linked_entry.status = QueueStatus.COMPLETED if payload.status == "completed" else QueueStatus.CANCELLED
            if payload.status == "completed":
                linked_entry.completed_at = now
    # Phase 1 Referral wallet reward disabled for now
    # if payload.status == "completed":
    #     award_referral_on_first_completion(db, item.customer_id)
    audit(db, "appointment.updated", staff, item.shop_id, f"{item.id}:{payload.status}")
    db.commit()
    await manager.queue_changed(item.shop_id)
    return appointment_view(item)


@app.post("/api/ratings", status_code=201)
def create_rating(payload: RatingCreate, db: Session = Depends(get_db)):
    entry = db.scalar(select(QueueEntry).where(QueueEntry.public_token == payload.queue_public_token)) if payload.queue_public_token else None
    appointment = db.scalar(select(Appointment).where(Appointment.public_token == payload.appointment_public_token)) if payload.appointment_public_token else None
    if (entry is None) == (appointment is None):
        raise HTTPException(status_code=400, detail="Provide one completed queue visit or appointment")
    visit = entry or appointment
    if visit.status != (QueueStatus.COMPLETED if entry else "completed"):
        raise HTTPException(status_code=400, detail="Only completed services can be rated")
    duplicate_filters = [Rating.queue_entry_id == entry.id] if entry else [Rating.appointment_id == appointment.id]
    if entry and entry.appointment_id:
        duplicate_filters.append(Rating.appointment_id == entry.appointment_id)
    if appointment:
        linked_entry_id = db.scalar(select(QueueEntry.id).where(QueueEntry.appointment_id == appointment.id))
        if linked_entry_id:
            duplicate_filters.append(Rating.queue_entry_id == linked_entry_id)
    if db.scalar(select(Rating.id).where(or_(*duplicate_filters))):
        raise HTTPException(status_code=409, detail="This service has already been rated")
    # A single customer score updates the shop and the assigned barber.
    barber_stars = (payload.barber_stars or payload.stars) if visit.barber_id else None
    barber_comment = payload.barber_comment if visit.barber_id else None
    barber_profile_id = visit.barber_profile_id
    if not barber_profile_id and visit.barber_id:
        assigned_barber = db.get(Barber, visit.barber_id)
        barber_profile_id = assigned_barber.barber_profile_id if assigned_barber else None
    db.add(Rating(shop_id=visit.shop_id, queue_entry_id=entry.id if entry else None, appointment_id=appointment.id if appointment else None, barber_id=visit.barber_id, barber_profile_id=barber_profile_id, stars=payload.stars, comment=payload.comment, barber_stars=barber_stars, barber_comment=barber_comment))
    db.commit()
    return {"rated": True}


@app.get("/api/shops/{shop_id}/analytics")
def shop_analytics(shop_id: int, start_date: date | None = None, end_date: date | None = None, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_shop(staff, shop_id)
    shop = db.get(Shop, shop_id)
    entries = list(db.scalars(select(QueueEntry).where(QueueEntry.shop_id == shop_id)).all())
    appointments = list(db.scalars(select(Appointment).where(Appointment.shop_id == shop_id)).all())
    try:
        shop_timezone = ZoneInfo(shop.timezone)
    except ZoneInfoNotFoundError:
        shop_timezone = timezone.utc
    today = datetime.now(shop_timezone).date()
    range_start, range_end = start_date or today, end_date or today
    if range_end < range_start:
        raise HTTPException(status_code=422, detail="End date must be on or after start date")
    def local_date(value: datetime | None) -> date | None:
        if value is None:
            return None
        aware = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
        return aware.astimezone(shop_timezone).date()
    def in_range(value: datetime | None) -> bool:
        value_date = local_date(value)
        return value_date is not None and range_start <= value_date <= range_end
    range_entries = [item for item in entries if item.status != QueueStatus.CANCELLED and in_range(item.completed_at or item.joined_at)]
    range_appointments = [item for item in appointments if in_range(item.scheduled_at)]
    cancelled_appointments = [item for item in range_appointments if item.status == "cancelled"]
    completed = [item for item in entries if item.status == QueueStatus.COMPLETED and in_range(item.completed_at or item.joined_at)]
    all_linked_appointment_ids = {item.appointment_id for item in entries if item.appointment_id and item.status == QueueStatus.COMPLETED}
    completed_appointments = [item for item in range_appointments if item.status == "completed" and item.id not in all_linked_appointment_ids]
    if staff.role == "barber":
        range_entries = [item for item in range_entries if item.barber_id == staff.barber_id]
        range_appointments = [item for item in range_appointments if item.barber_id == staff.barber_id]
        cancelled_appointments = [item for item in cancelled_appointments if item.barber_id == staff.barber_id]
        completed = [item for item in completed if item.barber_id == staff.barber_id]
        completed_appointments = [item for item in completed_appointments if item.barber_id == staff.barber_id]
    def queue_entry_price(item: QueueEntry) -> int:
        if item.total_price_rupees is not None:
            return item.total_price_rupees
        if item.appointment and item.appointment.total_price_rupees is not None:
            return item.appointment.total_price_rupees
        service = db.get(Service, item.service_id) if item.service_id else None
        return service.price_rupees if service else 0
    def appointment_price(item: Appointment) -> int:
        if item.total_price_rupees is not None:
            return item.total_price_rupees
        service = db.get(Service, item.service_id) if item.service_id else None
        return service.price_rupees if service else 0
    revenue = sum(queue_entry_price(item) for item in completed) + sum(appointment_price(item) for item in completed_appointments)
    barber_rows = []
    barbers = list(db.scalars(select(Barber).where(Barber.shop_id == shop_id).order_by(Barber.name)).all())
    for barber in barbers:
        barber_entries = [item for item in entries if item.barber_id == barber.id and item.status != QueueStatus.CANCELLED]
        barber_completed = [item for item in completed if item.barber_id == barber.id]
        barber_completed_appointments = [item for item in completed_appointments if item.barber_id == barber.id]
        barber_ratings = [item for item in db.scalars(select(Rating).where(Rating.barber_id == barber.id, Rating.barber_stars.is_not(None))).all() if in_range(item.created_at)]
        barber_rows.append({
            "barber_id": barber.id,
            "barber_name": barber.name,
            "waiting": sum(item.status == QueueStatus.WAITING for item in barber_entries),
            "serving": sum(item.status == QueueStatus.SERVING for item in barber_entries),
            "completed_services": len(barber_completed) + len(barber_completed_appointments),
            "appointments": sum(item.barber_id == barber.id for item in range_appointments),
            "cancelled_appointments": sum(item.barber_id == barber.id and item.status == "cancelled" for item in range_appointments),
            "average_rating": round(sum(item.barber_stars for item in barber_ratings) / len(barber_ratings), 1) if barber_ratings else 0,
            "review_count": len(barber_ratings),
            "estimated_revenue_rupees": sum(queue_entry_price(item) for item in barber_completed) + sum(appointment_price(item) for item in barber_completed_appointments),
        })
    if staff.role == "barber":
        barber_rows = [row for row in barber_rows if row["barber_id"] == staff.barber_id]
    barber_names = {barber.id: barber.name for barber in barbers}
    unassigned_completed = [item for item in completed if not item.barber_id]
    unassigned_appts = [item for item in completed_appointments if not item.barber_id]
    if staff.role != "barber" and (unassigned_completed or unassigned_appts):
        barber_rows.append({
            "barber_id": 0,
            "barber_name": "Shop Owner / Unassigned",
            "waiting": sum(item.status == QueueStatus.WAITING and not item.barber_id for item in range_entries),
            "serving": sum(item.status == QueueStatus.SERVING and not item.barber_id for item in range_entries),
            "completed_services": len(unassigned_completed) + len(unassigned_appts),
            "appointments": sum(not item.barber_id for item in range_appointments),
            "cancelled_appointments": sum(not item.barber_id and item.status == "cancelled" for item in range_appointments),
            "average_rating": 0,
            "review_count": 0,
            "estimated_revenue_rupees": sum(queue_entry_price(item) for item in unassigned_completed) + sum(appointment_price(item) for item in unassigned_appts),
        })
    revenue_records = [(item.barber_id, queue_entry_price(item), item.completed_at or item.joined_at) for item in completed]
    revenue_records += [(item.barber_id, appointment_price(item), item.scheduled_at) for item in completed_appointments]
    if staff.role == "barber":
        revenue_records = [record for record in revenue_records if record[0] == staff.barber_id]
    daily: dict[str, dict] = {}
    for barber_id, amount, occurred_at in revenue_records:
        occurred_date = local_date(occurred_at)
        if occurred_date is None or not range_start <= occurred_date <= range_end:
            continue
        date_key = occurred_date.isoformat()
        row = daily.setdefault(date_key, {"date": date_key, "total_revenue_rupees": 0, "barbers": {}})
        row["total_revenue_rupees"] += amount
        if barber_id:
            barber_row = row["barbers"].setdefault(barber_id, {"barber_id": barber_id, "barber_name": barber_names.get(barber_id, "Unknown barber"), "revenue_rupees": 0})
            barber_row["revenue_rupees"] += amount
    daily_rows = []
    for row in sorted(daily.values(), key=lambda item: item["date"], reverse=True):
        row["barbers"] = sorted(row["barbers"].values(), key=lambda item: item["barber_name"])
        daily_rows.append(row)
    today_revenue = daily.get(today.isoformat(), {}).get("total_revenue_rupees", 0)
    month_revenue = sum(row["total_revenue_rupees"] for row in daily.values())
    completed_details = [
        {
            "token": f"B{(item.appointment.daily_booking_number or item.appointment.id):02d}" if item.appointment_id and item.appointment else f"A{(item.daily_token_number or item.id):02d}",
            "customer_name": item.customer_name,
            "phone": item.phone,
            "service_name": item.service_names or (item.service.name if item.service else "Service"),
            "barber_name": barber_names.get(item.barber_id, "Shop Owner") if item.barber_id else "Shop Owner",
            "source": item.source,
            "promo_code": item.promo_code,
            "discount_rupees": item.discount_rupees or 0,
            "price_rupees": queue_entry_price(item),
            "completed_at": item.completed_at or item.joined_at,
        }
        for item in sorted(completed, key=lambda x: x.completed_at or x.joined_at, reverse=True)
    ] + [
        {
            "token": f"B{(item.daily_booking_number or item.id):02d}",
            "customer_name": item.customer_name,
            "phone": item.phone,
            "service_name": item.service_names or (item.service.name if item.service else "Service"),
            "barber_name": barber_names.get(item.barber_id, "Shop Owner") if item.barber_id else "Shop Owner",
            "source": "appointment",
            "promo_code": item.promo_code,
            "discount_rupees": item.discount_rupees or 0,
            "price_rupees": appointment_price(item),
            "completed_at": item.scheduled_at,
        }
        for item in sorted(completed_appointments, key=lambda x: x.scheduled_at, reverse=True)
    ]
    appointment_details = [
        {
            "token": f"B{(item.daily_booking_number or item.id):02d}",
            "customer_name": item.customer_name,
            "phone": item.phone,
            "service_name": item.service_names or (item.service.name if item.service else "Service"),
            "barber_name": barber_names.get(item.barber_id, "Shop Owner") if item.barber_id else "Shop Owner",
            "status": item.status,
            "promo_code": item.promo_code,
            "discount_rupees": item.discount_rupees or 0,
            "price_rupees": appointment_price(item),
            "scheduled_at": item.scheduled_at,
        }
        for item in sorted(range_appointments, key=lambda x: x.scheduled_at, reverse=True)
    ]
    return {
        "range_start": range_start,
        "range_end": range_end,
        "total_queue_entries": len(range_entries),
        "completed_services": len(completed) + len(completed_appointments),
        "appointments": len(range_appointments),
        "cancelled_appointments": len(cancelled_appointments),
        "estimated_revenue_rupees": revenue,
        "today_revenue_rupees": today_revenue,
        "month_revenue_rupees": month_revenue,
        "daily_revenue": daily_rows,
        "barbers": barber_rows,
        "completed_details": completed_details,
        "appointment_details": appointment_details,
    }


@app.websocket("/ws/shops/{shop_id}")
async def shop_socket(websocket: WebSocket, shop_id: int):
    await manager.connect(shop_id, websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        manager.disconnect(shop_id, websocket)


@app.websocket("/ws/staff/{shop_id}")
async def staff_socket(websocket: WebSocket, shop_id: int, token: str):
    try:
        payload = decode_access_token(token)
        if int(payload["shop_id"]) != shop_id:
            await websocket.close(code=1008)
            return
    except HTTPException:
        await websocket.close(code=1008)
        return
    await manager.connect(shop_id, websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        manager.disconnect(shop_id, websocket)


_OFFER_THEME_GALLERY = [
    {"id": "holi-women", "label": "Holi · Women", "occasion": "holi", "gender": "women", "url": "/static/offer-themes/holi-women.jpg"},
    {"id": "holi-men", "label": "Holi · Men", "occasion": "holi", "gender": "men", "url": "/static/offer-themes/holi-men.jpg"},
    {"id": "diwali-women", "label": "Diwali · Women", "occasion": "diwali", "gender": "women", "url": "/static/offer-themes/diwali-women.jpg"},
    {"id": "diwali-men", "label": "Diwali · Men", "occasion": "diwali", "gender": "men", "url": "/static/offer-themes/diwali-men.jpg"},
    {"id": "eid-men", "label": "Eid · Men", "occasion": "eid", "gender": "men", "url": "/static/offer-themes/eid-men.jpg"},
    {"id": "wedding-unisex", "label": "Wedding · Unisex", "occasion": "wedding", "gender": "unisex", "url": "/static/offer-themes/wedding-unisex.jpg"},
    {"id": "salon-women", "label": "Salon · Women", "occasion": "custom", "gender": "women", "url": "/static/offer-themes/salon-women.jpg"},
    {"id": "salon-men", "label": "Salon · Men", "occasion": "custom", "gender": "men", "url": "/static/offer-themes/salon-men.jpg"},
]


def _default_offer_image(occasion: str, target_gender: str) -> str:
    occ = (occasion or "custom").lower()
    gen = (target_gender or "unisex").lower()
    mapping = {
        ("holi", "women"): "/static/offer-themes/holi-women.jpg",
        ("holi", "men"): "/static/offer-themes/holi-men.jpg",
        ("holi", "unisex"): "/static/offer-themes/holi-women.jpg",
        ("diwali", "women"): "/static/offer-themes/diwali-women.jpg",
        ("diwali", "men"): "/static/offer-themes/diwali-men.jpg",
        ("diwali", "unisex"): "/static/offer-themes/diwali-women.jpg",
        ("eid", "men"): "/static/offer-themes/eid-men.jpg",
        ("eid", "women"): "/static/offer-themes/diwali-women.jpg",
        ("eid", "unisex"): "/static/offer-themes/eid-men.jpg",
        ("wedding", "women"): "/static/offer-themes/wedding-unisex.jpg",
        ("wedding", "men"): "/static/offer-themes/wedding-unisex.jpg",
        ("wedding", "unisex"): "/static/offer-themes/wedding-unisex.jpg",
    }
    if (occ, gen) in mapping:
        return mapping[(occ, gen)]
    return "/static/offer-themes/salon-women.jpg" if gen == "women" else "/static/offer-themes/salon-men.jpg"


@app.get("/api/offer-themes")
def list_offer_themes():
    return _OFFER_THEME_GALLERY


_PRESET_OFFER_TEMPLATES = [
    {
        "id": None,
        "shop_id": None,
        "name": "Diwali Festive Glow",
        "occasion": "diwali",
        "target_gender": "unisex",
        "image_url": "/static/offer-themes/diwali-women.jpg",
        "subject": "Happy Diwali from {{shop_name}}! Enjoy {{discount}} off",
        "body_template": "Hi {{customer_name}},\n\nWishing you a bright and joyful Diwali! Celebrate the festive season with {{offer_title}} ({{discount}} off) at {{shop_name}}.\n\nUse promo code {{promo_code}} before {{valid_until}} when you book your next grooming session.\n\nSee you soon!",
        "is_preset": True,
    },
    {
        "id": None,
        "shop_id": None,
        "name": "Holi Colour & Care Special",
        "occasion": "holi",
        "target_gender": "unisex",
        "image_url": "/static/offer-themes/holi-women.jpg",
        "subject": "Holi Special at {{shop_name}}: {{discount}} OFF",
        "body_template": "Hi {{customer_name}},\n\nGet festival-ready or refresh after Holi with {{offer_title}} at {{shop_name}}! Enjoy {{discount}} off using code {{promo_code}} (valid until {{valid_until}}).\n\nBook your slot online and skip the wait!",
        "is_preset": True,
    },
    {
        "id": None,
        "shop_id": None,
        "name": "Eid Mubarak Grooming Offer",
        "occasion": "eid",
        "target_gender": "men",
        "image_url": "/static/offer-themes/eid-men.jpg",
        "subject": "Eid Mubarak from {{shop_name}} — {{discount}} Off",
        "body_template": "Hi {{customer_name}},\n\nEid Mubarak! Look your sharpest this Eid with {{offer_title}} at {{shop_name}}.\n\nApply promo code {{promo_code}} for {{discount}} off until {{valid_until}}.",
        "is_preset": True,
    },
    {
        "id": None,
        "shop_id": None,
        "name": "Wedding Season Grooming",
        "occasion": "wedding",
        "target_gender": "unisex",
        "image_url": "/static/offer-themes/wedding-unisex.jpg",
        "subject": "Wedding Season Look at {{shop_name}} — {{discount}} Off",
        "body_template": "Hi {{customer_name}},\n\nHave a wedding coming up? Book {{offer_title}} at {{shop_name}} and get {{discount}} off with code {{promo_code}} (valid till {{valid_until}}).",
        "is_preset": True,
    },
    {
        "id": None,
        "shop_id": None,
        "name": "We Miss You (Win-Back)",
        "occasion": "custom",
        "target_gender": "unisex",
        "image_url": "/static/offer-themes/salon-men.jpg",
        "subject": "We miss you at {{shop_name}}! Here is {{discount}} off",
        "body_template": "Hi {{customer_name}},\n\nIt has been a while since your last visit to {{shop_name}}. Come back and enjoy {{offer_title}} ({{discount}} off) with code {{promo_code}} before {{valid_until}}!",
        "is_preset": True,
    },
]


def _render_campaign_text(
    template_str: str,
    customer_name: str,
    shop_name: str,
    offer: Offer | None,
    booking_url: str,
) -> str:
    discount_str = (
        f"{offer.discount_value}% OFF" if offer and offer.discount_type == "percent"
        else f"Rs.{offer.discount_value} OFF" if offer
        else "Special Offer"
    )
    valid_str = offer.valid_until.strftime("%d %b %Y") if offer and offer.valid_until else "Limited Time"
    replacements = {
        "{{customer_name}}": customer_name or "Valued Customer",
        "{{shop_name}}": shop_name,
        "{{offer_title}}": offer.title if offer else "Special Grooming Offer",
        "{{discount}}": discount_str,
        "{{promo_code}}": offer.promo_code if offer else "",
        "{{valid_until}}": valid_str,
        "{{booking_link}}": booking_url,
    }
    rendered = template_str
    for key, val in replacements.items():
        rendered = rendered.replace(key, val)
    return rendered


@app.get("/api/shops/{shop_id}/offers", response_model=list[OfferOut])
def list_public_offers(shop_id: int, db: Session = Depends(get_db)):
    now = datetime.now(timezone.utc)
    offers = list(db.scalars(
        select(Offer).where(Offer.shop_id == shop_id, Offer.is_active.is_(True)).order_by(Offer.valid_until.asc())
    ).all())
    active = []
    for o in offers:
        vf = _ensure_utc(o.valid_from)
        vu = _ensure_utc(o.valid_until)
        if vf and now < vf:
            continue
        if vu and now > vu:
            continue
        if o.max_redemptions is not None and o.redemption_count >= o.max_redemptions:
            continue
        active.append(o)
    return active


@app.get("/api/shops/{shop_id}/offers/validate", response_model=PromoValidateOut)
def validate_promo_code(
    shop_id: int,
    request: Request,
    code: str = Query(min_length=1, max_length=30),
    service_ids: list[int] = Query(default=[]),
    package_ids: list[int] = Query(default=[]),
    phone: str | None = Query(default=None),
    email: str | None = Query(default=None),
    db: Session = Depends(get_db),
):
    customer = optional_customer(request, db)
    services = list(db.scalars(
        select(Service).where(Service.id.in_(service_ids), Service.shop_id == shop_id, Service.is_active.is_(True))
    ).all()) if service_ids else []
    packages = list(db.scalars(
        select(ServicePackage).where(ServicePackage.id.in_(package_ids), ServicePackage.shop_id == shop_id, ServicePackage.is_active.is_(True))
    ).all()) if package_ids else []
    pkg_service_ids = [int(it["service_id"]) for pkg in packages for it in (pkg.items or []) if it.get("service_id")]
    promo_service_ids = list(dict.fromkeys([*service_ids, *pkg_service_ids]))
    base_price = (sum(s.price_rupees for s in services) if services else 0) + (sum(p.offer_price_rupees for p in packages) if packages else 0)
    offer, norm_code, discount, final_price = _apply_shop_promo(
        db,
        shop_id,
        code,
        promo_service_ids,
        base_price,
        increment=False,
        customer_id=customer.id if customer else None,
        customer_phone=phone or (customer.phone if customer else None),
        customer_email=email or (customer.email if customer else None),
    )
    assert offer is not None and norm_code is not None
    return PromoValidateOut(
        valid=True,
        promo_code=norm_code,
        offer_id=offer.id,
        title=offer.title,
        discount_type=offer.discount_type,
        discount_value=offer.discount_value,
        original_price_rupees=base_price,
        discount_rupees=discount,
        final_price_rupees=final_price if final_price is not None else 0,
    )


@app.get("/api/staff/shops/{shop_id}/offers", response_model=list[OfferOut])
def list_staff_offers(shop_id: int, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_shop(staff, shop_id)
    return list(db.scalars(select(Offer).where(Offer.shop_id == shop_id).order_by(Offer.created_at.desc())).all())


@app.post("/api/staff/shops/{shop_id}/offer-image")
async def upload_offer_image(shop_id: int, image: UploadFile = File(...), staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_shop(staff, shop_id)
    require_owner(staff)
    extensions = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}
    if extensions.get(image.content_type or "") is None:
        raise HTTPException(status_code=415, detail="Upload a JPG, PNG or WebP image")
    content = await image.read(5 * 1024 * 1024 + 1)
    if len(content) > 5 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Offer image must be 5 MB or smaller")
    if not content:
        raise HTTPException(status_code=400, detail="The selected image is empty")
    img_key = f"offer_image_{shop_id}_{secrets.token_hex(6)}"
    url = save_media_asset(db, img_key, content, image.content_type or "image/jpeg", f"/api/offer-images/{img_key}")
    db.commit()
    return {"image_url": url}


@app.get("/api/offer-images/{image_key}")
def get_offer_image(image_key: str, db: Session = Depends(get_db)):
    asset = db.scalar(select(MediaAsset).where(MediaAsset.asset_key == image_key))
    if asset is None:
        raise HTTPException(status_code=404, detail="Offer image not found")
    return Response(content=asset.data, media_type=asset.content_type, headers={"Cache-Control": "public, max-age=86400", "ETag": f'"{asset.etag}"'})


@app.post("/api/staff/shops/{shop_id}/offers", response_model=OfferOut, status_code=201)
def create_staff_offer(
    shop_id: int,
    payload: OfferCreate,
    staff: StaffUser = Depends(current_staff),
    db: Session = Depends(get_db),
):
    require_shop(staff, shop_id)
    require_owner(staff)
    code = payload.promo_code.strip().upper()
    if payload.discount_type == "percent" and payload.discount_value > 100:
        raise HTTPException(status_code=400, detail="Percentage discount cannot exceed 100%")
    existing = db.scalar(select(Offer).where(Offer.shop_id == shop_id, Offer.promo_code == code))
    if existing:
        raise HTTPException(status_code=409, detail=f"Promo code '{code}' already exists for this shop")
    valid_from = _ensure_utc(payload.valid_from) or datetime.now(timezone.utc)
    valid_until = _ensure_utc(payload.valid_until)
    if valid_until and valid_until <= valid_from:
        raise HTTPException(status_code=400, detail="valid_until must be after valid_from")
    offer = Offer(
        shop_id=shop_id,
        title=payload.title.strip(),
        occasion=payload.occasion,
        target_gender=payload.target_gender,
        image_url=payload.image_url.strip() if payload.image_url else _default_offer_image(payload.occasion, payload.target_gender),
        description=payload.description.strip() if payload.description else None,
        discount_type=payload.discount_type,
        discount_value=payload.discount_value,
        promo_code=code,
        service_ids=payload.service_ids or None,
        valid_from=valid_from,
        valid_until=valid_until,
        max_redemptions=payload.max_redemptions,
        is_active=True,
    )
    db.add(offer)
    db.commit()
    db.refresh(offer)
    return offer


@app.patch("/api/staff/shops/{shop_id}/offers/{offer_id}", response_model=OfferOut)
def update_staff_offer(
    shop_id: int,
    offer_id: int,
    payload: OfferUpdate,
    staff: StaffUser = Depends(current_staff),
    db: Session = Depends(get_db),
):
    require_shop(staff, shop_id)
    require_owner(staff)
    offer = db.scalar(select(Offer).where(Offer.id == offer_id, Offer.shop_id == shop_id))
    if offer is None:
        raise HTTPException(status_code=404, detail="Offer not found")
    if payload.is_active is not None:
        offer.is_active = payload.is_active
    if payload.title is not None:
        offer.title = payload.title.strip()
    if payload.valid_until is not None:
        offer.valid_until = _ensure_utc(payload.valid_until)
    if payload.max_redemptions is not None:
        offer.max_redemptions = payload.max_redemptions
    db.commit()
    db.refresh(offer)
    return offer


@app.delete("/api/staff/shops/{shop_id}/offers/{offer_id}", status_code=204)
def delete_staff_offer(
    shop_id: int,
    offer_id: int,
    staff: StaffUser = Depends(current_staff),
    db: Session = Depends(get_db),
):
    require_shop(staff, shop_id)
    require_owner(staff)
    offer = db.scalar(select(Offer).where(Offer.id == offer_id, Offer.shop_id == shop_id))
    if offer is None:
        raise HTTPException(status_code=404, detail="Offer not found")
    db.delete(offer)
    db.commit()


@app.get("/api/staff/shops/{shop_id}/offer-templates", response_model=list[OfferTemplateOut])
def list_offer_templates(shop_id: int, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_shop(staff, shop_id)
    custom = list(db.scalars(
        select(OfferTemplate).where(OfferTemplate.shop_id == shop_id).order_by(OfferTemplate.created_at.desc())
    ).all())
    out = [
        OfferTemplateOut(
            id=t.id, shop_id=t.shop_id, name=t.name, occasion=t.occasion,
            target_gender=t.target_gender,
            image_url=t.image_url or _default_offer_image(t.occasion, t.target_gender),
            subject=t.subject, body_template=t.body_template, is_preset=False,
        )
        for t in custom
    ]
    out.extend(OfferTemplateOut(**preset) for preset in _PRESET_OFFER_TEMPLATES)
    return out


@app.post("/api/staff/shops/{shop_id}/offer-templates", response_model=OfferTemplateOut, status_code=201)
def create_offer_template(
    shop_id: int,
    payload: OfferTemplateCreate,
    staff: StaffUser = Depends(current_staff),
    db: Session = Depends(get_db),
):
    require_shop(staff, shop_id)
    require_owner(staff)
    tpl = OfferTemplate(
        shop_id=shop_id,
        name=payload.name.strip(),
        occasion=payload.occasion,
        target_gender=payload.target_gender,
        image_url=payload.image_url.strip() if payload.image_url else _default_offer_image(payload.occasion, payload.target_gender),
        subject=payload.subject.strip(),
        body_template=payload.body_template.strip(),
    )
    db.add(tpl)
    db.commit()
    db.refresh(tpl)
    return OfferTemplateOut(
        id=tpl.id, shop_id=tpl.shop_id, name=tpl.name, occasion=tpl.occasion,
        target_gender=tpl.target_gender, image_url=tpl.image_url,
        subject=tpl.subject, body_template=tpl.body_template, is_preset=False,
    )


@app.delete("/api/staff/shops/{shop_id}/offer-templates/{template_id}", status_code=204)
def delete_offer_template(
    shop_id: int,
    template_id: int,
    staff: StaffUser = Depends(current_staff),
    db: Session = Depends(get_db),
):
    require_shop(staff, shop_id)
    require_owner(staff)
    tpl = db.scalar(select(OfferTemplate).where(OfferTemplate.id == template_id, OfferTemplate.shop_id == shop_id))
    if tpl is None:
        raise HTTPException(status_code=404, detail="Template not found")
    db.delete(tpl)
    db.commit()


@app.get("/api/staff/shops/{shop_id}/campaigns", response_model=list[CampaignOut])
def list_campaigns(shop_id: int, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_shop(staff, shop_id)
    return list(db.scalars(
        select(OfferCampaign).where(OfferCampaign.shop_id == shop_id).order_by(OfferCampaign.created_at.desc())
    ).all())


@app.post("/api/staff/shops/{shop_id}/campaigns/broadcast", response_model=CampaignOut, status_code=201)
def broadcast_offer_campaign(
    shop_id: int,
    payload: CampaignBroadcastCreate,
    request: Request,
    staff: StaffUser = Depends(current_staff),
    db: Session = Depends(get_db),
):
    require_shop(staff, shop_id)
    require_owner(staff)
    shop = db.get(Shop, shop_id)
    if shop is None:
        raise HTTPException(status_code=404, detail="Shop not found")

    offer = db.scalar(select(Offer).where(Offer.id == payload.offer_id, Offer.shop_id == shop_id)) if payload.offer_id else None
    if payload.offer_id and offer is None:
        raise HTTPException(status_code=404, detail="Selected offer not found")

    now = datetime.now(timezone.utc)
    cutoff_90 = now - timedelta(days=90)
    cutoff_30 = now - timedelta(days=30)

    # Gather past customers of this shop with their latest visit timestamp
    q_entries = list(db.scalars(
        select(QueueEntry).options(selectinload(QueueEntry.push_subscriptions)).where(QueueEntry.shop_id == shop_id)
    ).all())
    appts = list(db.scalars(select(Appointment).where(Appointment.shop_id == shop_id)).all())

    customer_ids = {e.customer_id for e in q_entries if e.customer_id} | {a.customer_id for a in appts if a.customer_id}
    users_by_id = {
        u.id: u for u in db.scalars(select(CustomerUser).where(CustomerUser.id.in_(customer_ids))).all()
    } if customer_ids else {}

    contacts: dict[str, dict] = {}
    for e in q_entries:
        u = users_by_id.get(e.customer_id) if e.customer_id else None
        email = (u.email if u and u.email else e.email)
        key = f"cid:{e.customer_id}" if e.customer_id else (f"email:{email.lower()}" if email else f"phone:{e.phone or e.id}")
        visit_at = _ensure_utc(e.completed_at or e.joined_at) or now
        rec = contacts.setdefault(key, {"name": e.customer_name, "email": email, "last_visit": visit_at, "push_subs": []})
        if visit_at > rec["last_visit"]:
            rec["last_visit"] = visit_at
        if email and not rec["email"]:
            rec["email"] = email
        rec["push_subs"].extend(e.push_subscriptions or [])

    for a in appts:
        u = users_by_id.get(a.customer_id) if a.customer_id else None
        email = u.email if u and u.email else None
        key = f"cid:{a.customer_id}" if a.customer_id else (f"email:{email.lower()}" if email else f"phone:{a.phone or a.id}")
        visit_at = _ensure_utc(a.scheduled_at or a.created_at) or now
        rec = contacts.setdefault(key, {"name": a.customer_name, "email": email, "last_visit": visit_at, "push_subs": []})
        if visit_at > rec["last_visit"]:
            rec["last_visit"] = visit_at
        if email and not rec["email"]:
            rec["email"] = email

    # Segment filtering
    targeted: list[dict] = []
    for rec in contacts.values():
        if payload.audience_segment == "recent_90d" and rec["last_visit"] < cutoff_90:
            continue
        if payload.audience_segment == "inactive_30d" and rec["last_visit"] >= cutoff_30:
            continue
        targeted.append(rec)

    base_url = str(request.base_url).rstrip("/")
    booking_url = f"{base_url}/customer?shop={shop_id}" + (f"&offer={offer.promo_code}" if offer else "")

    flyer_rel_img = (
        (payload.image_url.strip() if payload.image_url else None)
        or (offer.image_url if offer and offer.image_url else None)
        or (_default_offer_image(offer.occasion, offer.target_gender) if offer else "/static/offer-themes/salon-men.jpg")
    )
    flyer_full_img = flyer_rel_img if flyer_rel_img.startswith("http") else f"{base_url}{flyer_rel_img}"
    service_lines: list[str] = []
    if offer and offer.service_ids:
        svcs = list(db.scalars(select(Service).where(Service.id.in_(offer.service_ids), Service.shop_id == shop_id)).all())
        service_lines = [s.name for s in svcs]
    elif offer:
        svcs = list(db.scalars(select(Service).where(Service.shop_id == shop_id, Service.is_active.is_(True))).all())
        service_lines = [s.name for s in svcs[:6]]
    discount_label = (
        f"{offer.discount_value}% OFF" if offer and offer.discount_type == "percent"
        else f"₹{offer.discount_value} OFF" if offer
        else None
    )
    valid_until_str = offer.valid_until.strftime("%d %b %Y") if offer and offer.valid_until else None

    sent_count = 0
    failed_count = 0
    seen_emails: set[str] = set()
    push_subs: list[PushSubscription] = []

    for rec in targeted:
        if payload.channel in ("email", "both") and rec["email"]:
            em = rec["email"].strip().lower()
            if em not in seen_emails:
                seen_emails.add(em)
                subj = _render_campaign_text(payload.subject, rec["name"], shop.name, offer, booking_url)
                body = _render_campaign_text(payload.body_template, rec["name"], shop.name, offer, booking_url)
                if send_offer_campaign_email(
                    em,
                    shop.name,
                    subj,
                    body,
                    booking_url,
                    promo_code=offer.promo_code if offer else None,
                    offer_title=offer.title if offer else None,
                    occasion=offer.occasion if offer else None,
                    discount_label=discount_label,
                    valid_until_str=valid_until_str,
                    service_lines=service_lines,
                    image_url=flyer_full_img,
                ):
                    sent_count += 1
                else:
                    failed_count += 1
        if payload.channel in ("push", "both") and rec["push_subs"]:
            push_subs.extend(rec["push_subs"])

    if payload.channel in ("push", "both") and push_subs:
        push_subj = _render_campaign_text(payload.subject, "Customer", shop.name, offer, booking_url)
        push_body = _render_campaign_text(payload.body_template, "Customer", shop.name, offer, booking_url)
        p_sent, p_fail = send_offer_push_notifications(db, push_subs, push_subj, push_body[:180], booking_url)
        sent_count += p_sent
        failed_count += p_fail

    sample_subj = _render_campaign_text(payload.subject, "Customer", shop.name, offer, booking_url)
    sample_body = _render_campaign_text(payload.body_template, "Customer", shop.name, offer, booking_url)
    campaign = OfferCampaign(
        shop_id=shop_id,
        offer_id=offer.id if offer else None,
        template_id=payload.template_id,
        subject=sample_subj,
        body_rendered=sample_body,
        audience_segment=payload.audience_segment,
        channel=payload.channel,
        image_url=flyer_rel_img,
        recipient_count=len(targeted),
        sent_count=sent_count,
        failed_count=failed_count,
        created_by_id=staff.id,
    )
    db.add(campaign)
    db.commit()
    db.refresh(campaign)
    return campaign


@app.get("/api/shops/{shop_id}/team-invitations", response_model=list[TeamInvitationOut])
def list_team_invitations(shop_id: int, staff: StaffUser = Depends(current_staff), db: Session = Depends(get_db)):
    require_shop(staff, shop_id)
    return list(db.scalars(
        select(TeamInvitation).where(TeamInvitation.shop_id == shop_id).order_by(TeamInvitation.created_at.desc())
    ).all())


@app.post("/api/shops/{shop_id}/team-invitations", response_model=TeamInvitationOut, status_code=201)
def create_team_invitation(
    shop_id: int,
    payload: TeamInvitationCreate,
    request: Request,
    background_tasks: BackgroundTasks,
    staff: StaffUser = Depends(current_staff),
    db: Session = Depends(get_db),
):
    require_shop(staff, shop_id)
    require_owner(staff)
    shop = db.get(Shop, shop_id)
    if shop is None:
        raise HTTPException(status_code=404, detail="Shop not found")
    email = str(payload.email).strip().lower()
    if db.scalar(select(StaffUser.id).where(StaffUser.email == email)):
        raise HTTPException(status_code=409, detail="This email already has an active staff account")
    existing_pending = db.scalar(
        select(TeamInvitation).where(
            TeamInvitation.shop_id == shop_id,
            TeamInvitation.email == email,
            TeamInvitation.status == "pending",
        )
    )
    if existing_pending:
        raise HTTPException(status_code=409, detail="A pending invitation has already been sent to this email")
    if payload.career_started_on and payload.career_started_on > date.today():
        raise HTTPException(status_code=422, detail="Career start date cannot be in the future")

    raw_token = secrets.token_urlsafe(24)
    token_hash = hashlib.sha256(raw_token.encode()).hexdigest()
    now = datetime.now(timezone.utc)
    inv = TeamInvitation(
        shop_id=shop_id,
        invite_type=payload.invite_type,
        name=payload.name.strip(),
        email=email,
        phone=normalize_phone(payload.phone),
        role="barber" if payload.invite_type == "barber" else payload.role,
        barber_id=payload.barber_id,
        career_started_on=payload.career_started_on,
        specialities=payload.specialities or None,
        token_hash=token_hash,
        status="pending",
        expires_at=now + timedelta(days=7),
    )
    db.add(inv)
    db.commit()
    db.refresh(inv)

    base_url = str(request.base_url).rstrip("/")
    invite_url = f"{base_url}/staff?invite_token={raw_token}"
    role_label = "Barber" if inv.invite_type == "barber" else inv.role.title()
    if settings.environment == "production":
        send_team_invite_email(email, inv.name, shop.name, role_label, invite_url)
    else:
        background_tasks.add_task(send_team_invite_email, email, inv.name, shop.name, role_label, invite_url)

    out = TeamInvitationOut(
        id=inv.id,
        shop_id=inv.shop_id,
        invite_type=inv.invite_type,
        name=inv.name,
        email=inv.email,
        phone=inv.phone,
        role=inv.role,
        barber_id=inv.barber_id,
        status=inv.status,
        expires_at=inv.expires_at,
        created_at=inv.created_at,
        invite_url=invite_url if settings.environment != "production" else None,
    )
    return out


@app.delete("/api/shops/{shop_id}/team-invitations/{invite_id}", status_code=204)
def delete_team_invitation(
    shop_id: int,
    invite_id: int,
    staff: StaffUser = Depends(current_staff),
    db: Session = Depends(get_db),
):
    require_shop(staff, shop_id)
    require_owner(staff)
    inv = db.scalar(select(TeamInvitation).where(TeamInvitation.id == invite_id, TeamInvitation.shop_id == shop_id))
    if inv is None:
        raise HTTPException(status_code=404, detail="Invitation not found")
    db.delete(inv)
    db.commit()


@app.get("/api/team-invitations/{raw_token}")
def get_team_invitation(raw_token: str, db: Session = Depends(get_db)):
    token_hash = hashlib.sha256(raw_token.encode()).hexdigest()
    inv = db.scalar(select(TeamInvitation).where(TeamInvitation.token_hash == token_hash))
    if inv is None:
        raise HTTPException(status_code=404, detail="Invitation link is invalid or not found.")
    if inv.status == "approved":
        raise HTTPException(status_code=410, detail="This invitation link is no longer valid (already approved).")
    if inv.status == "rejected":
        raise HTTPException(status_code=410, detail="This invitation link is no longer valid (already declined).")
    now = datetime.now(timezone.utc)
    exp = _ensure_utc(inv.expires_at)
    if exp and exp < now:
        raise HTTPException(status_code=410, detail="This invitation link has expired.")
    shop = db.get(Shop, inv.shop_id)
    return {
        "id": inv.id,
        "shop_id": inv.shop_id,
        "shop_name": shop.name if shop else "GroomNize Shop",
        "invite_type": inv.invite_type,
        "name": inv.name,
        "email": inv.email,
        "role": inv.role,
        "status": inv.status,
        "expires_at": inv.expires_at,
    }


@app.post("/api/team-invitations/{raw_token}/respond")
def respond_team_invitation(raw_token: str, payload: TeamInvitationRespond, db: Session = Depends(get_db)):
    token_hash = hashlib.sha256(raw_token.encode()).hexdigest()
    inv = db.scalar(select(TeamInvitation).where(TeamInvitation.token_hash == token_hash))
    if inv is None:
        raise HTTPException(status_code=404, detail="Invitation link is invalid or not found.")
    if inv.status != "pending":
        raise HTTPException(status_code=410, detail=f"This invitation link is no longer valid (already {inv.status}).")
    now = datetime.now(timezone.utc)
    exp = _ensure_utc(inv.expires_at)
    if exp and exp < now:
        raise HTTPException(status_code=400, detail="This invitation has expired")

    if payload.action == "reject":
        inv.status = "rejected"
        db.commit()
        return {"status": "rejected", "message": "You have declined the invitation."}

    if not payload.password or len(payload.password) < 8:
        raise HTTPException(status_code=422, detail="Choose a password of at least 8 characters to complete registration")
    if db.scalar(select(StaffUser.id).where(StaffUser.email == inv.email)):
        raise HTTPException(status_code=409, detail="An account with this email already exists")

    barber_id = inv.barber_id
    barber_profile_id = None
    if inv.invite_type == "barber":
        profile = db.scalar(select(BarberProfile).where(func.lower(BarberProfile.email) == inv.email))
        if profile is None:
            barber_number = f"BRB-{secrets.token_hex(3).upper()}"
            while db.scalar(select(BarberProfile.id).where(BarberProfile.barber_number == barber_number)):
                barber_number = f"BRB-{secrets.token_hex(3).upper()}"
            profile = BarberProfile(
                barber_number=barber_number,
                full_name=inv.name,
                email=inv.email,
                phone=inv.phone,
                career_started_on=inv.career_started_on,
                specialities=inv.specialities,
            )
            db.add(profile)
            db.flush()
        barber_profile_id = profile.id
        membership = ShopBarberMembership(
            barber_profile_id=profile.id,
            shop_id=inv.shop_id,
            role="barber",
            status="active",
            is_active=True,
            display_name=inv.name,
        )
        db.add(membership)
        db.flush()
        shop_obj = db.get(Shop, inv.shop_id)
        if shop_obj:
            for weekday in range(7):
                db.add(BarberWeeklyAvailability(membership_id=membership.id, weekday=weekday, starts_at=dt_time.fromisoformat(shop_obj.opens_at), ends_at=dt_time.fromisoformat(shop_obj.closes_at)))
        barber = Barber(
            shop_id=inv.shop_id,
            barber_profile_id=profile.id,
            membership_id=membership.id,
            name=inv.name,
            is_active=True,
        )
        db.add(barber)
        db.flush()
        barber_id = barber.id
        shop_svcs = list(db.scalars(select(Service).where(Service.shop_id == inv.shop_id, Service.is_active.is_(True))).all())
        for svc in shop_svcs:
            db.add(BarberServiceAssignment(membership_id=membership.id, service_id=svc.id, is_active=True))

    user = StaffUser(
        shop_id=inv.shop_id,
        barber_id=barber_id,
        barber_profile_id=barber_profile_id,
        name=inv.name,
        email=inv.email,
        phone=inv.phone,
        password_hash=hash_password(payload.password),
        role="barber" if inv.invite_type == "barber" else inv.role,
        is_active=True,
        must_change_password=False,
    )
    db.add(user)
    inv.status = "approved"
    db.commit()
    return {"status": "approved", "message": "Registration approved! You can now sign in with your email and password."}
