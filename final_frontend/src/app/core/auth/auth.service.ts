import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { CustomerProfile, CustomerSignup, CustomerToken, CustomerVerification, ShopRegistration, StaffToken } from './auth.models';
import { authenticated } from './session.interceptor';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);

  private device(role: 'Staff' | 'Customer') {
    const key = 'groomnize' + role + 'DeviceId';
    const device_id = localStorage.getItem(key) ||
      Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(key, device_id);
    return { device_id, device_name: navigator.userAgent.slice(0, 160) };
  }

  signInStaff(identifier: string, password: string) {
    return firstValueFrom(this.http.post<StaffToken>('/api/auth/login', { identifier, password, ...this.device('Staff') }));
  }

  signInStaffMpin(identifier: string, mpin: string) {
    return firstValueFrom(this.http.post<StaffToken>('/api/auth/login-mpin', { identifier, mpin, ...this.device('Staff') }));
  }

  requestPasswordReset(identifier: string) {
    return firstValueFrom(this.http.post<{ message: string }>('/api/auth/forgot-password', { identifier }));
  }

  resetPassword(token: string, new_password: string) {
    return firstValueFrom(this.http.post<{ message: string }>('/api/auth/reset-password', { token, new_password }));
  }

  changePassword(current_password: string, new_password: string) {
    return firstValueFrom(this.http.post('/api/auth/change-password', { current_password, new_password }, authenticated('staff')));
  }

  setStaffMpin(mpin: string, confirm_mpin: string, password: string) {
    return firstValueFrom(this.http.post('/api/auth/set-mpin', { mpin, confirm_mpin, password, ...this.device('Staff') }, authenticated('staff')));
  }

  changeStaffMpin(mpin: string, confirm_mpin: string, credential: string) {
    const secret = /^[0-9]{6}$/.test(credential) ? { current_mpin: credential } : { password: credential };
    return firstValueFrom(this.http.post<{ message: string }>('/api/auth/set-mpin', {
      mpin, confirm_mpin, ...secret, ...this.device('Staff'),
    }, authenticated('staff')));
  }

  async registerShop(payload: ShopRegistration, document: File | null) {
    let kyc_document_url: string | null = null;
    if (document) {
      const data = new FormData();
      data.append('document', document);
      const upload = await firstValueFrom(this.http.post<{ kyc_document_url: string }>('/api/auth/upload-kyc-doc', data));
      kyc_document_url = upload.kyc_document_url;
    }
    return firstValueFrom(this.http.post<StaffToken>('/api/auth/register-shop', { ...payload, kyc_document_url }));
  }

  customerProfile() {
    return firstValueFrom(this.http.get<CustomerProfile>('/api/customer-auth/me', authenticated('customer')));
  }

  updateCustomerProfile(profile: { name: string; date_of_birth: string; gender: string }) {
    return firstValueFrom(this.http.patch<CustomerProfile>('/api/customer-auth/me', profile, authenticated('customer')));
  }

  requestOtp(identifier: string, mode: 'signin' | 'signup') {
    return firstValueFrom(this.http.post<{ message: string; development_otp?: string }>(
      '/api/customer-auth/request-otp', { identifier, mode, ...this.device('Customer') },
    ));
  }

  verifyOtp(identifier: string, otp: string, signup?: CustomerSignup) {
    return firstValueFrom(this.http.post<CustomerVerification>('/api/customer-auth/verify-otp', {
      identifier, otp, ...signup, ...this.device('Customer'),
    }));
  }

  signInCustomerMpin(identifier: string, mpin: string) {
    return firstValueFrom(this.http.post<CustomerToken>('/api/customer-auth/login-mpin', { identifier, mpin, ...this.device('Customer') }));
  }

  completeCustomerMpin(verification_token: string, mpin: string, confirm_mpin: string) {
    return firstValueFrom(this.http.post<CustomerToken>('/api/customer-auth/complete-mpin', {
      verification_token, mpin, confirm_mpin, ...this.device('Customer'),
    }));
  }

  customerSocialConfig() {
    return firstValueFrom(this.http.get<{
      google_enabled: boolean;
      google_client_id: string;
      facebook_enabled: boolean;
      whatsapp_enabled: boolean;
    }>('/api/customer-auth/social/config'));
  }

  customerGoogleLogin(credential: string, mode: 'signin' | 'signup' = 'signup', referral_code?: string | null) {
    return firstValueFrom(this.http.post<{
      needs_profile: boolean;
      access_token?: string;
      customer?: CustomerProfile;
      social_token?: string;
      prefill_name?: string;
      prefill_email?: string;
      prefill_age?: number;
      prefill_gender?: string;
    }>('/api/customer-auth/social/google', { credential, mode, referral_code: referral_code || null }));
  }

  customerSocialComplete(payload: { social_token: string; name: string; age: number; gender?: string | null; phone?: string | null; referral_code?: string | null }) {
    return firstValueFrom(this.http.post<CustomerToken>('/api/customer-auth/social/complete', payload));
  }
}
