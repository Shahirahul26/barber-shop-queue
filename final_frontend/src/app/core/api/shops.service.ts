import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { authenticated } from '../auth/session.interceptor';
import { Appointment, AppointmentStatus, BookingGuest, CreateService, CustomerWallet, PublicOffer, QueueAction, QueueEntry, RatingInput, Service, Shop, ShopCancelQuota, ShopRatingsResponse, Slot, StaffMember, VisitHistoryItem, VisitRequest, VisitSelection } from './shop.models';

export interface ShopSocketEvent {
  type: 'queue.changed' | 'new_queue_entry' | 'new_appointment';
  shop_id?: number;
  token?: string;
  customer_name?: string;
  service_name?: string;
  barber_id?: number | null;
  barber_name?: string | null;
  scheduled_label?: string;
}

@Injectable({ providedIn: 'root' })
export class ShopsService {
  private readonly http = inject(HttpClient);
  list() { return firstValueFrom(this.http.get<Shop[]>('/api/shops')); }
  nearby(latitude: number, longitude: number) {
    const params = new HttpParams().set('latitude', latitude).set('longitude', longitude).set('radius_km', 25);
    return firstValueFrom(this.http.get<Shop[]>('/api/marketplace/nearby', { params }));
  }
  shop(id: number) { return firstValueFrom(this.http.get<Shop>('/api/shops/' + id)); }
  shopOffers(id: number) { return firstValueFrom(this.http.get<PublicOffer[]>(`/api/shops/${id}/offers`)); }
  shopRatings(id: number) { return firstValueFrom(this.http.get<ShopRatingsResponse>(`/api/shops/${id}/ratings`)); }
  customerHistory() { return firstValueFrom(this.http.get<VisitHistoryItem[]>('/api/customer-auth/history', authenticated('customer'))); }
  customerWallet() { return firstValueFrom(this.http.get<CustomerWallet>('/api/customer-auth/wallet', authenticated('customer'))); }
  applyReferral(referral_code: string) {
    return firstValueFrom(this.http.post<CustomerWallet>('/api/customer-auth/apply-referral', { referral_code }, authenticated('customer')));
  }
  shopCancelQuota(id: number) { return firstValueFrom(this.http.get<ShopCancelQuota>(`/api/shops/${id}/cancel-quota`, authenticated('staff'))); }
  submitRating(payload: RatingInput) { return firstValueFrom(this.http.post<{ rated: boolean }>('/api/ratings', payload)); }

  async slots(id: number, date: string, selection: VisitSelection): Promise<Slot[]> {
    let params = new HttpParams().set('appointment_date', date);
    if (selection.service_ids.length || selection.package_ids.length) {
      params = params.appendAll({
        service_ids: selection.service_ids,
        package_ids: selection.package_ids,
      });
    }
    if (selection.barber_id) params = params.set('barber_id', selection.barber_id);
    return (await firstValueFrom(this.http.get<{ slots: Slot[] }>(`/api/shops/${id}/appointment-slots`, { params }))).slots;
  }

  join(id: number, payload: VisitRequest) {
    return firstValueFrom(this.http.post<QueueEntry>(`/api/shops/${id}/queue`, { ...payload, source: 'online' }, authenticated('customer')));
  }
  walkIn(id: number, payload: VisitRequest) {
    return firstValueFrom(this.http.post<QueueEntry>(`/api/shops/${id}/queue`, { ...payload, source: 'walk_in' }, authenticated('staff')));
  }
  book(id: number, payload: VisitRequest, scheduled_at: string, guest?: BookingGuest) {
    return firstValueFrom(this.http.post<Appointment>(`/api/shops/${id}/appointments`, { ...payload, ...guest, scheduled_at }, authenticated('customer')));
  }
  customerQueues(shopId?: number) {
    const params = shopId ? new HttpParams().set('shop_id', shopId) : undefined;
    return firstValueFrom(this.http.get<QueueEntry[]>('/api/customer-auth/active-queues', { ...authenticated('customer'), params }));
  }
  customerAppointments(shopId?: number) {
    const params = shopId ? new HttpParams().set('shop_id', shopId) : undefined;
    return firstValueFrom(this.http.get<Appointment[]>('/api/customer-auth/active-appointments', { ...authenticated('customer'), params }));
  }

