import { DatePipe, TitleCasePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { EChartsCoreOption } from 'echarts/core';
import { ShopRatingsResponse } from '../../core/api/shop.models';
import { EchartBox } from '../../shared/echart-box';
import { RequestFeedback } from '../../shared/request-feedback';
import { RequestState } from '../../shared/request-state';
import { AnalyticsReport, ShopManagement } from './shop-management';
import { ShopPage } from './shop-page';

@Component({
  imports: [DatePipe, TitleCasePipe, ShopPage, ReactiveFormsModule, RequestFeedback, EchartBox],
  template: `
    <app-shop-page title="Analytics &amp; Insights">
      <form class="card-5d grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end" [formGroup]="range" (ngSubmit)="generate()">
        <div class="flex flex-wrap items-center justify-between gap-2 sm:col-span-3">
          <h2 class="font-headline text-headline-md">Analytics date range</h2>
          <div class="flex flex-wrap gap-1.5">
            <button type="button" class="button-outline !min-h-8 !px-3 !py-1 !text-xs" (click)="setPreset(0)">Today</button>
            <button type="button" class="button-outline !min-h-8 !px-3 !py-1 !text-xs" (click)="setPreset(6)">Last 7 days</button>
            <button type="button" class="button-outline !min-h-8 !px-3 !py-1 !text-xs" (click)="setPreset(29)">Last 30 days</button>
          </div>
        </div>
        <label>From date<input type="date" formControlName="start" required></label>
        <label>To date<input type="date" formControlName="end" required></label>
        <button class="button !bg-accent !text-on-accent" [disabled]="request.pending()">Generate report</button>
      </form>
      <app-request-feedback [pending]="request.pending()" [error]="request.error()" />
      @if (report(); as data) {
        <dl class="grid grid-cols-1 gap-3 xs:grid-cols-2 sm:grid-cols-2 lg:grid-cols-4">
          <div class="card-5d-dark grid gap-1">
            <dt class="text-label-sm uppercase text-white/75">Estimated revenue</dt>
            <dd class="font-mono text-mono-lg text-accent">₹{{ data.estimated_revenue_rupees }}</dd>
            <span class="text-xs text-white/75">Today: ₹{{ data.today_revenue_rupees }} · Month: ₹{{ data.month_revenue_rupees }}</span>
          </div>
          <div class="card-5d grid gap-1">
            <dt class="text-body-sm text-on-surface-variant">Queue entries</dt>
            <dd class="font-mono text-mono-lg text-primary">{{ data.total_queue_entries }}</dd>
            <span class="text-xs text-on-surface-variant">Walk-in &amp; online</span>
          </div>
          <button type="button" class="card-5d grid gap-1 text-left"
            [class.ring-2]="detailView() === 'completed'" [class.ring-primary]="detailView() === 'completed'"
            (click)="detailView.set(detailView() === 'completed' ? null : 'completed')">
            <dt class="flex items-center justify-between gap-2 text-body-sm text-on-surface-variant">Completed services <span class="text-xs font-semibold text-primary underline">View</span></dt>
            <dd class="font-mono text-mono-lg text-primary">{{ data.completed_services }}</dd>
            <span class="text-xs text-on-surface-variant">Click for breakdown</span>
          </button>
          <button type="button" class="card-5d grid gap-1 text-left"
            [class.ring-2]="detailView() === 'appointments'" [class.ring-primary]="detailView() === 'appointments'"
            (click)="detailView.set(detailView() === 'appointments' ? null : 'appointments')">
            <dt class="flex items-center justify-between gap-2 text-body-sm text-on-surface-variant">Appointments <span class="text-xs font-semibold text-primary underline">View</span></dt>
            <dd class="font-mono text-mono-lg text-primary">{{ data.appointments }}</dd>
            <span class="text-xs text-on-surface-variant">{{ data.cancelled_appointments }} cancelled</span>
          </button>
        </dl>

        @if (detailView() === 'completed') {
          <article class="card-5d grid gap-3">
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
          <article class="card-5d grid gap-3">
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

        <div class="grid items-start gap-4 lg:grid-cols-[7fr_5fr]">
          <article class="card-5d grid gap-3">
            <div class="flex items-center justify-between gap-2">
              <h2 class="font-headline text-headline-md">Daily revenue trend</h2>
              <span class="pill">Interactive</span>
            </div>
            @if (data.daily_revenue.length) {
              <app-echart-box [option]="revenueChartOption()" [height]="270" />
            } @else {
              <p class="muted">No revenue recorded in this date range.</p>
            }
          </article>
          <article class="card-5d grid gap-3">
            <h2 class="font-headline text-headline-md">Visit &amp; booking mix</h2>
            <app-echart-box [option]="visitMixChartOption()" [height]="270" />
          </article>
        </div>

        <article class="card-5d grid gap-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="font-headline text-headline-md">Staff performance</h2>
            <span class="text-body-sm text-on-surface-variant">Revenue &amp; completed visits by barber</span>
          </div>
          @if (data.barbers.length) {
            <app-echart-box [option]="barberChartOption()" [height]="260" />
            <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              @for (row of data.barbers; track row.barber_id) {
                <div class="rounded-2xl border border-outline bg-surface-container-low p-3.5 transition-all hover:border-primary/40 hover:bg-surface-container">
                  <p class="font-title text-title-md text-primary">{{ row.barber_name }}</p>
                  <p class="mt-1 text-body-sm text-on-surface-variant">{{ row.completed_services }} completed · {{ row.appointments }} appointments</p>
                  <p class="mt-1 font-mono text-title-md text-on-surface">₹{{ row.estimated_revenue_rupees }}</p>
                </div>
              }
            </div>
          } @else {
            <p class="muted">No staff activity in this date range.</p>
          }
        </article>
      }
      @if (shopRatings(); as ratings) {
        <article class="card-5d grid gap-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="font-headline text-headline-md">Customer ratings &amp; feedback</h2>
            <span class="rounded-full bg-accent px-3 py-1 text-label-lg text-on-accent">★ {{ ratings.average_rating }} ({{ ratings.rating_count }} reviews)</span>
          </div>
          <div class="grid gap-3 sm:grid-cols-2">
            @for (review of ratings.reviews; track review.id) {
              <div class="grid gap-1 rounded-2xl border border-outline bg-surface-container-low p-3.5">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="font-semibold text-primary">★ {{ review.stars }}/5 @if (review.barber_name) { · {{ review.barber_name }} }</span>
                  <span class="text-xs text-on-surface-variant">{{ review.created_at | date:'mediumDate' }}</span>
                </div>
                @if (review.comment) { <p class="text-body-sm">{{ review.comment }}</p> }
              </div>
            } @empty { <p class="muted">No customer feedback yet.</p> }
          </div>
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
  private readonly today = new Intl.DateTimeFormat('en-CA').format(new Date());
  protected readonly range = inject(FormBuilder).nonNullable.group({
    start: [this.today, Validators.required], end: [this.today, Validators.required],
  });

  protected readonly revenueChartOption = computed<EChartsCoreOption>(() => {
    const rows = this.report()?.daily_revenue ?? [];
    return {
      tooltip: { trigger: 'axis', valueFormatter: (v: unknown) => `₹${v}` },
      grid: { left: 10, right: 12, top: 18, bottom: 16, containLabel: true },
      xAxis: {
        type: 'category',
        data: rows.map(r => r.date),
        axisLine: { lineStyle: { color: '#dce0d8' } },
        axisLabel: { color: '#4f635d', fontSize: 11 },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#ebf3ee' } },
        axisLabel: { color: '#4f635d', fontSize: 11, formatter: '₹{value}' },
      },
      series: [{
        name: 'Revenue',
        type: 'line',
        smooth: true,
        symbolSize: 8,
        itemStyle: { color: '#133B30' },
        lineStyle: { width: 3, color: '#133B30' },
        areaStyle: {
          color: {
            type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
            colorStops: [
              { offset: 0, color: 'rgba(19, 59, 48, 0.34)' },
              { offset: 1, color: 'rgba(212, 238, 84, 0.04)' },
            ],
          },
        },
        data: rows.map(r => r.total_revenue_rupees),
      }],
    };
  });

  protected readonly visitMixChartOption = computed<EChartsCoreOption>(() => {
    const d = this.report();
    const completed = d?.completed_services ?? 0;
    const appointments = d?.appointments ?? 0;
    const cancelled = d?.cancelled_appointments ?? 0;
    return {
      tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
      legend: { bottom: 0, textStyle: { color: '#4f635d', fontSize: 12 } },
      series: [{
        name: 'Visits',
        type: 'pie',
        radius: ['52%', '76%'],
        center: ['50%', '44%'],
        avoidLabelOverlap: true,
        itemStyle: { borderRadius: 8, borderColor: '#fff', borderWidth: 2 },
        label: { show: false },
        data: [
          { value: completed, name: 'Completed', itemStyle: { color: '#133B30' } },
          { value: appointments, name: 'Appointments', itemStyle: { color: '#D4EE54' } },
          { value: cancelled, name: 'Cancelled', itemStyle: { color: '#BA1A1A' } },
        ],
      }],
    };
  });

  protected readonly barberChartOption = computed<EChartsCoreOption>(() => {
    const barbers = this.report()?.barbers ?? [];
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      legend: { bottom: 0, textStyle: { color: '#4f635d', fontSize: 12 } },
      grid: { left: 10, right: 10, top: 20, bottom: 36, containLabel: true },
      xAxis: {
        type: 'category',
        data: barbers.map(b => b.barber_name),
        axisLine: { lineStyle: { color: '#dce0d8' } },
        axisLabel: { color: '#0f261f', fontSize: 12 },
      },
      yAxis: [
        { type: 'value', name: '₹', splitLine: { lineStyle: { color: '#ebf3ee' } }, axisLabel: { color: '#4f635d' } },
        { type: 'value', name: 'Visits', splitLine: { show: false }, axisLabel: { color: '#4f635d' } },
      ],
      series: [
        {
          name: 'Revenue (₹)',
          type: 'bar',
          yAxisIndex: 0,
          barMaxWidth: 36,
          itemStyle: { color: '#133B30', borderRadius: [8, 8, 0, 0] },
          data: barbers.map(b => b.estimated_revenue_rupees),
        },
        {
          name: 'Completed visits',
          type: 'bar',
          yAxisIndex: 1,
          barMaxWidth: 36,
          itemStyle: { color: '#D4EE54', borderRadius: [8, 8, 0, 0] },
          data: barbers.map(b => b.completed_services),
        },
      ],
    };
  });

  constructor() {
    this.setPreset(6);
    void this.api.ratings().then(r => this.shopRatings.set(r)).catch(() => {});
  }

  protected setPreset(daysBack: number): void {
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - daysBack);
    const fmt = new Intl.DateTimeFormat('en-CA');
    this.range.setValue({ start: fmt.format(start), end: fmt.format(end) });
    this.generate();
  }

  protected generate(): void {
    const { start, end } = this.range.getRawValue();
    if (this.range.invalid || end < start) { this.request.error.set('Choose a valid date range.'); return; }
    void this.request.run(async () => this.report.set(await this.api.report(start, end)));
  }
}
