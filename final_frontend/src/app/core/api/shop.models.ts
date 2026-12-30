export interface Service {
  id: number;
  name: string;
  description?: string | null;
  price_rupees: number;
  sell_price_rupees?: number | null;
  discount_type?: 'none' | 'percent' | 'flat';
  discount_value?: number;
  duration_minutes: number;
  is_active: boolean;
}

export interface ServicePackage {
  id: number;
  name: string;
  offer_price_rupees: number;
  day_before_label?: string | null;
  sell_price_rupees?: number;
  discount_type?: 'none' | 'percent' | 'flat';
  discount_value?: number;
  items?: { service_id: number | null; name: string; duration_minutes: number; sell_price_rupees: number }[];
  total_duration_minutes: number;
  is_active: boolean;
}

export interface Barber {
  id: number;
  name: string;
  is_active: boolean;
}

export interface ShopClosedDate {
  id: number;
  closed_date: string;
  reason: string | null;
}

export interface Shop {
  id: number;
  name: string;
  address: string;
  phone: string | null;
  timezone: string;
  gender_type: string;
  waiting_count: number;
  average_rating: number;
  rating_count: number;
  estimated_wait_minutes: number;
  opens_at: string;
  closes_at: string;
  photo_url: string | null;
  kyc_document_url?: string | null;
  gst_number?: string | null;
  aadhaar_number?: string | null;
  pan_number?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  queue_paused: boolean;
  appointments_enabled: boolean;
  is_closed_today?: boolean;
  today_closed_reason?: string | null;
  closed_dates?: ShopClosedDate[];
  approval_status: 'pending' | 'approved' | 'suspended';
  services: Service[];
  packages: ServicePackage[];
  barbers: Barber[];
}

export type QueueAction = 'start' | 'complete' | 'skip' | 'cancel' | 'restore';
export type QueueStatus = 'waiting' | 'serving' | 'completed' | 'cancelled' | 'skipped';
export type AppointmentStatus = 'booked' | 'confirmed' | 'serving' | 'completed' | 'cancelled' | 'no_show';
export interface Visit {
  id: number;
  token: string;
  public_token: string;
  shop_id: number;
  shop_name?: string | null;
  customer_name: string;
  service_name: string;
  service_ids?: number[];
  package_ids?: number[];
  barber_name: string | null;
  barber_id: number | null;
  promo_code?: string | null;
  discount_rupees?: number;
  total_price_rupees?: number | null;
}
export interface QueueEntry extends Visit {
  status: QueueStatus;
  people_ahead?: number | null;
  estimated_wait_minutes: number;
  ahead_label: string;
}
export interface Appointment extends Visit {
  scheduled_at: string;
  total_duration_minutes?: number;
  status: AppointmentStatus | 'queued';
}
export interface Slot { value: string; label: string; available_barbers: number }
export interface VisitSelection { service_ids: number[]; package_ids: number[]; barber_id: number | null }
export interface BookingGuest { book_for_other: boolean; age: number | null; }
export interface VisitRequest extends VisitSelection { customer_name: string; phone: string | null; email?: string | null }
export interface StaffMember { id: number; name: string; role: string; is_active: boolean }
export interface CreateService { name: string; duration_minutes: number; price_rupees: number }
export interface PublicOffer {
  id: number;
  title: string;
  occasion: string;
  target_gender: string;
  image_url: string | null;
  description: string | null;
  discount_type: 'percent' | 'flat';
  discount_value: number;
  promo_code: string;
  valid_until: string;
  is_active: boolean;
}
export interface VisitHistoryItem {
  token: string;
  public_token: string;
  rating_type: 'queue' | 'appointment';
  rated: boolean;
  shop_id: number;
  shop: string;
  service: string;
  barber: string;
  barber_id: number | null;
  date: string;
  price_rupees: number;
}
export interface RatingInput {
  queue_public_token?: string | null;
  appointment_public_token?: string | null;
  stars: number;
  comment?: string | null;
  barber_stars?: number | null;
  barber_comment?: string | null;
}
export interface ShopReview {
  id: number;
  stars: number;
  comment: string | null;
  barber_name: string | null;
  barber_stars: number | null;
  barber_comment: string | null;
  created_at: string;
}
export interface ShopRatingsResponse {
  average_rating: number;
  rating_count: number;
  reviews: ShopReview[];
}
export interface WalletTransaction {
  id: number;
  tx_type: string;
  amount_rupees: number;
  balance_after: number;
  appointment_id: number | null;
  referred_customer_id: number | null;
  note: string | null;
  created_at: string;
}
export interface CustomerWallet {
  wallet_balance_rupees: number;
  referral_code: string;
  referrer_reward_rupees: number;
  referee_welcome_rupees: number;
  free_booking_until: string | null;
  referred_by_applied: boolean;
  total_referrals: number;
  rewarded_referrals: number;
  transactions: WalletTransaction[];
}
export interface ShopCancelQuota {
  used_today: number;
  max_per_day: number;
  remaining_today: number;
}
export interface PlatformAlert {
  id: number;
  shop_id: number | null;
  shop_name: string | null;
  alert_type: string;
  severity: string;
  title: string;
  message: string;
  is_resolved: boolean;
  created_at: string;
  resolved_at: string | null;
}