  watchShop(shopId: number, onChange: (event?: ShopSocketEvent) => void): () => void {
    let closed = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const connect = () => {
      if (closed) return;
      socket = new WebSocket(`${protocol}//${location.host}/ws/shops/${shopId}`);
      socket.onmessage = (msg) => {
        let parsed: ShopSocketEvent | undefined;
        try { parsed = JSON.parse(msg.data) as ShopSocketEvent; } catch { parsed = undefined; }
        onChange(parsed);
      };
      socket.onclose = () => {
        if (!closed) reconnectTimer = setTimeout(connect, 3000);
      };
    };
    connect();
    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (socket && socket.readyState <= WebSocket.OPEN) socket.close();
    };
  }

  vapidPublicKey() {
    return firstValueFrom(this.http.get<{ enabled: boolean; public_key: string }>('/api/push/vapid-public-key'));
  }

  subscribeStaffPush(shopId: number, payload: { endpoint: string; p256dh: string; auth: string }) {
    const params = new HttpParams().set('shop_id', shopId);
    return firstValueFrom(this.http.post<{ subscribed: boolean }>('/api/staff/push-subscribe', payload, { ...authenticated('staff'), params }));
  }

  unsubscribeStaffPush(endpoint?: string) {
    const params = endpoint ? new HttpParams().set('endpoint', endpoint) : undefined;
    return firstValueFrom(this.http.delete<{ subscribed: boolean }>('/api/staff/push-subscribe', { ...authenticated('staff'), params }));
  }

  cancelVisit(public_token: string, kind: 'queue' | 'appointment') {
    return firstValueFrom(this.http.post(`/api/my-${kind}/cancel`, { public_token }, authenticated('customer')));
  }
  staffQueue(id: number) { return firstValueFrom(this.http.get<QueueEntry[]>(`/api/shops/${id}/queue`, authenticated('staff'))); }
  staffAppointments(id: number) { return firstValueFrom(this.http.get<Appointment[]>(`/api/shops/${id}/appointments`, authenticated('staff'))); }
  queueAction(id: number, action: QueueAction, barber_id?: number) {
    return firstValueFrom(this.http.post<QueueEntry>(`/api/queue/${id}/action`, { action, barber_id }, authenticated('staff')));
  }
  appointmentAction(id: number, status: AppointmentStatus) {
    return firstValueFrom(this.http.patch<Appointment>(`/api/appointments/${id}`, { status }, authenticated('staff')));
  }
  updateQueueServices(id: number, service_ids: number[], package_ids: number[]) {
    return firstValueFrom(this.http.patch<QueueEntry>(`/api/queue-entries/${id}/services`, { service_ids, package_ids }, authenticated('staff')));
  }
  updateAppointmentServices(id: number, service_ids: number[], package_ids: number[]) {
    return firstValueFrom(this.http.patch<Appointment>(`/api/appointments/${id}/services`, { service_ids, package_ids }, authenticated('staff')));
  }
  customerUpdateQueueServices(public_token: string, service_ids: number[], package_ids: number[]) {
    return firstValueFrom(this.http.patch<QueueEntry>(`/api/customer-auth/queue-entries/${public_token}/services`, { service_ids, package_ids }, authenticated('customer')));
  }
  customerUpdateAppointmentServices(public_token: string, service_ids: number[], package_ids: number[]) {
    return firstValueFrom(this.http.patch<Appointment>(`/api/customer-auth/appointments/${public_token}/services`, { service_ids, package_ids }, authenticated('customer')));
  }
  pauseQueue(id: number, queue_paused: boolean) {
    return firstValueFrom(this.http.patch<Shop>(`/api/shops/${id}/state`, { queue_paused }, authenticated('staff')));
  }
  pauseAppointments(id: number, appointments_enabled: boolean) {
    return firstValueFrom(this.http.patch<Shop>(`/api/shops/${id}/state`, { appointments_enabled }, authenticated('staff')));
  }
  team(id: number) { return firstValueFrom(this.http.get<StaffMember[]>(`/api/shops/${id}/staff`, authenticated('staff'))); }
  createService(id: number, service: CreateService) {
    return firstValueFrom(this.http.post<Service>(`/api/shops/${id}/services`, service, authenticated('staff')));
  }
}
