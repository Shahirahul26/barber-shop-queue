import { TitleCasePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Shop } from '../../core/api/shop.models';
import { SessionService } from '../../core/auth/session.service';
import { RequestFeedback } from '../../shared/request-feedback';
import { RequestState } from '../../shared/request-state';
import { ShopManagement, StaffIdentity } from './shop-management';
import { ShopPage } from './shop-page';

@Component({ imports: [ShopPage, RouterLink, ReactiveFormsModule, RequestFeedback, TitleCasePipe], templateUrl: './profile.html' })
export class StaffProfile {
  private readonly api = inject(ShopManagement);
  private readonly sessions = inject(SessionService);
  private readonly router = inject(Router);
  protected readonly request = new RequestState();
  protected readonly profile = signal<StaffIdentity | null>(null);
  protected readonly shop = signal<Shop | null>(null);
  protected readonly notice = signal('');
  protected readonly name = new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(100)] });
  protected readonly initials = computed(() => this.profile()?.name.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase() || 'S');
  constructor() {
    void this.request.run(async () => {
      const [profile, shop] = await Promise.all([this.api.me(), this.api.shop()]);
      this.profile.set(profile);
      this.shop.set(shop);
      this.name.setValue(profile.name);
    });
  }
  protected save(): void {
    if (this.name.invalid || this.name.value.trim().length < 2) { this.request.error.set('Enter a name between 2 and 100 characters.'); return; }
    void this.request.run(async () => {
      const profile = await this.api.updateMe(this.name.value.trim());
      this.sessions.updateStaffName(profile.name);
      this.profile.set(profile);
      this.notice.set('Profile saved.');
    });
  }
  protected signOutAll(): void {
    void this.request.run(async () => {
      await this.api.logoutAll();
      this.sessions.clear('staff');
      await this.router.navigate(['/staff']);
    });
  }
}
