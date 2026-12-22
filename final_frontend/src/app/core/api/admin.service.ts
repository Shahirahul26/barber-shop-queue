import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { authenticated } from '../auth/session.interceptor';
import { PlatformAlert, Shop } from './shop.models';

@Injectable({ providedIn: 'root' })
export class AdminService {
  private readonly http = inject(HttpClient);
  listShops() { return firstValueFrom(this.http.get<Shop[]>('/api/admin/shops', authenticated('staff'))); }
  setApproval(id: number, approval_status: Shop['approval_status']) {
    return firstValueFrom(this.http.patch<Shop>(`/api/admin/shops/${id}/approval`, { approval_status }, authenticated('staff')));
  }
  setAppointments(id: number, appointments_enabled: boolean) {
    return firstValueFrom(this.http.patch<Shop>(`/api/admin/shops/${id}/appointments-feature`, { appointments_enabled }, authenticated('staff')));
  }
  listAlerts() { return firstValueFrom(this.http.get<PlatformAlert[]>('/api/admin/alerts', authenticated('staff'))); }
  resolveAlert(id: number) {
    return firstValueFrom(this.http.patch<PlatformAlert>(`/api/admin/alerts/${id}/resolve`, {}, authenticated('staff')));
  }
}
