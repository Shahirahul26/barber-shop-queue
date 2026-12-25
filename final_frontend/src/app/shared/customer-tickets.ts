import { DatePipe, TitleCasePipe } from '@angular/common';
import { Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Appointment, QueueEntry } from '../core/api/shop.models';

@Component({
  selector: 'app-customer-tickets',
  imports: [DatePipe, TitleCasePipe, RouterLink],
  template: `
    <div class="visit-tickets grid gap-4 md:grid-cols-2">
      @for (entry of queues(); track entry.id; let first = $first) {
        <article class="grid gap-4 rounded-[24px] border border-outline p-4 sm:p-6" [class]="first ? 'bg-primary text-white' : 'bg-white'">
          <div class="flex flex-wrap items-start gap-3">
            <span class="rounded-xl bg-accent px-3 py-2 font-mono text-mono-lg text-on-accent">{{ entry.token }}</span>
            <div class="min-w-0 flex-1">
              <a class="block font-title text-title-lg hover:underline" [routerLink]="['/customer/shops', entry.shop_id]">{{ entry.shop_name || shopNames()[entry.shop_id] || 'Shop' }}</a>
              <p class="text-body-sm opacity-85">{{ entry.service_name }} · {{ entry.barber_name || 'First available' }}</p>
              @if (entry.promo_code) {
                <p class="mt-1 inline-block rounded-full bg-accent/20 px-2.5 py-0.5 text-label-sm">Offer: {{ entry.promo_code }} (₹{{ entry.discount_rupees || 0 }} OFF)</p>
              }
            </div>
            <span class="rounded-full bg-surface-container px-3 py-1 text-label-sm text-primary">{{ entry.status | titlecase }}</span>
          </div>
          <div class="grid grid-cols-2 gap-3 border-t border-current/20 pt-3 text-body-sm">
            @if (entry.status === 'serving') {
              <span>In chair now</span><span>Being served</span>
            } @else {
              <span><b>{{ entry.people_ahead ?? 0 }}</b> {{ entry.ahead_label }}</span>
              <span>@if (entry.estimated_wait_minutes > 0) { <b>~{{ entry.estimated_wait_minutes }} min</b> wait } @else { Next up }</span>
            }
          </div>
          @if (entry.status === 'waiting' || entry.status === 'skipped') {
            <button type="button" class="justify-self-end rounded-xl border border-current/40 px-3 py-2 text-label-lg disabled:opacity-55" [disabled]="busy()" (click)="cancel.emit({ token: entry.public_token, kind: 'queue' })">Leave queue</button>
          }
        </article>
      }
      @for (entry of appointments(); track entry.id) {
        <article class="grid gap-4 rounded-[24px] border border-outline bg-white p-4 sm:p-6">
          <div class="flex flex-wrap items-start gap-3">
            <span class="rounded-xl bg-surface-container px-3 py-2 font-mono text-mono-lg text-primary">{{ entry.token }}</span>
            <div class="min-w-0 flex-1">
              <a class="block font-title text-title-lg hover:underline" [routerLink]="['/customer/shops', entry.shop_id]">{{ entry.shop_name || shopNames()[entry.shop_id] || 'Shop' }}</a>
              <p class="text-body-sm text-on-surface-variant">{{ entry.service_name }} · {{ entry.barber_name || 'First available' }} · {{ entry.status | titlecase }}</p>
              @if (entry.promo_code) {
                <p class="mt-1 inline-block rounded-full bg-surface-container px-2.5 py-0.5 text-label-sm text-primary">Offer: {{ entry.promo_code }} (₹{{ entry.discount_rupees || 0 }} OFF)</p>
              }
            </div>
          </div>
          <p class="border-t border-outline pt-3 text-body-sm">
            {{ entry.scheduled_at | date:'medium' }}
            @if (entry.total_duration_minutes) { · {{ entry.total_duration_minutes }} min }
          </p>
          @if (entry.status === 'booked' || entry.status === 'confirmed' || entry.status === 'queued') {
            <button type="button" class="button-outline justify-self-end" [disabled]="busy()" (click)="cancel.emit({ token: entry.public_token, kind: 'appointment' })">Cancel appointment</button>
          }
        </article>
      }
    </div>
  `,
})
export class CustomerTickets {
  readonly queues = input<QueueEntry[]>([]);
  readonly appointments = input<Appointment[]>([]);
  readonly shopNames = input<Record<number, string>>({});
  readonly busy = input(false);
  readonly cancel = output<{token: string; kind: 'queue' | 'appointment'}>();
}
