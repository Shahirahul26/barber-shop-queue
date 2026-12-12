import { Component, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RequestFeedback } from '../../shared/request-feedback';
import { RequestState } from '../../shared/request-state';
import { AnalyticsReport, ShopManagement } from './shop-management';
import { ShopPage } from './shop-page';

@Component({
  imports: [ShopPage, ReactiveFormsModule, RequestFeedback],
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
          <div class="panel"><dt>Completed services</dt><dd class="font-mono text-mono-lg">{{ data.completed_services }}</dd></div>
          <div class="panel"><dt>Appointments</dt><dd class="font-mono text-mono-lg">{{ data.appointments }}</dd></div>
          <div class="panel"><dt>Estimated revenue</dt><dd class="font-mono text-title-lg">₹{{ data.estimated_revenue_rupees }}</dd></div>
        </dl>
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
    </app-shop-page>
  `,
})
export class Analytics {
  private readonly api = inject(ShopManagement);
  protected readonly request = new RequestState();
  protected readonly report = signal<AnalyticsReport | null>(null);
  protected readonly maxRevenue = computed(() => Math.max(1, ...(this.report()?.daily_revenue ?? []).map(row => row.total_revenue_rupees)));
  private readonly today = new Intl.DateTimeFormat('en-CA').format(new Date());
  protected readonly range = inject(FormBuilder).nonNullable.group({
    start: [this.today, Validators.required], end: [this.today, Validators.required],
  });
  constructor() { this.generate(); }
  protected generate(): void {
    const { start, end } = this.range.getRawValue();
    if (this.range.invalid || end < start) { this.request.error.set('Choose a valid date range.'); return; }
    void this.request.run(async () => this.report.set(await this.api.report(start, end)));
  }
}
