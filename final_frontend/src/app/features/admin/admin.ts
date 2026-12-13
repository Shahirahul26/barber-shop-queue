import { TitleCasePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AdminService } from '../../core/api/admin.service';
import { Shop } from '../../core/api/shop.models';
import { SessionService } from '../../core/auth/session.service';
import { RequestFeedback } from '../../shared/request-feedback';
import { RequestState } from '../../shared/request-state';

type Filter = 'all' | Shop['approval_status'];

@Component({
  imports: [TitleCasePipe, RequestFeedback],
  template: `
    <section class="wrap py-10">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div><h1 class="page-title">Platform admin</h1><p class="muted mt-2">Review and manage shop registrations.</p></div>
        <button class="button-outline" (click)="refresh()" [disabled]="request.pending()">Refresh</button>
      </div>
      <div class="my-5 flex flex-wrap gap-2">
        @for (value of filters; track value) {
          <button [class]="filter() === value ? 'button' : 'button-outline'" [attr.aria-pressed]="filter() === value" (click)="filter.set(value)">{{ value | titlecase }}</button>
        }
      </div>
      <app-request-feedback [pending]="request.pending()" [error]="request.error()" />
      <div class="mt-4 grid gap-3">
        @for (shop of visible(); track shop.id) {
          <article class="panel grid gap-4 md:grid-cols-[1fr_auto] md:items-center">
            <div class="min-w-0 space-y-2">
              <span class="pill">{{ shop.approval_status | titlecase }}</span>
              <h2 class="text-lg font-bold">
                <button type="button" class="text-left hover:underline" (click)="openShop(shop)">{{ shop.name }}</button>
              </h2>
              <p class="muted text-sm">{{ shop.address }}</p>
              @if (shop.kyc_document_url?.startsWith('/api/kyc-documents/')) {
                <a class="link text-sm" [href]="shop.kyc_document_url" target="_blank" rel="noopener noreferrer">Review KYC document</a>
              }
            </div>
            <div class="flex flex-wrap gap-2">
              <button type="button" class="button !bg-accent !text-on-accent" [disabled]="request.pending()" (click)="openShop(shop)">Manage shop →</button>
              @if (shop.approval_status !== 'approved') {
                <button class="button" [disabled]="request.pending()" (click)="approve(shop.id, 'approved')">Approve shop</button>
              }
              @if (shop.approval_status !== 'suspended') {
                <button class="button-outline" [disabled]="request.pending()" (click)="approve(shop.id, 'suspended')">Suspend shop</button>
              }
              @if (shop.approval_status === 'approved') {
                <button class="button-outline" [disabled]="request.pending()" (click)="toggleAppointments(shop)">{{ shop.appointments_enabled ? 'Disable appointments' : 'Enable appointments' }}</button>
              }
            </div>
          </article>
        } @empty {
          @if (!request.pending() && !request.error()) { <p class="muted">No shops in this view.</p> }
        }
      </div>
    </section>
  `,
})
export class Admin {
  private readonly api = inject(AdminService);
  private readonly sessions = inject(SessionService);
  private readonly router = inject(Router);
  private readonly shops = signal<Shop[]>([]);
  protected readonly request = new RequestState();
  protected readonly filters: Filter[] = ['all', 'pending', 'approved', 'suspended'];
  protected readonly filter = signal<Filter>('all');
  protected readonly visible = computed(() => this.shops().filter(shop => this.filter() === 'all' || shop.approval_status === this.filter()));

  constructor() { this.refresh(); }
  protected refresh(): void {
    void this.request.run(async () => this.shops.set(await this.api.listShops()));
  }
  protected openShop(shop: Shop): void {
    this.sessions.selectAdminShop(shop.id);
    void this.router.navigate(['/staff/dashboard']);
  }
  protected approve(id: number, approval: Shop['approval_status']): void {
    void this.request.run(async () => this.update(await this.api.setApproval(id, approval)));
  }
  protected toggleAppointments(shop: Shop): void {
    void this.request.run(async () => this.update(await this.api.setAppointments(shop.id, !shop.appointments_enabled)));
  }
  private update(saved: Shop): void {
    this.shops.update(shops => shops.map(shop => shop.id === saved.id ? saved : shop));
  }
}
