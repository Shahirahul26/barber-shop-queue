import { DatePipe, TitleCasePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ShopRatingsResponse } from '../../core/api/shop.models';
import { RequestFeedback } from '../../shared/request-feedback';
import { RequestState } from '../../shared/request-state';
import { AnalyticsReport, ShopManagement } from './shop-management';
import { ShopPage } from './shop-page';

@Component({
  imports: [DatePipe, TitleCasePipe, ShopPage, ReactiveFormsModule, RequestFeedback],
  template: `
    <app-shop-page title="Analytics">
      <form class="panel grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end" [formGroup]="range" (ngSubmit)="generate()">
        <h2 class="font-headline text-headline-md sm:col-span-3">Analytics date range</h2>
        <label>From date<input type="date" formControlName="start" required></label>
        <label>To date<input type="date" formControlName="end" required></label>
        <button class="button !bg-accent !text-on-accent" [disabled]="request.pending()">Generate report</button>
      </form>
      <app-request-feedback [pending]="request.pending()" [error]="request.error()" />
      @if (report(); as data) {
        <dl class="grid grid-cols-2 gap-3 md:grid-cols-4">
          <div class="panel"><dt>Queue entries</dt><dd class="font-mono text-mono-lg">{{ data.total_queue_entries }}</dd></div>
          <button type="button" class="panel text-left transition-colors hover:border-primary"
            [class.border-primary]="detailView() === 'completed'"
            (click)="detailView.set(detailView() === 'completed' ? null : 'completed')">
            <dt class="flex items-center justify-between gap-2">Completed services <span class="text-xs text-primary underline">View</span></dt>
            <dd class="font-mono text-mono-lg">{{ data.completed_services }}</dd>
          </button>
          <button type="button" class="panel text-left transition-colors hover:border-primary"
            [class.border-primary]="detailView() === 'appointments'"
            (click)="detailView.set(detailView() === 'appointments' ? null : 'appointments')">
            <dt class="flex items-center justify-between gap-2">Appointments <span class="text-xs text-primary underline">View</span></dt>
            <dd class="font-mono text-mono-lg">{{ data.appointments }}</dd>
          </button>
          <div class="panel"><dt>Estimated revenue</dt><dd class="font-mono text-title-lg">₹{{ data.estimated_revenue_rupees }}</dd></div>
        </dl>
        @if (detailView() === 'completed') {
          <article class="panel grid gap-3">
            <div class="flex items-center justify-between gap-2">
              <h2 class="font-headline text-headline-md">Completed services ({{ data.completed_details?.length || 0 }})</h2>
              <button type="button" class="button-outline !min-h-8 !px-3 !py-1" (click)="detailView.set(null)">Close</button>
            </div>
            @for (row of data.completed_details ?? []; track $index) {
              <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-outline bg-surface-container-low p-3">
                <div class="grid gap-0.5">
                  <p class="font-title text-title-md">{{ row.token }} · {{ row.customer_name }} @if (row.phone) { <span class="text-xs text-on-surface-variant">({{ row.phone }})</span> }</p>
                  <p class="text-body-sm">{{ row.service_name }}</p>
                  <p class="text-xs text-on-surface-variant">Completed by: {{ row.barber_name }} · {{ row.source | titlecase }} · {{ row.completed_at | date:'medium' }}</p>
                  @if (row.promo_code) {
                    <p class="text-xs font-semibold text-primary">Offer: {{ row.promo_code }} (₹{{ row.discount_rupees }} OFF)</p>
                  }
                </div>
                <span class="font-mono text-title-md text-primary">₹{{ row.price_rupees }}</span>
              </div>
            } @empty { <p class="muted">No completed services in this date range.</p> }
          </article>
        }
        @if (detailView() === 'appointments') {
          <article class="panel grid gap-3">
            <div class="flex items-center justify-between gap-2">
              <h2 class="font-headline text-headline-md">Appointments ({{ data.appointment_details?.length || 0 }})</h2>
              <button type="button" class="button-outline !min-h-8 !px-3 !py-1" (click)="detailView.set(null)">Close</button>
            </div>
            @for (row of data.appointment_details ?? []; track $index) {
              <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-outline bg-surface-container-low p-3">
                <div class="grid gap-0.5">
                  <p class="font-title text-title-md">{{ row.token }} · {{ row.customer_name }} @if (row.phone) { <span class="text-xs text-on-surface-variant">({{ row.phone }})</span> }</p>
                  <p class="text-body-sm">{{ row.service_name }}</p>
                  <p class="text-xs text-on-surface-variant">Barber: {{ row.barber_name }} · Status: {{ row.status | titlecase }} · {{ row.scheduled_at | date:'medium' }}</p>
                  @if (row.promo_code) {
                    <p class="text-xs font-semibold text-primary">Offer: {{ row.promo_code }} (₹{{ row.discount_rupees }} OFF)</p>
                  }
                </div>
                <span class="font-mono text-title-md text-primary">₹{{ row.price_rupees }}</span>
              </div>
            } @empty { <p class="muted">No appointments in this date range.</p> }
          </article>
        }
        <div class="grid items-start gap-4 lg:grid-cols-2">
          <article class="panel grid gap-3">
            <h2 class="font-headline text-headline-md">Daily revenue</h2>
            @for (row of data.daily_revenue; track row.date) {
              <div class="grid gap-1 text-body-sm">
                <div class="flex justify-between gap-2"><span>{{ row.date }}</span><span>₹{{ row.total_revenue_rupees }}</span></div>
                <meter class="h-3 w-full accent-primary" [max]="maxRevenue()" [value]="row.total_revenue_rupees" [attr.aria-label]="'Revenue on ' + row.date"></meter>
              </div>
            } @empty { <p class="muted">No revenue in this date range.</p> }
          </article>
          <article class="panel grid gap-3">
            <h2 class="font-headline text-headline-md">Staff performance</h2>
            @for (row of data.barbers; track row.barber_id) {
              <div class="rounded-xl bg-surface-container p-3">
                <p class="text-title-md">{{ row.barber_name }}</p>
                <p class="text-body-sm">{{ row.completed_services }} completed · {{ row.appointments }} appointments · ₹{{ row.estimated_revenue_rupees }}</p>
              </div>
            } @empty { <p class="muted">No staff activity in this date range.</p> }
          </article>
        </div>
      }
      @if (shopRatings(); as ratings) {
        <article class="panel grid gap-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="font-headline text-headline-md">Customer ratings &amp; feedback</h2>
            <span class="rounded-full bg-surface-container px-3 py-1 text-label-lg text-primary">★ {{ ratings.average_rating }} ({{ ratings.rating_count }} reviews)</span>
          </div>
          @for (review of ratings.reviews; track review.id) {
            <div class="grid gap-1 rounded-xl border border-outline bg-surface-container-low p-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="font-semibold text-primary">★ {{ review.stars }}/5 @if (review.barber_name) { · {{ review.barber_name }} }</span>
                <span class="text-xs text-on-surface-variant">{{ review.created_at | date:'mediumDate' }}</span>
              </div>
              @if (review.comment) { <p class="text-body-sm">{{ review.comment }}</p> }
            </div>
          } @empty { <p class="muted">No customer feedback yet.</p> }
        </article>
      }
    </app-shop-page>
  `,
})
export class Analytics {
  private readonly api = inject(ShopManagement);
  protected readonly request = new RequestState();
  protected readonly report = signal<AnalyticsReport | null>(null);
  protected readonly detailView = signal<'completed' | 'appointments' | null>(null);
  protected readonly shopRatings = signal<ShopRatingsResponse | null>(null);
  protected readonly maxRevenue = computed(() => Math.max(1, ...(this.report()?.daily_revenue ?? []).map(row => row.total_revenue_rupees)));
  private readonly today = new Intl.DateTimeFormat('en-CA').format(new Date());
  protected readonly range = inject(FormBuilder).nonNullable.group({
    start: [this.today, Validators.required], end: [this.today, Validators.required],
  });
  constructor() {
    this.generate();
    void this.api.ratings().then(r => this.shopRatings.set(r)).catch(() => {});
  }
  protected generate(): void {
    const { start, end } = this.range.getRawValue();
    if (this.range.invalid || end < start) { this.request.error.set('Choose a valid date range.'); return; }
    void this.request.run(async () => this.report.set(await this.api.report(start, end)));
  }
}
