import re
from datetime import date, datetime
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator
from .models import QueueStatus

EMAIL_REGEX = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")
PHONE_REGEX = re.compile(r"^(?:\+?91[\s-]?)?[6-9]\d{9}$|^\+[1-9]\d{9,14}$")


def _validate_optional_phone(v: str | None) -> str | None:
    if v is None:
        return None
    cleaned = v.strip()
    if not cleaned:
        return None
    if not PHONE_REGEX.match(cleaned):
        raise ValueError("Enter a valid 10-digit mobile number (starting with 6-9) or +country code")
    return cleaned


class LoginRequest(BaseModel):
    identifier: str | None = Field(default=None, min_length=3, max_length=255)
    email: str | None = Field(default=None, min_length=3, max_length=255)
    password: str = Field(min_length=8, max_length=128)
    device_id: str | None = Field(default=None, min_length=16, max_length=64)
    device_name: str | None = Field(default=None, max_length=160)


class GoogleLoginRequest(BaseModel):
    credential: str = Field(min_length=20)
    device_id: str | None = Field(default=None, min_length=16, max_length=64)
    device_name: str | None = Field(default=None, max_length=160)


class CustomerOtpRequest(BaseModel):
    identifier: str = Field(min_length=5, max_length=255)
    device_id: str | None = Field(default=None, min_length=16, max_length=64)
    mode: str | None = Field(default=None, pattern="^(signin|signup)$")

    @field_validator("identifier")
    @classmethod
    def check_identifier_format(cls, v: str) -> str:
        val = v.strip()
        if "@" in val:
            if not EMAIL_REGEX.match(val):
                raise ValueError("Enter a valid email address")
        elif not PHONE_REGEX.match(val):
            raise ValueError("Enter a valid email address or 10-digit mobile number")
        return val


def age_from_dob(dob: date) -> int:
    today = date.today()
    years = today.year - dob.year - ((today.month, today.day) < (dob.month, dob.day))
    if years < 5 or years > 110:
        raise ValueError("Date of birth must correspond to an age between 5 and 110 years")
    return years


class CustomerOtpVerify(BaseModel):
    identifier: str = Field(min_length=5, max_length=255)
    otp: str = Field(min_length=6, max_length=6, pattern="^[0-9]{6}$")
    name: str | None = Field(default=None, min_length=2, max_length=100)
    age: int | None = Field(default=None, ge=5, le=110)
    date_of_birth: date | None = None
    gender: str | None = Field(default=None, pattern="^(male|female|non_binary|prefer_not_to_say)$")
    phone: str | None = Field(default=None, max_length=20)
    mpin: str | None = Field(default=None, pattern="^[0-9]{6}$")
    terms_accepted: bool = False
    reset_mpin: bool = False
    referral_code: str | None = Field(default=None, max_length=24)
    device_id: str | None = None
    device_name: str | None = None

    @field_validator("phone")
    @classmethod
    def check_customer_phone(cls, v: str | None) -> str | None:
        return _validate_optional_phone(v)

    @field_validator("date_of_birth")
    @classmethod
    def check_dob(cls, v: date | None) -> date | None:
        if v is not None:
            age_from_dob(v)
        return v


class FirebasePhoneVerify(BaseModel):
    phone: str = Field(min_length=10, max_length=20)
    id_token: str | None = None
    name: str | None = Field(default=None, min_length=2, max_length=100)
    age: int | None = Field(default=None, ge=5, le=110)
    date_of_birth: date | None = None
    gender: str | None = Field(default=None, pattern="^(male|female|non_binary|prefer_not_to_say)$")
    terms_accepted: bool = False
    reset_mpin: bool = False
    referral_code: str | None = Field(default=None, max_length=24)

    @field_validator("date_of_birth")
    @classmethod
    def check_dob(cls, v: date | None) -> date | None:
        if v is not None:
            age_from_dob(v)
        return v


