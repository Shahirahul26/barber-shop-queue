import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { authenticated } from '../../core/auth/session.interceptor';
import { Service, ServicePackage, Shop, ShopRatingsResponse, StaffMember } from '../../core/api/shop.models';
import { SessionService } from '../../core/auth/session.service';

export type Discount = 'none' | 'percent' | 'flat';
export interface Price { sell_price_rupees: number; discount_type: Discount; discount_value: number }
export interface ServiceInput extends Price { name: string; description?: string | null; duration_minutes: number; is_active: boolean }
export interface PackageItem { service_id: number | null; name: string; duration_minutes: number; sell_price_rupees: number }
export interface PackageInput extends Price { name: string; day_before_label: string | null; items: PackageItem[]; total_duration_minutes: number; is_active: boolean }
export type TeamRole = 'barber' | 'manager' | 'receptionist' | 'staff';
export interface InviteInput { name: string; email: string; role: TeamRole; invite_type: 'barber' | 'staff'; career_started_on: string | null; specialities: string[] }
export interface Invitation extends InviteInput { id: number; status: string; expires_at: string; invite_url?: string | null }
export interface StaffIdentity extends StaffMember { email: string; phone: string | null; shop_id: number }
export interface AnalyticsCompletedItem {
  token: string; customer_name: string; phone: string | null; service_name: string; barber_name: string;
  source: string; promo_code: string | null; discount_rupees: number; price_rupees: number; completed_at: string;
}
export interface AnalyticsAppointmentItem {
  token: string; customer_name: string; phone: string | null; service_name: string; barber_name: string;
  status: string; promo_code: string | null; discount_rupees: number; price_rupees: number; scheduled_at: string;
}
export interface AnalyticsReport {
  total_queue_entries: number; completed_services: number; appointments: number; cancelled_appointments: number;
  estimated_revenue_rupees: number; today_revenue_rupees: number; month_revenue_rupees: number;
  daily_revenue: { date: string; total_revenue_rupees: number }[];
  barbers: { barber_id: number; barber_name: string; completed_services: number; appointments: number; estimated_revenue_rupees: number }[];
  completed_details?: AnalyticsCompletedItem[];
  appointment_details?: AnalyticsAppointmentItem[];
}
export interface ShopDetailsInput {
  name: string; address: string; phone: string | null; gst_number: string | null;
  aadhaar_number?: string | null; pan_number?: string | null; kyc_document_url?: string | null;
  gender_type: string; opens_at: string; closes_at: string; timezone: string;
  latitude: number | null; longitude: number | null;
}
export interface OfferInput {
  title: string; occasion: string; target_gender: string; image_url: string | null; description: string | null;
  discount_type: 'percent' | 'flat'; discount_value: number; promo_code: string; valid_until: string; max_redemptions: number | null;
}
export interface Offer extends OfferInput { id: number; is_active: boolean; redemption_count: number }
export interface BroadcastInput {
  offer_id: number | null; template_id: number | null; subject: string; body_template: string; audience_segment: string; channel: string;
}
export interface BroadcastTemplate { id: number | null; name: string; subject: string; body_template: string; is_preset: boolean }
export interface Campaign { id: number; subject: string; recipient_count: number; sent_count: number; failed_count: number }

@Injectable({ providedIn: 'root' })
export class ShopManagement {
  private readonly http = inject(HttpClient);
  private readonly sessions = inject(SessionService);

  private shopUrl(): string {
    const shopId = this.sessions.effectiveShopId();
    if (shopId === null) throw new Error('No shop is linked to this account.');
    return '/api/shops/' + shopId;
  }
  private staffUrl(): string { return this.shopUrl().replace('/api/shops/', '/api/staff/shops/'); }

