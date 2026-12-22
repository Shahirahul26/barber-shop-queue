from datetime import date, datetime, time as dt_time, timezone
from enum import Enum
from uuid import uuid4

from sqlalchemy import Boolean, CheckConstraint, Date, DateTime, Enum as SqlEnum, Float, ForeignKey, Integer, JSON, LargeBinary, String, Text, Time, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class QueueStatus(str, Enum):
    WAITING = "waiting"
    SERVING = "serving"
    COMPLETED = "completed"
    SKIPPED = "skipped"
    CANCELLED = "cancelled"


class Shop(Base):
    __tablename__ = "shops"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    address: Mapped[str] = mapped_column(String(240))
    phone: Mapped[str | None] = mapped_column(String(20), nullable=True)
    gst_number: Mapped[str | None] = mapped_column(String(15), nullable=True)
    aadhaar_number: Mapped[str | None] = mapped_column(String(12), nullable=True)
    pan_number: Mapped[str | None] = mapped_column(String(10), nullable=True)
    kyc_document_url: Mapped[str | None] = mapped_column(String(300), nullable=True)
    slug: Mapped[str] = mapped_column(String(140), unique=True, index=True)
    latitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    longitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    approval_status: Mapped[str] = mapped_column(String(20), default="approved", index=True)
    timezone: Mapped[str] = mapped_column(String(64), default="Asia/Kolkata")
    opens_at: Mapped[str] = mapped_column(String(5), default="09:00")
    closes_at: Mapped[str] = mapped_column(String(5), default="20:00")
    queue_paused: Mapped[bool] = mapped_column(Boolean, default=False)
    appointments_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    photo_url: Mapped[str | None] = mapped_column(String(300), nullable=True)
    gender_type: Mapped[str] = mapped_column(String(20), default="unisex")
    appointment_grace_minutes: Mapped[int] = mapped_column(Integer, default=10)
    cleanup_buffer_minutes: Mapped[int] = mapped_column(Integer, default=0)
    founding_barber_profile_id: Mapped[int | None] = mapped_column(ForeignKey("barber_profiles.id", use_alter=True), nullable=True)
    services: Mapped[list["Service"]] = relationship(back_populates="shop")
    barbers: Mapped[list["Barber"]] = relationship(back_populates="shop")
    staff: Mapped[list["StaffUser"]] = relationship(back_populates="shop")
    queue_entries: Mapped[list["QueueEntry"]] = relationship(back_populates="shop")
    appointments: Mapped[list["Appointment"]] = relationship(back_populates="shop")
    ratings: Mapped[list["Rating"]] = relationship(back_populates="shop")
    packages: Mapped[list["ServicePackage"]] = relationship(back_populates="shop")
    closed_dates: Mapped[list["ShopClosedDate"]] = relationship(back_populates="shop", cascade="all, delete-orphan")