class CustomerProfileUpdate(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    age: int | None = Field(default=None, ge=5, le=110)
    date_of_birth: date | None = None
    gender: str = Field(pattern="^(male|female|non_binary|prefer_not_to_say)$")

    @field_validator("date_of_birth")
    @classmethod
    def check_dob(cls, v: date | None) -> date | None:
        if v is not None:
            age_from_dob(v)
        return v


class MpinLoginRequest(BaseModel):
    identifier: str = Field(min_length=3, max_length=255)
    mpin: str = Field(pattern="^[0-9]{6}$")
    device_id: str = Field(min_length=16, max_length=64)
    device_name: str | None = Field(default=None, max_length=160)


class CustomerMpinComplete(BaseModel):
    verification_token: str = Field(min_length=20)
    mpin: str = Field(pattern="^[0-9]{6}$")
    confirm_mpin: str | None = Field(default=None, pattern="^[0-9]{6}$")
    device_id: str = Field(min_length=16, max_length=64)
    device_name: str | None = Field(default=None, max_length=160)


class MpinSetRequest(BaseModel):
    mpin: str = Field(pattern="^[0-9]{6}$")
    confirm_mpin: str = Field(pattern="^[0-9]{6}$")
    current_mpin: str | None = Field(default=None, pattern="^[0-9]{6}$")
    password: str | None = Field(default=None, min_length=8, max_length=128)
    device_id: str | None = Field(default=None, min_length=16, max_length=64)
    device_name: str | None = Field(default=None, max_length=160)


class DeviceCheckRequest(BaseModel):
    identifier: str = Field(min_length=3, max_length=255)
    device_id: str = Field(min_length=16, max_length=64)


class ForgotPasswordRequest(BaseModel):
    identifier: str = Field(min_length=3, max_length=255)


class PasswordResetConfirm(BaseModel):
    token: str = Field(min_length=20, max_length=255)
    new_password: str = Field(min_length=8, max_length=128)


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    shop_id: int | None = None
    staff_name: str
    is_platform_admin: bool = False
    must_change_password: bool = False
    role: str
    barber_id: int | None = None
    requires_mpin_setup: bool = False
    approval_status: str = "approved"
    requires_approval: bool = False


class ServiceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    description: str | None = None
    duration_minutes: int
    sell_price_rupees: int | None = None
    discount_type: str = "none"
    discount_value: int = 0
    price_rupees: int
    is_active: bool


class ServiceCreate(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    description: str | None = Field(default=None, max_length=300)
    duration_minutes: int = Field(ge=5, le=480)
    price_rupees: int | None = Field(default=None, ge=0, le=100000)
    sell_price_rupees: int | None = Field(default=None, ge=0, le=100000)
    discount_type: str = Field(default="none", pattern="^(none|percent|flat)$")
    discount_value: int = Field(default=0, ge=0, le=100000)


class ServiceUpdate(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    description: str | None = Field(default=None, max_length=300)
    duration_minutes: int = Field(ge=5, le=480)
    price_rupees: int | None = Field(default=None, ge=0, le=100000)
    sell_price_rupees: int | None = Field(default=None, ge=0, le=100000)
    discount_type: str = Field(default="none", pattern="^(none|percent|flat)$")
    discount_value: int = Field(default=0, ge=0, le=100000)
    is_active: bool


class PackageItemIn(BaseModel):
    service_id: int | None = None
    name: str = Field(min_length=2, max_length=100)
    duration_minutes: int = Field(ge=5, le=480)
    sell_price_rupees: int = Field(ge=0, le=100000)


class ServicePackageCreate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    day_before_label: str | None = Field(default=None, max_length=80)
    items: list[PackageItemIn] = Field(min_length=1, max_length=20)
    total_duration_minutes: int | None = Field(default=None, ge=5, le=960)
    sell_price_rupees: int | None = Field(default=None, ge=0, le=200000)
    discount_type: str = Field(default="none", pattern="^(none|percent|flat)$")
    discount_value: int = Field(default=0, ge=0, le=200000)


class ServicePackageUpdate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    day_before_label: str | None = Field(default=None, max_length=80)
    items: list[PackageItemIn] = Field(min_length=1, max_length=20)
    total_duration_minutes: int | None = Field(default=None, ge=5, le=960)
    sell_price_rupees: int | None = Field(default=None, ge=0, le=200000)
    discount_type: str = Field(default="none", pattern="^(none|percent|flat)$")
    discount_value: int = Field(default=0, ge=0, le=200000)
    is_active: bool = True


class ServicePackageOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    shop_id: int
    name: str
    day_before_label: str | None = None
    items: list[dict] = []
    total_duration_minutes: int
    sell_price_rupees: int
    discount_type: str = "none"
    discount_value: int = 0
    offer_price_rupees: int
    is_active: bool


class BarberOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    is_active: bool
    barber_number: str | None = None
    barber_profile_id: int | None = None
    photo_url: str | None = None
    experience_years: int = 0
    specialities: list[str] = []
    career_rating: float = 0
    career_rating_count: int = 0
    shop_rating: float = 0
    shop_rating_count: int = 0


class BarberCreate(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    email: EmailStr | None = None
    phone: str | None = Field(default=None, max_length=20)
    career_started_on: date | None = None
    biography: str | None = Field(default=None, max_length=2000)
    specialities: list[str] = Field(default_factory=list, max_length=30)
    service_ids: list[int] = Field(default_factory=list, max_length=50)

    @field_validator("email")
    @classmethod
    def check_barber_email(cls, v: EmailStr | None) -> EmailStr | None:
        if v is not None and not EMAIL_REGEX.match(str(v).strip()):
            raise ValueError("Enter a valid email address")
        return v


class BarberUpdate(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    is_active: bool


class BarberProfileUpdate(BaseModel):
    full_name: str = Field(min_length=2, max_length=100)
    phone: str | None = Field(default=None, max_length=20)
    email: EmailStr | None = None
    gender: str | None = Field(default=None, max_length=30)
    career_started_on: date | None = None
    biography: str | None = Field(default=None, max_length=2000)
    specialities: list[str] = Field(default_factory=list, max_length=30)
    certifications: list[str] = Field(default_factory=list, max_length=30)


class BarberServicesUpdate(BaseModel):
    service_ids: list[int] = Field(min_length=1, max_length=50)


class WeeklyAvailabilityIn(BaseModel):
    weekday: int = Field(ge=0, le=6)
    starts_at: str = Field(pattern="^([01][0-9]|2[0-3]):[0-5][0-9]$")
    ends_at: str = Field(pattern="^([01][0-9]|2[0-3]):[0-5][0-9]$")
    is_active: bool = True


class WeeklyAvailabilityUpdate(BaseModel):
    periods: list[WeeklyAvailabilityIn] = Field(max_length=42)


class AvailabilityExceptionCreate(BaseModel):
    exception_type: str = Field(pattern="^(leave|unavailable|emergency|holiday|extra_hours)$")
    starts_at: datetime
    ends_at: datetime
    reason: str | None = Field(default=None, max_length=300)
    approval_status: str = Field(default="approved", pattern="^(pending|approved|rejected)$")


class BarberInvitationCreate(BaseModel):
    barber_number: str = Field(min_length=8, max_length=20)
    message: str | None = Field(default=None, max_length=300)


class MembershipRequestAction(BaseModel):
    action: str = Field(pattern="^(approve|reject)$")


class QueueJoin(BaseModel):
    customer_name: str = Field(min_length=2, max_length=100)
    phone: str | None = Field(default=None, min_length=10, max_length=20, pattern="^[0-9+ -]+$")
    email: EmailStr | None = None
    service_id: int | None = None
    service_ids: list[int] | None = None
    package_ids: list[int] | None = None
    barber_id: int | None = None
    source: str = Field(default="online", pattern="^(online|walk_in)$")
    promo_code: str | None = Field(default=None, max_length=30)


class QueueEntryOut(BaseModel):
    id: int
    public_token: str
    token: str
    shop_id: int
    shop_name: str | None = None
    service_id: int | None
    service_ids: list[int]
    customer_name: str
    email: EmailStr | None
    service_name: str
    barber_id: int | None
    barber_name: str | None
    status: QueueStatus
    position: int | None
    people_ahead: int | None
    ahead_label: str
    estimated_wait_minutes: int
    availability_message: str | None
    calculated_at: str | None = None
    source: str
    promo_code: str | None = None
    discount_rupees: int = 0
    total_price_rupees: int | None = None
    joined_at: datetime


class ShopClosedDateCreate(BaseModel):
    closed_date: date
    closed_to: date | None = None
    reason: str | None = Field(default=None, max_length=200)


class ShopClosedDateOut(BaseModel):
    id: int
    closed_date: date
    reason: str | None = None
    model_config = ConfigDict(from_attributes=True)


class ShopOut(BaseModel):
    id: int
    name: str
    address: str
    phone: str | None
    gst_number: str | None
    aadhaar_number: str | None = None
    pan_number: str | None = None
    kyc_document_url: str | None = None
    slug: str
    latitude: float | None
    longitude: float | None
    approval_status: str
    average_rating: float
    rating_count: int
    timezone: str
    opens_at: str
    closes_at: str
    queue_paused: bool
    appointments_enabled: bool = True
    is_closed_today: bool = False
    today_closed_reason: str | None = None
    closed_dates: list[ShopClosedDateOut] = []
    photo_url: str | None
    gender_type: str = "unisex"
    waiting_count: int
    estimated_wait_minutes: int
    services: list[ServiceOut]
    packages: list[ServicePackageOut] = []
    barbers: list[BarberOut]


class ShopAppointmentsFeatureUpdate(BaseModel):
    appointments_enabled: bool


class ShopUpdate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    address: str = Field(min_length=5, max_length=240)
    phone: str | None = Field(default=None, max_length=20)
    gst_number: str | None = Field(default=None, min_length=15, max_length=15, pattern="^[0-9A-Z]{15}$")
    aadhaar_number: str | None = Field(default=None, min_length=12, max_length=12, pattern="^[0-9]{12}$")
    pan_number: str | None = Field(default=None, min_length=10, max_length=10, pattern="^[A-Z]{5}[0-9]{4}[A-Z]$")
    kyc_document_url: str | None = Field(default=None, max_length=300)
    timezone: str = Field(default="Asia/Kolkata", max_length=64)
    opens_at: str = Field(pattern="^([01][0-9]|2[0-3]):[0-5][0-9]$")
    closes_at: str = Field(pattern="^([01][0-9]|2[0-3]):[0-5][0-9]$")
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    gender_type: str | None = Field(default="unisex", pattern="^(unisex|men|women)$")


class BannerUpdate(BaseModel):
    software_name: str = Field(min_length=2, max_length=40)
    eyebrow: str = Field(min_length=2, max_length=40)
    title: str = Field(min_length=2, max_length=100)
    message: str = Field(min_length=2, max_length=240)


class StaffCreate(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    email: EmailStr
    phone: str | None = Field(default=None, min_length=10, max_length=20, pattern="^[0-9+ -]+$")
    password: str = Field(min_length=8, max_length=128)
    role: str = Field(default="barber", pattern="^(owner|manager|barber|receptionist|staff)$")
    barber_id: int | None = None

    @field_validator("email")
    @classmethod
    def check_staff_email(cls, v: EmailStr) -> EmailStr:
        if not EMAIL_REGEX.match(str(v).strip()):
            raise ValueError("Enter a valid email address")
        return v


class StaffOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    email: EmailStr
    phone: str | None
    role: str
    is_active: bool
    must_change_password: bool
    barber_id: int | None


class PasswordChange(BaseModel):
    current_password: str = Field(min_length=8, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


class StaffSelfUpdate(BaseModel):
    name: str = Field(min_length=2, max_length=100)


class StaffPasswordReset(BaseModel):
    temporary_password: str = Field(min_length=8, max_length=128)


class StaffStatusUpdate(BaseModel):
    is_active: bool


class StaffProfileUpdate(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    role: str = Field(pattern="^(owner|manager|barber|receptionist)$")
    barber_id: int | None = None


class StaffAction(BaseModel):
    action: str = Field(pattern="^(start|complete|skip|cancel|restore)$")
    barber_id: int | None = None
    service_id: int | None = None
    service_ids: list[int] | None = Field(default=None, max_length=20)


class CustomerAction(BaseModel):
    public_token: str


class ShopStateUpdate(BaseModel):
    queue_paused: bool | None = None
    appointments_enabled: bool | None = None


class PushKeys(BaseModel):
    p256dh: str
    auth: str


class PushSubscriptionIn(BaseModel):
    public_token: str
    endpoint: str = Field(max_length=1000)
    keys: PushKeys


class AdminShopCreate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    address: str = Field(min_length=5, max_length=240)
    phone: str | None = Field(default=None, max_length=20)
    gst_number: str | None = Field(default=None, min_length=15, max_length=15, pattern="^[0-9A-Z]{15}$")
    aadhaar_number: str | None = Field(default=None, min_length=12, max_length=12, pattern="^[0-9]{12}$")
    pan_number: str | None = Field(default=None, min_length=10, max_length=10, pattern="^[A-Z]{5}[0-9]{4}[A-Z]$")
    kyc_document_url: str | None = Field(default=None, max_length=300)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    gender_type: str | None = Field(default="unisex", pattern="^(unisex|men|women)$")
    owner_name: str = Field(min_length=2, max_length=100)
    owner_email: EmailStr
    owner_password: str = Field(min_length=8, max_length=128)
    terms_accepted: bool = False

    @field_validator("phone")
    @classmethod
    def check_shop_phone(cls, v: str | None) -> str | None:
        return _validate_optional_phone(v)

    @field_validator("gst_number", "aadhaar_number", "pan_number", "kyc_document_url", mode="before")
    @classmethod
    def blank_optional_to_none(cls, v: str | None) -> str | None:
        if isinstance(v, str):
            stripped = v.strip()
            return stripped or None
        return v

    @field_validator("owner_email")
    @classmethod
    def check_owner_email(cls, v: EmailStr) -> EmailStr:
        if not EMAIL_REGEX.match(str(v).strip()):
            raise ValueError("Enter a valid owner email address")
        return v


class ApprovalUpdate(BaseModel):
    approval_status: str = Field(pattern="^(pending|approved|suspended)$")


class AppointmentCreate(BaseModel):
    customer_name: str = Field(min_length=2, max_length=100)
    phone: str | None = Field(default=None, max_length=20)
    email: EmailStr | None = None
    age: int | None = Field(default=None, ge=1, le=120)
    book_for_other: bool = False
    service_id: int | None = None
    service_ids: list[int] | None = Field(default=None, max_length=20)
    package_id: int | None = None
    package_ids: list[int] | None = Field(default=None, max_length=20)
    barber_id: int | None = None
    scheduled_at: datetime
    promo_code: str | None = Field(default=None, max_length=30)


class AppointmentOut(BaseModel):
    id: int
    public_token: str
    token: str
    shop_id: int
    shop_name: str | None = None
    service_id: int | None = None
    service_ids: list[int] = []
    package_ids: list[int] = []
    barber_id: int | None
    customer_name: str
    phone: str | None
    service_name: str
    total_duration_minutes: int
    buffer_minutes: int = 5
    total_price_rupees: int
    promo_code: str | None = None
    discount_rupees: int = 0
    barber_name: str | None
    scheduled_at: datetime
    status: str
    advance_fee_rupees: int = 0
    wallet_used_rupees: int = 0
    gateway_paid_rupees: int = 0
    payment_status: str = "not_required"
    cancelled_by_role: str | None = None
    cancelled_at: datetime | None = None


class ReferralApplyIn(BaseModel):
    referral_code: str = Field(min_length=4, max_length=24)


class WalletTransactionOut(BaseModel):
    id: int
    tx_type: str
    amount_rupees: int
    balance_after: int
    appointment_id: int | None = None
    referred_customer_id: int | None = None
    note: str | None = None
    created_at: datetime


class CustomerWalletOut(BaseModel):
    wallet_balance_rupees: int
    referral_code: str
    referrer_reward_rupees: int
    referee_welcome_rupees: int
    free_booking_until: datetime | None = None
    referred_by_applied: bool = False
    total_referrals: int = 0
    rewarded_referrals: int = 0
    transactions: list[WalletTransactionOut] = []


class ShopCancelQuotaOut(BaseModel):
    used_today: int
    max_per_day: int
    remaining_today: int


class PlatformAlertOut(BaseModel):
    id: int
    shop_id: int | None = None
    shop_name: str | None = None
    alert_type: str
    severity: str
    title: str
    message: str
    is_resolved: bool
    created_at: datetime
    resolved_at: datetime | None = None


class StaffPushSubscribeIn(BaseModel):
    endpoint: str = Field(min_length=10, max_length=1000)
    p256dh: str = Field(min_length=10, max_length=255)
    auth: str = Field(min_length=6, max_length=255)


class CustomerSocialGoogleIn(BaseModel):
    credential: str = Field(min_length=20)
    mode: str = Field(default="signup", pattern="^(signin|signup)$")
    referral_code: str | None = Field(default=None, max_length=24)


class CustomerSocialCompleteIn(BaseModel):
    social_token: str = Field(min_length=20)
    name: str = Field(min_length=2, max_length=100)
    age: int = Field(ge=5, le=110)
    gender: str | None = Field(default=None, pattern="^(male|female|non_binary|prefer_not_to_say)$")
    phone: str | None = Field(default=None, max_length=20)
    referral_code: str | None = Field(default=None, max_length=24)

    @field_validator("phone")
    @classmethod
    def check_social_phone(cls, v: str | None) -> str | None:
        return _validate_optional_phone(v)


class AppointmentAction(BaseModel):
    status: str = Field(pattern="^(booked|confirmed|serving|completed|cancelled|no_show)$")


class VisitServicesUpdate(BaseModel):
    service_ids: list[int] = Field(default_factory=list)
    package_ids: list[int] = Field(default_factory=list)


class RatingCreate(BaseModel):
    queue_public_token: str | None = None
    appointment_public_token: str | None = None
    stars: int = Field(ge=1, le=5)
    comment: str | None = Field(default=None, max_length=500)
    barber_stars: int | None = Field(default=None, ge=1, le=5)
    barber_comment: str | None = Field(default=None, max_length=500)


class OfferCreate(BaseModel):
    title: str = Field(min_length=2, max_length=120)
    occasion: str = Field(default="custom", pattern="^(diwali|holi|eid|wedding|weekend|custom)$")
    target_gender: str = Field(default="unisex", pattern="^(unisex|men|women)$")
    image_url: str | None = Field(default=None, max_length=300)
    description: str | None = Field(default=None, max_length=500)
    discount_type: str = Field(default="percent", pattern="^(percent|flat)$")
    discount_value: int = Field(ge=1, le=100000)
    promo_code: str = Field(min_length=3, max_length=30, pattern="^[A-Za-z0-9_-]+$")
    service_ids: list[int] | None = None
    valid_from: datetime | None = None
    valid_until: datetime
    max_redemptions: int | None = Field(default=None, ge=1)


class OfferUpdate(BaseModel):
    is_active: bool | None = None
    title: str | None = Field(default=None, min_length=2, max_length=120)
    valid_until: datetime | None = None
    max_redemptions: int | None = Field(default=None, ge=1)


class OfferOut(BaseModel):
    id: int
    shop_id: int
    title: str
    occasion: str
    target_gender: str = "unisex"
    image_url: str | None = None
    description: str | None
    discount_type: str
    discount_value: int
    promo_code: str
    service_ids: list[int] | None
    valid_from: datetime
    valid_until: datetime
    max_redemptions: int | None
    redemption_count: int
    is_active: bool
    created_at: datetime


class PromoValidateOut(BaseModel):
    valid: bool
    promo_code: str
    offer_id: int
    title: str
    discount_type: str
    discount_value: int
    original_price_rupees: int
    discount_rupees: int
    final_price_rupees: int


class OfferTemplateCreate(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    occasion: str = Field(default="custom", pattern="^(diwali|holi|eid|wedding|weekend|custom)$")
    target_gender: str = Field(default="unisex", pattern="^(unisex|men|women)$")
    image_url: str | None = Field(default=None, max_length=300)
    subject: str = Field(min_length=2, max_length=160)
    body_template: str = Field(min_length=5, max_length=2000)


class OfferTemplateOut(BaseModel):
    id: int | None
    shop_id: int | None
    name: str
    occasion: str
    target_gender: str = "unisex"
    image_url: str | None = None
    subject: str
    body_template: str
    is_preset: bool = False


class CampaignBroadcastCreate(BaseModel):
    offer_id: int | None = None
    template_id: int | None = None
    subject: str = Field(min_length=2, max_length=160)
    body_template: str = Field(min_length=5, max_length=2000)
    audience_segment: str = Field(default="all_past", pattern="^(all_past|recent_90d|inactive_30d)$")
    channel: str = Field(default="email", pattern="^(email|push|both)$")
    image_url: str | None = Field(default=None, max_length=300)


class CampaignOut(BaseModel):
    id: int
    shop_id: int
    offer_id: int | None
    template_id: int | None
    subject: str
    body_rendered: str
    audience_segment: str
    channel: str
    image_url: str | None = None
    recipient_count: int
    sent_count: int
    failed_count: int
    created_at: datetime


class TeamInvitationCreate(BaseModel):
    invite_type: str = Field(pattern="^(barber|staff)$")
    name: str = Field(min_length=2, max_length=100)
    email: EmailStr
    phone: str | None = Field(default=None, max_length=20)
    role: str = Field(default="barber", pattern="^(manager|barber|receptionist|staff)$")
    barber_id: int | None = None
    career_started_on: date | None = None
    specialities: list[str] = Field(default_factory=list, max_length=30)

    @field_validator("email")
    @classmethod
    def check_invite_email(cls, v: EmailStr) -> EmailStr:
        if not EMAIL_REGEX.match(str(v).strip()):
            raise ValueError("Enter a valid email address")
        return v

    @field_validator("phone")
    @classmethod
    def check_invite_phone(cls, v: str | None) -> str | None:
        return _validate_optional_phone(v)


class TeamInvitationOut(BaseModel):
    id: int
    shop_id: int
    invite_type: str
    name: str
    email: EmailStr
    phone: str | None
    role: str
    barber_id: int | None
    status: str
    expires_at: datetime
    created_at: datetime
    invite_url: str | None = None


class TeamInvitationRespond(BaseModel):
    action: str = Field(pattern="^(approve|reject)$")
    password: str | None = Field(default=None, min_length=8, max_length=128)
