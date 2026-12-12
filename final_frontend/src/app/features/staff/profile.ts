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

@Component({ imports: [ShopPage, RouterLink, ReactiveFormsModule, RequestFeedback, TitleCasePipe], template: `
  <app-shop-page title="Profile">
    <section class="flex flex-wrap items-center gap-4 rounded-[24px] bg-surface-container p-4 sm:p-6">
      <span class="grid size-14 place-items-center rounded-2xl bg-primary text-title-lg text-white">{{ initials() }}</span>
      <div><h2 class="font-display text-display-md-mobile sm:text-display-md">{{ profile()?.name || 'Staff profile' }}</h2>
      <p class="text-body-sm">{{ profile()?.role | titlecase }} · {{ shop()?.name }}</p></div>
    </section>
    <app-request-feedback [pending]="request.pending()" [error]="request.error()" />
    @if (notice()) { <p class="pill" role="status">{{ notice() }}</p> }
    <div class="grid items-start gap-4 lg:grid-cols-[7fr_5fr]">
      <form class="panel grid gap-4 sm:grid-cols-2" (submit)="$event.preventDefault(); save()">
        <h2 class="font-headline text-headline-md sm:col-span-2">Personal details</h2>
        <label>Full name<input [formControl]="name" required autocomplete="name"></label>
        <label>Mobile number<input readonly [value]="profile()?.phone ?? ''" type="tel"></label>
        <label>Email address<input readonly [value]="profile()?.email ?? ''" type="email"></label>
        <label>Role in shop<input readonly [value]="profile()?.role ?? ''"></label>
        <button class="button !bg-accent !text-on-accent sm:justify-self-start" [disabled]="request.pending() || !profile()">Save changes</button>
      </form>
      <div class="grid gap-4">
        <article class="panel grid gap-2"><h2 class="font-headline text-headline-md">Linked shop</h2><p>{{ shop()?.name }}</p><p class="muted">{{ shop()?.address }}</p></article>
        <article class="panel grid gap-3"><h2 class="font-headline text-headline-md">Security &amp; session</h2>
          <a class="link" routerLink="/staff/settings">Change password or MPIN</a>
          <button class="button-outline justify-self-start" [disabled]="request.pending()" (click)="signOutAll()">Sign out all devices</button>
        </article>
      </div>
    </div>
  </app-shop-page>
` })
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