class ShopClosedDate(Base):
    __tablename__ = "shop_closed_dates"
    __table_args__ = (UniqueConstraint("shop_id", "closed_date", name="uq_shop_closed_date"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    shop_id: Mapped[int] = mapped_column(ForeignKey("shops.id", ondelete="CASCADE"), index=True)
    closed_date: Mapped[date] = mapped_column(Date, index=True)
    reason: Mapped[str | None] = mapped_column(String(200), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    shop: Mapped["Shop"] = relationship(back_populates="closed_dates")


class PlatformSetting(Base):
    __tablename__ = "platform_settings"
    key: Mapped[str] = mapped_column(String(80), primary_key=True)
    value: Mapped[str] = mapped_column(Text)


class CustomerUser(Base):
    __tablename__ = "customer_users"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    age: Mapped[int | None] = mapped_column(Integer, nullable=True)
    date_of_birth: Mapped[date | None] = mapped_column(Date, nullable=True)
    gender: Mapped[str | None] = mapped_column(String(30), nullable=True)
    email: Mapped[str | None] = mapped_column(String(255), unique=True, nullable=True, index=True)
    phone: Mapped[str | None] = mapped_column(String(20), unique=True, nullable=True, index=True)
    is_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    terms_accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    otp_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    otp_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    otp_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    otp_attempts: Mapped[int] = mapped_column(Integer, default=0)
    mpin_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)
    mpin_set_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    mpin_failed_attempts: Mapped[int] = mapped_column(Integer, default=0)
    mpin_locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    referral_code: Mapped[str | None] = mapped_column(String(24), unique=True, nullable=True, index=True)
    referred_by_customer_id: Mapped[int | None] = mapped_column(ForeignKey("customer_users.id"), nullable=True, index=True)
    referral_rewarded: Mapped[bool] = mapped_column(Boolean, default=False)
    wallet_balance_rupees: Mapped[int] = mapped_column(Integer, default=0)
    free_booking_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    google_sub: Mapped[str | None] = mapped_column(String(128), unique=True, nullable=True, index=True)
    facebook_id: Mapped[str | None] = mapped_column(String(128), unique=True, nullable=True, index=True)
    whatsapp_phone: Mapped[str | None] = mapped_column(String(20), nullable=True, index=True)
    auth_provider: Mapped[str] = mapped_column(String(20), default="otp")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class WalletTransaction(Base):
    __tablename__ = "wallet_transactions"
    id: Mapped[int] = mapped_column(primary_key=True)
    customer_id: Mapped[int] = mapped_column(ForeignKey("customer_users.id"), index=True)
    tx_type: Mapped[str] = mapped_column(String(40), index=True)
    amount_rupees: Mapped[int] = mapped_column(Integer)
    balance_after: Mapped[int] = mapped_column(Integer)
    appointment_id: Mapped[int | None] = mapped_column(ForeignKey("appointments.id"), nullable=True, index=True)
    referred_customer_id: Mapped[int | None] = mapped_column(ForeignKey("customer_users.id"), nullable=True, index=True)
    note: Mapped[str | None] = mapped_column(String(240), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class PlatformAlert(Base):
    __tablename__ = "platform_alerts"
    id: Mapped[int] = mapped_column(primary_key=True)
    shop_id: Mapped[int | None] = mapped_column(ForeignKey("shops.id"), nullable=True, index=True)
    alert_type: Mapped[str] = mapped_column(String(50), index=True)
    severity: Mapped[str] = mapped_column(String(20), default="warning")
    title: Mapped[str] = mapped_column(String(160))
    message: Mapped[str] = mapped_column(Text)
    is_resolved: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class StaffUser(Base):
    __tablename__ = "staff_users"
    id: Mapped[int] = mapped_column(primary_key=True)
    shop_id: Mapped[int | None] = mapped_column(ForeignKey("shops.id"), nullable=True, index=True)
    barber_id: Mapped[int | None] = mapped_column(ForeignKey("barbers.id"), nullable=True, index=True)
    barber_profile_id: Mapped[int | None] = mapped_column(ForeignKey("barber_profiles.id"), nullable=True, index=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    phone: Mapped[str | None] = mapped_column(String(20), unique=True, nullable=True, index=True)
    name: Mapped[str] = mapped_column(String(100), default="Shop Owner")
    password_hash: Mapped[str] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(20), default="owner")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    is_platform_admin: Mapped[bool] = mapped_column(Boolean, default=False)
    must_change_password: Mapped[bool] = mapped_column(Boolean, default=False)
    password_reset_token_hash: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    password_reset_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    mpin_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)
    mpin_set_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    mpin_failed_attempts: Mapped[int] = mapped_column(Integer, default=0)
    mpin_locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    otp_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    otp_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    otp_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    otp_attempts: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    shop: Mapped[Shop | None] = relationship(back_populates="staff")
    barber: Mapped["Barber | None"] = relationship()


class TrustedDeviceSession(Base):
    __tablename__ = "trusted_device_sessions"
    __table_args__ = (
        UniqueConstraint("customer_id", "device_id", name="uq_customer_trusted_device"),
        UniqueConstraint("staff_user_id", "device_id", name="uq_staff_trusted_device"),
        CheckConstraint("(customer_id IS NOT NULL) <> (staff_user_id IS NOT NULL)", name="ck_trusted_device_one_account"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    customer_id: Mapped[int | None] = mapped_column(ForeignKey("customer_users.id"), nullable=True, index=True)
    staff_user_id: Mapped[int | None] = mapped_column(ForeignKey("staff_users.id"), nullable=True, index=True)
    device_id: Mapped[str] = mapped_column(String(64), index=True)
    device_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    last_used_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class BarberProfile(Base):
    __tablename__ = "barber_profiles"
    id: Mapped[int] = mapped_column(primary_key=True)
    barber_number: Mapped[str] = mapped_column(String(20), unique=True, index=True)
    legacy_barber_id: Mapped[int | None] = mapped_column(Integer, unique=True, nullable=True)
    full_name: Mapped[str] = mapped_column(String(100))
    photo_url: Mapped[str | None] = mapped_column(String(300), nullable=True)
    phone: Mapped[str | None] = mapped_column(String(20), nullable=True, index=True)
    email: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    gender: Mapped[str | None] = mapped_column(String(30), nullable=True)
    career_started_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    biography: Mapped[str | None] = mapped_column(Text, nullable=True)
    specialities: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    certifications: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class ShopBarberMembership(Base):
    __tablename__ = "barber_shop_memberships"
    id: Mapped[int] = mapped_column(primary_key=True)
    barber_profile_id: Mapped[int] = mapped_column(ForeignKey("barber_profiles.id"), index=True)
    shop_id: Mapped[int] = mapped_column(ForeignKey("shops.id"), index=True)
    role: Mapped[str] = mapped_column(String(30), default="barber")
    joined_on: Mapped[date] = mapped_column(Date, default=date.today)
    left_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="active", index=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    display_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    commission_percent: Mapped[float | None] = mapped_column(Float, nullable=True)
    owner_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    transfer_approval_status: Mapped[str] = mapped_column(String(20), default="approved")


class BarberServiceAssignment(Base):
    __tablename__ = "barber_service_assignments"
    __table_args__ = (UniqueConstraint("membership_id", "service_id", name="uq_barber_membership_service"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    membership_id: Mapped[int] = mapped_column(ForeignKey("barber_shop_memberships.id"), index=True)
    service_id: Mapped[int] = mapped_column(ForeignKey("services.id"), index=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)


class BarberWeeklyAvailability(Base):
    __tablename__ = "barber_weekly_availability"
    id: Mapped[int] = mapped_column(primary_key=True)
    membership_id: Mapped[int] = mapped_column(ForeignKey("barber_shop_memberships.id"), index=True)
    weekday: Mapped[int] = mapped_column(Integer)
    starts_at: Mapped[dt_time] = mapped_column(Time)
    ends_at: Mapped[dt_time] = mapped_column(Time)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)


class BarberAvailabilityException(Base):
    __tablename__ = "barber_availability_exceptions"
    id: Mapped[int] = mapped_column(primary_key=True)
    membership_id: Mapped[int] = mapped_column(ForeignKey("barber_shop_memberships.id"), index=True)
    exception_type: Mapped[str] = mapped_column(String(30))
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    reason: Mapped[str | None] = mapped_column(String(300), nullable=True)
    approval_status: Mapped[str] = mapped_column(String(20), default="approved", index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class BarberMembershipRequest(Base):
    __tablename__ = "barber_membership_requests"
    id: Mapped[int] = mapped_column(primary_key=True)
    barber_profile_id: Mapped[int] = mapped_column(ForeignKey("barber_profiles.id"), index=True)
    shop_id: Mapped[int] = mapped_column(ForeignKey("shops.id"), index=True)
    requested_by_id: Mapped[int | None] = mapped_column(ForeignKey("staff_users.id"), nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="pending", index=True)
    message: Mapped[str | None] = mapped_column(String(300), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class BarberPortfolioImage(Base):
    __tablename__ = "barber_portfolio_images"
    id: Mapped[int] = mapped_column(primary_key=True)
    barber_profile_id: Mapped[int] = mapped_column(ForeignKey("barber_profiles.id"), index=True)
    image_url: Mapped[str] = mapped_column(String(300))
    caption: Mapped[str | None] = mapped_column(String(160), nullable=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)


class Barber(Base):
    __tablename__ = "barbers"
    id: Mapped[int] = mapped_column(primary_key=True)
    shop_id: Mapped[int] = mapped_column(ForeignKey("shops.id"), index=True)
    barber_profile_id: Mapped[int | None] = mapped_column(ForeignKey("barber_profiles.id"), nullable=True, index=True)
    membership_id: Mapped[int | None] = mapped_column(ForeignKey("barber_shop_memberships.id"), nullable=True, index=True)
    name: Mapped[str] = mapped_column(String(100))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    shop: Mapped[Shop] = relationship(back_populates="barbers")
    queue_entries: Mapped[list["QueueEntry"]] = relationship(back_populates="barber")


class Service(Base):
    __tablename__ = "services"
    id: Mapped[int] = mapped_column(primary_key=True)
    shop_id: Mapped[int] = mapped_column(ForeignKey("shops.id"), index=True)
    name: Mapped[str] = mapped_column(String(100))
    description: Mapped[str | None] = mapped_column(String(300), nullable=True)
    duration_minutes: Mapped[int] = mapped_column(Integer)
    sell_price_rupees: Mapped[int | None] = mapped_column(Integer, nullable=True)
    discount_type: Mapped[str] = mapped_column(String(20), default="none")
    discount_value: Mapped[int] = mapped_column(Integer, default=0)
    price_rupees: Mapped[int] = mapped_column(Integer)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    shop: Mapped[Shop] = relationship(back_populates="services")


class ServicePackage(Base):
    __tablename__ = "service_packages"
    id: Mapped[int] = mapped_column(primary_key=True)
    shop_id: Mapped[int] = mapped_column(ForeignKey("shops.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    day_before_label: Mapped[str | None] = mapped_column(String(80), nullable=True)
    items: Mapped[list[dict]] = mapped_column(JSON, default=list)
    total_duration_minutes: Mapped[int] = mapped_column(Integer)
    sell_price_rupees: Mapped[int] = mapped_column(Integer)
    discount_type: Mapped[str] = mapped_column(String(20), default="none")
    discount_value: Mapped[int] = mapped_column(Integer, default=0)
    offer_price_rupees: Mapped[int] = mapped_column(Integer)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    shop: Mapped[Shop] = relationship(back_populates="packages")


class QueueEntry(Base):
    __tablename__ = "queue_entries"
    __table_args__ = (UniqueConstraint("shop_id", "queue_day", "daily_token_number", name="uq_queue_daily_token"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    public_token: Mapped[str] = mapped_column(String(36), unique=True, index=True, default=lambda: str(uuid4()))
    shop_id: Mapped[int] = mapped_column(ForeignKey("shops.id"), index=True)
    customer_id: Mapped[int | None] = mapped_column(ForeignKey("customer_users.id"), nullable=True, index=True)
    appointment_id: Mapped[int | None] = mapped_column(ForeignKey("appointments.id"), nullable=True, unique=True, index=True)
    service_id: Mapped[int | None] = mapped_column(ForeignKey("services.id"), nullable=True)
    service_ids: Mapped[list[int] | None] = mapped_column(JSON, nullable=True)
    service_names: Mapped[str | None] = mapped_column(String(500), nullable=True)
    total_duration_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    total_price_rupees: Mapped[int | None] = mapped_column(Integer, nullable=True)
    promo_code: Mapped[str | None] = mapped_column(String(30), nullable=True)
    discount_rupees: Mapped[int] = mapped_column(Integer, default=0)
    barber_id: Mapped[int | None] = mapped_column(ForeignKey("barbers.id"), nullable=True)
    barber_profile_id: Mapped[int | None] = mapped_column(ForeignKey("barber_profiles.id"), nullable=True, index=True)
    customer_name: Mapped[str] = mapped_column(String(100))
    phone: Mapped[str | None] = mapped_column(String(20), nullable=True)
    email: Mapped[str | None] = mapped_column(String(255), nullable=True)
    status: Mapped[QueueStatus] = mapped_column(SqlEnum(QueueStatus, native_enum=False), default=QueueStatus.WAITING, index=True)
    source: Mapped[str] = mapped_column(String(20), default="online")
    priority_active: Mapped[bool] = mapped_column(Boolean, default=True)
    queue_day: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    daily_token_number: Mapped[int | None] = mapped_column(Integer, nullable=True)
    joined_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    two_ahead_notified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    next_notified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    shop: Mapped[Shop] = relationship(back_populates="queue_entries")
    service: Mapped[Service | None] = relationship()
    barber: Mapped[Barber | None] = relationship(back_populates="queue_entries")
    appointment: Mapped["Appointment"] = relationship()
    push_subscriptions: Mapped[list["PushSubscription"]] = relationship(back_populates="queue_entry", cascade="all, delete-orphan")

    @property
    def token_display(self) -> str:
        if self.appointment_id and getattr(self, "appointment", None):
            num = self.appointment.daily_booking_number or self.appointment.id
            return f"B{num:02d}"
        num = self.daily_token_number or self.id
        return f"A{num:02d}"


class PushSubscription(Base):
    __tablename__ = "push_subscriptions"
    id: Mapped[int] = mapped_column(primary_key=True)
    queue_entry_id: Mapped[int] = mapped_column(ForeignKey("queue_entries.id"), index=True)
    endpoint: Mapped[str] = mapped_column(String(1000), unique=True)
    p256dh: Mapped[str] = mapped_column(String(255))
    auth: Mapped[str] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    queue_entry: Mapped[QueueEntry] = relationship(back_populates="push_subscriptions")


class StaffPushSubscription(Base):
    __tablename__ = "staff_push_subscriptions"
    id: Mapped[int] = mapped_column(primary_key=True)
    staff_user_id: Mapped[int] = mapped_column(ForeignKey("staff_users.id", ondelete="CASCADE"), index=True)
    shop_id: Mapped[int] = mapped_column(ForeignKey("shops.id", ondelete="CASCADE"), index=True)
    endpoint: Mapped[str] = mapped_column(String(1000), unique=True)
    p256dh: Mapped[str] = mapped_column(String(255))
    auth: Mapped[str] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class Appointment(Base):
    __tablename__ = "appointments"
    __table_args__ = (UniqueConstraint("shop_id", "booking_day", "daily_booking_number", name="uq_appointment_daily_token"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    public_token: Mapped[str] = mapped_column(String(36), unique=True, index=True, default=lambda: str(uuid4()))
    shop_id: Mapped[int] = mapped_column(ForeignKey("shops.id"), index=True)
    customer_id: Mapped[int | None] = mapped_column(ForeignKey("customer_users.id"), nullable=True, index=True)
    service_id: Mapped[int | None] = mapped_column(ForeignKey("services.id"), nullable=True)
    service_ids: Mapped[list[int]] = mapped_column(JSON, default=list)
    package_ids: Mapped[list[int] | None] = mapped_column(JSON, nullable=True)
    service_names: Mapped[str] = mapped_column(String(500))
    total_duration_minutes: Mapped[int] = mapped_column(Integer)
    buffer_minutes: Mapped[int] = mapped_column(Integer, default=5)
    total_price_rupees: Mapped[int] = mapped_column(Integer)
    promo_code: Mapped[str | None] = mapped_column(String(30), nullable=True)
    discount_rupees: Mapped[int] = mapped_column(Integer, default=0)
    barber_id: Mapped[int | None] = mapped_column(ForeignKey("barbers.id"), nullable=True)
    barber_profile_id: Mapped[int | None] = mapped_column(ForeignKey("barber_profiles.id"), nullable=True, index=True)
    customer_name: Mapped[str] = mapped_column(String(100))
    phone: Mapped[str | None] = mapped_column(String(20), nullable=True)
    scheduled_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    booking_day: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    daily_booking_number: Mapped[int | None] = mapped_column(Integer, nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="booked", index=True)
    advance_fee_rupees: Mapped[int] = mapped_column(Integer, default=0)
    wallet_used_rupees: Mapped[int] = mapped_column(Integer, default=0)
    gateway_paid_rupees: Mapped[int] = mapped_column(Integer, default=0)
    payment_status: Mapped[str] = mapped_column(String(30), default="not_required")
    cancelled_by_role: Mapped[str | None] = mapped_column(String(20), nullable=True)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    shop: Mapped[Shop] = relationship(back_populates="appointments")
    service: Mapped[Service] = relationship()
    barber: Mapped[Barber | None] = relationship()


class Rating(Base):
    __tablename__ = "ratings"
    id: Mapped[int] = mapped_column(primary_key=True)
    shop_id: Mapped[int] = mapped_column(ForeignKey("shops.id"), index=True)
    queue_entry_id: Mapped[int | None] = mapped_column(ForeignKey("queue_entries.id"), nullable=True, unique=True)
    appointment_id: Mapped[int | None] = mapped_column(ForeignKey("appointments.id"), nullable=True, unique=True)
    barber_id: Mapped[int | None] = mapped_column(ForeignKey("barbers.id"), nullable=True, index=True)
    barber_profile_id: Mapped[int | None] = mapped_column(ForeignKey("barber_profiles.id"), nullable=True, index=True)
    stars: Mapped[int] = mapped_column(Integer)
    comment: Mapped[str | None] = mapped_column(String(500), nullable=True)
    barber_stars: Mapped[int | None] = mapped_column(Integer, nullable=True)
    barber_comment: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    shop: Mapped[Shop] = relationship(back_populates="ratings")


class AuditEvent(Base):
    __tablename__ = "audit_events"
    id: Mapped[int] = mapped_column(primary_key=True)
    shop_id: Mapped[int | None] = mapped_column(ForeignKey("shops.id"), nullable=True, index=True)
    actor_id: Mapped[int | None] = mapped_column(ForeignKey("staff_users.id"), nullable=True)
    action: Mapped[str] = mapped_column(String(100))
    details: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class Offer(Base):
    __tablename__ = "offers"
    __table_args__ = (UniqueConstraint("shop_id", "promo_code", name="uq_shop_offer_promo"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    shop_id: Mapped[int] = mapped_column(ForeignKey("shops.id"), index=True)
    title: Mapped[str] = mapped_column(String(120))
    occasion: Mapped[str] = mapped_column(String(40), default="custom")
    target_gender: Mapped[str] = mapped_column(String(20), default="unisex")
    image_url: Mapped[str | None] = mapped_column(String(300), nullable=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    discount_type: Mapped[str] = mapped_column(String(20), default="percent")
    discount_value: Mapped[int] = mapped_column(Integer)
    promo_code: Mapped[str] = mapped_column(String(30), index=True)
    service_ids: Mapped[list[int] | None] = mapped_column(JSON, nullable=True)
    valid_from: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    valid_until: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    max_redemptions: Mapped[int | None] = mapped_column(Integer, nullable=True)
    redemption_count: Mapped[int] = mapped_column(Integer, default=0)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class OfferTemplate(Base):
    __tablename__ = "offer_templates"
    id: Mapped[int] = mapped_column(primary_key=True)
    shop_id: Mapped[int] = mapped_column(ForeignKey("shops.id"), index=True)
    name: Mapped[str] = mapped_column(String(100))
    occasion: Mapped[str] = mapped_column(String(40), default="custom")
    target_gender: Mapped[str] = mapped_column(String(20), default="unisex")
    image_url: Mapped[str | None] = mapped_column(String(300), nullable=True)
    subject: Mapped[str] = mapped_column(String(160))
    body_template: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class OfferCampaign(Base):
    __tablename__ = "offer_campaigns"
    id: Mapped[int] = mapped_column(primary_key=True)
    shop_id: Mapped[int] = mapped_column(ForeignKey("shops.id"), index=True)
    offer_id: Mapped[int | None] = mapped_column(ForeignKey("offers.id"), nullable=True, index=True)
    template_id: Mapped[int | None] = mapped_column(ForeignKey("offer_templates.id"), nullable=True)
    subject: Mapped[str] = mapped_column(String(160))
    body_rendered: Mapped[str] = mapped_column(Text)
    audience_segment: Mapped[str] = mapped_column(String(30), default="all_past")
    channel: Mapped[str] = mapped_column(String(20), default="email")
    image_url: Mapped[str | None] = mapped_column(String(300), nullable=True)
    recipient_count: Mapped[int] = mapped_column(Integer, default=0)
    sent_count: Mapped[int] = mapped_column(Integer, default=0)
    failed_count: Mapped[int] = mapped_column(Integer, default=0)
    created_by_id: Mapped[int | None] = mapped_column(ForeignKey("staff_users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class TeamInvitation(Base):
    __tablename__ = "team_invitations"
    id: Mapped[int] = mapped_column(primary_key=True)
    shop_id: Mapped[int] = mapped_column(ForeignKey("shops.id"), index=True)
    invite_type: Mapped[str] = mapped_column(String(20), default="staff")
    name: Mapped[str] = mapped_column(String(100))
    email: Mapped[str] = mapped_column(String(255), index=True)
    phone: Mapped[str | None] = mapped_column(String(20), nullable=True)
    role: Mapped[str] = mapped_column(String(20), default="barber")
    barber_id: Mapped[int | None] = mapped_column(ForeignKey("barbers.id"), nullable=True)
    career_started_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    specialities: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    status: Mapped[str] = mapped_column(String(20), default="pending", index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class MediaAsset(Base):
    __tablename__ = "media_assets"
    id: Mapped[int] = mapped_column(primary_key=True)
    asset_key: Mapped[str] = mapped_column(String(120), unique=True, index=True)
    content_type: Mapped[str] = mapped_column(String(80))
    data: Mapped[bytes] = mapped_column(LargeBinary)
    etag: Mapped[str] = mapped_column(String(64))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
