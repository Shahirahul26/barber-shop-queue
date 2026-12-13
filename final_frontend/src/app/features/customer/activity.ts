import { Component, DestroyRef, inject, signal } from '@angular/core';
import { Appointment, QueueEntry } from '../../core/api/shop.models';
import { ShopsService } from '../../core/api/shops.service';
import { CustomerHeader } from '../../shared/customer-header';
import { CustomerTickets } from '../../shared/customer-tickets';
import { RequestState } from '../../shared/request-state';
import { RequestFeedback } from '../../shared/request-feedback';

@Component({
  imports: [RequestFeedback, CustomerHeader, CustomerTickets],
  template: `
    <app-customer-header />
    <main class="border-b border-outline bg-surface-container py-gutter-lg sm:py-gutter-xl">
      <section class="wrap grid gap-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div><h1 class="font-headline text-headline-lg-mobile sm:text-headline-lg">Your live tickets</h1><p class="text-body-md text-on-surface-variant">Active queue tickets and appointments.</p></div>
          <button class="button-outline" (click)="reload()" [disabled]="request.pending()">Refresh</button>
        </div>
        <app-request-feedback [pending]="request.pending()" [error]="request.error()" />
        @if (queues().length || appointments().length) {
          <app-customer-tickets [busy]="request.pending()" [queues]="queues()" [appointments]="appointments()" (cancel)="cancel($event.token, $event.kind)" />
        } @else if (!request.pending() && !request.error()) { <p class="text-body-md">No active tickets yet.</p> }
      </section>
    </main>
  `,
})
export class Activity {
  private readonly api = inject(ShopsService);
  protected readonly request = new RequestState();
  protected readonly queues = signal<QueueEntry[]>([]);
  protected readonly appointments = signal<Appointment[]>([]);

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
  private async load(): Promise<void> {
    const [queues, appointments] = await Promise.all([this.api.customerQueues(), this.api.customerAppointments()]);
    this.queues.set(queues);
    this.appointments.set(appointments);
  }
}
