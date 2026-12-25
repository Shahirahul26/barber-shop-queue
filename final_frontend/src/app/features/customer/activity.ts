import { DatePipe } from '@angular/common';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Appointment, QueueEntry, VisitHistoryItem } from '../../core/api/shop.models';
import { ShopsService } from '../../core/api/shops.service';
import { CustomerHeader } from '../../shared/customer-header';
import { CustomerTickets } from '../../shared/customer-tickets';
import { RequestState } from '../../shared/request-state';
import { RequestFeedback } from '../../shared/request-feedback';

@Component({
  imports: [DatePipe, FormsModule, RouterLink, RequestFeedback, CustomerHeader, CustomerTickets],
  template: `
    <app-customer-header />
    <main class="guest visits-page">
      <section class="wrap grid gap-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div><h1 class="font-headline text-headline-lg-mobile sm:text-headline-lg">My visits</h1><p class="text-body-md text-on-surface-variant">Live tickets and appointments</p></div>
          <button class="button-outline" (click)="reload()" [disabled]="request.pending()" aria-label="Refresh visits" title="Refresh"><svg class="guest-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M20 4v6h-6M20 10a8 8 0 1 0 0 5"/></svg></button>
        </div>
        <app-request-feedback [pending]="request.pending()" [error]="request.error()" />
        @if (notice()) { <p class="pill" role="status">{{ notice() }}</p> }
        @if (queues().length || appointments().length) {
          <app-customer-tickets [busy]="request.pending()" [queues]="queues()" [appointments]="appointments()" (cancel)="cancel($event.token, $event.kind)" />
        } @else if (!request.pending() && !request.error()) { <p class="text-body-md">Your queue tickets and bookings will appear here.</p> }
      </section>

      <section class="wrap mt-8 grid gap-4">
        <div>
          <h2 class="font-headline text-headline-md">Past visits</h2>
          <p class="text-body-sm text-on-surface-variant">Rate your completed services and share feedback with the shop.</p>
        </div>
        @for (item of history(); track item.public_token) {
          <article class="grid gap-3 rounded-[20px] border border-outline bg-white p-4 shadow-sm sm:p-5">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div class="flex items-start gap-3">
                <span class="rounded-xl bg-surface-container px-3 py-2 font-mono text-mono-sm text-primary">{{ item.token }}</span>
                <div>
                  <a [routerLink]="['/customer/shops', item.shop_id]" class="font-title text-title-md hover:underline">{{ item.shop }}</a>
                  <p class="text-body-sm text-on-surface-variant">{{ item.service }} · {{ item.barber }} · ₹{{ item.price_rupees }}</p>
                  <p class="text-xs text-on-surface-variant">{{ item.date | date:'medium' }}</p>
                </div>
              </div>
              @if (item.rated) {
                <span class="rounded-full bg-surface-container px-3 py-1 text-label-sm text-primary">Rated ✓</span>
              }
            </div>
            @if (!item.rated) {
              <div class="grid gap-3 border-t border-outline pt-3">
                <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Star rating">
                  <span class="mr-1 text-body-sm font-semibold">Your rating</span>
                  @for (star of [1, 2, 3, 4, 5]; track star) {
                    <button type="button"
                      [attr.aria-label]="'Rate ' + star + ' out of 5 stars'"
                      [attr.aria-pressed]="(ratingStars()[item.public_token] || 5) >= star"
                      class="grid size-10 place-items-center rounded-xl border text-xl transition-colors"
                      [class]="(ratingStars()[item.public_token] || 5) >= star ? 'border-primary bg-accent text-on-accent' : 'border-outline bg-white text-outline-strong hover:text-primary'"
                      (click)="setStar(item.public_token, star)">★</button>
                  }
                </div>
                <textarea rows="2" class="w-full rounded-xl border border-outline p-2.5 text-body-sm"
                  aria-label="Optional visit feedback" placeholder="Share your feedback about the shop and service (optional)"
                  [ngModel]="ratingComments()[item.public_token] || ''"
                  (ngModelChange)="setComment(item.public_token, $event)"></textarea>
                <button type="button" class="button justify-self-start !bg-accent !text-on-accent" [disabled]="request.pending()" (click)="submitFeedback(item)">Submit rating &amp; feedback</button>
              </div>
            }
          </article>
        } @empty {
          @if (!request.pending()) { <p class="text-body-sm text-on-surface-variant">No completed visits yet.</p> }
        }
      </section>
    </main>
  `,
})
export class Activity {
  private readonly api = inject(ShopsService);
  protected readonly request = new RequestState();
  protected readonly queues = signal<QueueEntry[]>([]);
  protected readonly appointments = signal<Appointment[]>([]);
  protected readonly history = signal<VisitHistoryItem[]>([]);
  protected readonly notice = signal('');
  protected readonly ratingStars = signal<Record<string, number>>({});
  protected readonly ratingComments = signal<Record<string, string>>({});

  constructor() {
    const destroyRef = inject(DestroyRef);
    this.reload();
    const timer = setInterval(() => {
      if (this.queues().length || this.appointments().length) void this.load();
    }, 10000);
    const onFocus = () => { if (document.visibilityState !== 'hidden') void this.load(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    destroyRef.onDestroy(() => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    });
  }
  protected reload(): void { void this.request.run(() => this.load()); }
  protected cancel(token: string, kind: 'queue' | 'appointment'): void {
    void this.request.run(async () => { await this.api.cancelVisit(token, kind); await this.load(); });
  }
  protected setStar(token: string, stars: number): void {
    this.ratingStars.update(curr => ({ ...curr, [token]: stars }));
  }
  protected setComment(token: string, comment: string): void {
    this.ratingComments.update(curr => ({ ...curr, [token]: comment }));
  }
  protected submitFeedback(item: VisitHistoryItem): void {
    const stars = this.ratingStars()[item.public_token] || 5;
    const comment = (this.ratingComments()[item.public_token] || '').trim() || null;
    const payload = item.rating_type === 'queue'
      ? { queue_public_token: item.public_token, stars, comment, barber_stars: stars, barber_comment: comment }
      : { appointment_public_token: item.public_token, stars, comment, barber_stars: stars, barber_comment: comment };
    this.notice.set('');
    void this.request.run(async () => {
      await this.api.submitRating(payload);
      this.notice.set(`Thank you! Your ${stars}★ feedback for ${item.shop} has been saved.`);
      await this.load();
    });
  }
  private async load(): Promise<void> {
    const [queues, appointments, history] = await Promise.all([
      this.api.customerQueues(),
      this.api.customerAppointments(),
      this.api.customerHistory().catch(() => [] as VisitHistoryItem[]),
    ]);
    this.queues.set(queues);
    this.appointments.set(appointments);
    this.history.set(history);
  }
}
