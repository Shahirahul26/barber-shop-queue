import { DatePipe, TitleCasePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import type { EChartsCoreOption } from 'echarts/core';
import { AdminService } from '../../core/api/admin.service';
import { PlatformAlert, Shop } from '../../core/api/shop.models';
import { SessionService } from '../../core/auth/session.service';
import { EchartBox } from '../../shared/echart-box';
import { RequestFeedback } from '../../shared/request-feedback';
import { RequestState } from '../../shared/request-state';

type Filter = 'all' | Shop['approval_status'];

@Component({
  imports: [DatePipe, TitleCasePipe, RequestFeedback, EchartBox],
  template: `
    <section class="wrap py-10">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div><h1 class="page-title">Platform admin</h1><p class="muted mt-2">Review and manage shop registrations.</p></div>
        <button class="button-outline" (click)="refresh()" [disabled]="request.pending()">Refresh</button>
      </div>
      <div class="my-5 grid gap-4 lg:grid-cols-[7fr_5fr]">
        <dl class="grid grid-cols-2 gap-3">
          <div class="card-5d-dark grid gap-1"><dt class="text-label-sm uppercase text-white/75">Total shops</dt><dd class="font-mono text-title-lg text-accent sm:text-mono-lg">{{ shopsCount() }}</dd></div>
          <div class="card-5d grid gap-1"><dt class="text-body-sm text-on-surface-variant">Approved</dt><dd class="font-mono text-title-lg text-primary sm:text-mono-lg">{{ approvedCount() }}</dd></div>
          <div class="card-5d grid gap-1"><dt class="text-body-sm text-on-surface-variant">Pending review</dt><dd class="font-mono text-title-lg text-primary sm:text-mono-lg">{{ pendingCount() }}</dd></div>
          <div class="card-5d grid gap-1"><dt class="text-body-sm text-on-surface-variant">Suspended</dt><dd class="font-mono text-title-lg text-error sm:text-mono-lg">{{ suspendedCount() }}</dd></div>
        </dl>
        <article class="card-5d grid gap-2">
          <h2 class="font-headline text-title-lg">Shop status breakdown</h2>
          <app-echart-box [option]="shopStatusChart()" [height]="210" />
        </article>
      </div>
      <div class="my-5 flex flex-wrap gap-2">
        @for (value of filters; track value) {
          <button [class]="filter() === value ? 'button' : 'button-outline'" [attr.aria-pressed]="filter() === value" (click)="filter.set(value)">{{ value | titlecase }}</button>
        }
      </div>
      <app-request-feedback [pending]="request.pending()" [error]="request.error()" />
      @if (alerts().length) {
        <section class="mt-4 grid gap-3 rounded-[20px] border border-error bg-error/5 p-4" aria-label="Platform alerts">
          <h2 class="text-lg font-bold text-error">Mandatory Platform Alerts ({{ alerts().length }})</h2>
          @for (alert of alerts(); track alert.id) {
            <article class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-outline bg-white p-3">
              <div class="min-w-0 flex-1 space-y-1">
                <p class="font-semibold">{{ alert.title }}</p>
                <p class="text-sm text-on-surface-variant">{{ alert.message }}</p>
                <p class="text-xs text-on-surface-variant">{{ alert.created_at | date:'medium' }}</p>
              </div>
              <button type="button" class="button-outline" [disabled]="request.pending()" (click)="resolveAlert(alert.id)">Mark resolved</button>
            </article>
          }
        </section>
      }
      <div class="mt-4 grid gap-3">
        @for (shop of visible(); track shop.id) {
          <article class="card-5d grid gap-4 md:grid-cols-[1fr_auto] md:items-center">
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
  protected readonly alerts = signal<PlatformAlert[]>([]);
  protected readonly request = new RequestState();
  protected readonly filters: Filter[] = ['all', 'pending', 'approved', 'suspended'];
  protected readonly filter = signal<Filter>('all');
  protected readonly visible = computed(() => this.shops().filter(shop => this.filter() === 'all' || shop.approval_status === this.filter()));
  protected readonly shopsCount = computed(() => this.shops().length);
  protected readonly approvedCount = computed(() => this.shops().filter(s => s.approval_status === 'approved').length);
  protected readonly pendingCount = computed(() => this.shops().filter(s => s.approval_status === 'pending').length);
  protected readonly suspendedCount = computed(() => this.shops().filter(s => s.approval_status === 'suspended').length);
  protected readonly shopStatusChart = computed<EChartsCoreOption>(() => ({
    tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
    legend: { bottom: 0, textStyle: { color: '#4f635d', fontSize: 12 } },
    series: [{
      name: 'Shops',
      type: 'pie',
      radius: ['50%', '74%'],
      center: ['50%', '42%'],
      itemStyle: { borderRadius: 6, borderColor: '#fff', borderWidth: 2 },
      label: { show: false },
      data: [
        { value: this.approvedCount(), name: 'Approved', itemStyle: { color: '#133B30' } },
        { value: this.pendingCount(), name: 'Pending', itemStyle: { color: '#D4EE54' } },
        { value: this.suspendedCount(), name: 'Suspended', itemStyle: { color: '#BA1A1A' } },
      ],
    }],
  }));

  constructor() { this.refresh(); }
  protected refresh(): void {
    void this.request.run(async () => {
      const [shops, alerts] = await Promise.all([this.api.listShops(), this.api.listAlerts().catch(() => [] as PlatformAlert[])]);
      this.shops.set(shops);
      this.alerts.set(alerts);
    });
  }
  protected resolveAlert(id: number): void {
    void this.request.run(async () => {
      await this.api.resolveAlert(id);
      this.alerts.update(items => items.filter(item => item.id !== id));
    });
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