  shop() { return firstValueFrom(this.http.get<Shop>(this.shopUrl(), authenticated('staff'))); }
  saveService(value: ServiceInput, id: number | null) {
    return firstValueFrom(id === null
      ? this.http.post<Service>(this.shopUrl() + '/services', value, authenticated('staff'))
      : this.http.patch<Service>('/api/services/' + id, value, authenticated('staff')));
  }
  deleteService(id: number) { return firstValueFrom(this.http.delete('/api/services/' + id, authenticated('staff'))); }
  packages() { return firstValueFrom(this.http.get<ServicePackage[]>(this.shopUrl() + '/packages', authenticated('staff'))); }
  savePackage(value: PackageInput, id: number | null) {
    return firstValueFrom(id === null
      ? this.http.post<ServicePackage>(this.shopUrl() + '/packages', value, authenticated('staff'))
      : this.http.patch<ServicePackage>('/api/packages/' + id, value, authenticated('staff')));
  }
  deletePackage(id: number) { return firstValueFrom(this.http.delete('/api/packages/' + id, authenticated('staff'))); }
  team() { return firstValueFrom(this.http.get<StaffMember[]>(this.shopUrl() + '/staff', authenticated('staff'))); }
  invitations() { return firstValueFrom(this.http.get<Invitation[]>(this.shopUrl() + '/team-invitations', authenticated('staff'))); }
  invite(value: InviteInput) { return firstValueFrom(this.http.post<Invitation>(this.shopUrl() + '/team-invitations', value, authenticated('staff'))); }
  cancelInvite(id: number) { return firstValueFrom(this.http.delete(this.shopUrl() + '/team-invitations/' + id, authenticated('staff'))); }
  setStaffStatus(id: number, is_active: boolean) { return firstValueFrom(this.http.patch<StaffMember>('/api/staff/' + id + '/status', { is_active }, authenticated('staff'))); }
  resetStaffPassword(id: number, temporary_password: string) { return firstValueFrom(this.http.patch('/api/staff/' + id + '/password', { temporary_password }, authenticated('staff'))); }
  report(start_date: string, end_date: string) { return firstValueFrom(this.http.get<AnalyticsReport>(this.shopUrl() + '/analytics', { ...authenticated('staff'), params: { start_date, end_date } })); }
  ratings() { return firstValueFrom(this.http.get<ShopRatingsResponse>(this.shopUrl() + '/ratings')); }
  updateShop(payload: ShopDetailsInput) { return firstValueFrom(this.http.patch<Shop>(this.shopUrl(), payload, authenticated('staff'))); }
  addClosedDate(closed_date: string, reason: string | null, closed_to?: string | null) {
    return firstValueFrom(this.http.post<Shop>(this.shopUrl() + '/closed-dates', {
      closed_date,
      closed_to: closed_to || null,
      reason,
    }, authenticated('staff')));
  }
  removeClosedDate(closedDateId: number) {
    return firstValueFrom(this.http.delete<Shop>(this.shopUrl() + '/closed-dates/' + closedDateId, authenticated('staff')));
  }
  uploadShopPhoto(photo: File) {
    const data = new FormData();
    data.append('photo', photo);
    return firstValueFrom(this.http.post<Shop>(this.shopUrl() + '/photo', data, authenticated('staff')));
  }
  shopQr(): string { return this.shopUrl() + '/qr'; }
  me() { return firstValueFrom(this.http.get<StaffIdentity>('/api/auth/staff-profile', authenticated('staff'))); }
  updateMe(name: string) { return firstValueFrom(this.http.patch<StaffIdentity>('/api/auth/staff-profile', { name }, authenticated('staff'))); }
  logoutAll() { return firstValueFrom(this.http.post('/api/auth/logout-all', {}, authenticated('staff'))); }
  offers() { return firstValueFrom(this.http.get<Offer[]>(this.staffUrl() + '/offers', authenticated('staff'))); }
  createOffer(payload: OfferInput) { return firstValueFrom(this.http.post<Offer>(this.staffUrl() + '/offers', payload, authenticated('staff'))); }
  uploadOfferImage(image: File) {
    const data = new FormData();
    data.append('image', image);
    return firstValueFrom(this.http.post<{ image_url: string }>(this.staffUrl() + '/offer-image', data, authenticated('staff')));
  }
  toggleOffer(id: number, is_active: boolean) { return firstValueFrom(this.http.patch<Offer>(this.staffUrl() + '/offers/' + id, { is_active }, authenticated('staff'))); }
  deleteOffer(id: number) { return firstValueFrom(this.http.delete(this.staffUrl() + '/offers/' + id, authenticated('staff'))); }
  templates() { return firstValueFrom(this.http.get<BroadcastTemplate[]>(this.staffUrl() + '/offer-templates', authenticated('staff'))); }
  createTemplate(name: string, subject: string, body_template: string) { return firstValueFrom(this.http.post<BroadcastTemplate>(this.staffUrl() + '/offer-templates', { name, subject, body_template }, authenticated('staff'))); }
  campaigns() { return firstValueFrom(this.http.get<Campaign[]>(this.staffUrl() + '/campaigns', authenticated('staff'))); }
  broadcast(payload: BroadcastInput) { return firstValueFrom(this.http.post<Campaign>(this.staffUrl() + '/campaigns/broadcast', payload, authenticated('staff'))); }
}
