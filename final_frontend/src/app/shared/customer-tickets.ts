import { DatePipe, TitleCasePipe } from '@angular/common';
import { Component, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Appointment, QueueEntry, Service, ServicePackage } from '../core/api/shop.models';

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
          <div class="flex flex-wrap justify-end gap-2">
            @if (canEditServices() && (entry.status === 'waiting' || entry.status === 'serving' || entry.status === 'skipped')) {
              <button type="button" class="rounded-xl border border-current/40 px-3 py-2 text-label-lg disabled:opacity-55" [disabled]="busy()" (click)="toggleEditor('queue', entry)">
                {{ editing()?.kind === 'queue' && editing()?.token === entry.public_token ? 'Close' : '+ Add services' }}
              </button>
            }
            @if (entry.status === 'waiting' || entry.status === 'skipped') {
              <button type="button" class="rounded-xl border border-current/40 px-3 py-2 text-label-lg disabled:opacity-55" [disabled]="busy()" (click)="cancel.emit({ token: entry.public_token, kind: 'queue' })">Leave queue</button>
            }
          </div>
          @if (editing(); as edit) {
            @if (edit.kind === 'queue' && edit.token === entry.public_token) {
              <div class="grid gap-2 rounded-xl border border-current/25 bg-white p-3 text-primary">
                <p class="text-label-md font-semibold">Add or update services</p>
                <div class="grid gap-1.5">
                  @for (s of services(); track s.id) {
                    @if (s.is_active) {
                      <label class="flex items-center gap-2 rounded-lg border border-outline p-2 text-body-sm">
                        <input type="checkbox" class="h-4 w-4" [checked]="edit.service_ids.includes(s.id)" (change)="toggleId('service_ids', s.id)">
                        <span class="flex-1">{{ s.name }} ({{ s.duration_minutes }}m)</span>
                      </label>
                    }
                  }
                  @for (p of packages(); track p.id) {
                    @if (p.is_active) {
                      <label class="flex items-center gap-2 rounded-lg border border-outline p-2 text-body-sm">
                        <input type="checkbox" class="h-4 w-4" [checked]="edit.package_ids.includes(p.id)" (change)="toggleId('package_ids', p.id)">
                        <span class="flex-1">📦 {{ p.name }} ({{ p.total_duration_minutes }}m)</span>
                      </label>
                    }
                  }
                </div>
                <div class="flex flex-wrap gap-2">
                  <button type="button" class="button !bg-accent !text-on-accent" [disabled]="busy() || (!edit.service_ids.length && !edit.package_ids.length)" (click)="saveEdit()">Save services</button>
                  <button type="button" class="button-outline" [disabled]="busy()" (click)="editing.set(null)">Cancel</button>
                </div>
              </div>
            }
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
          <div class="flex flex-wrap justify-end gap-2">
            @if (canEditServices() && (entry.status === 'booked' || entry.status === 'confirmed' || entry.status === 'queued' || entry.status === 'serving')) {
              <button type="button" class="button-outline" [disabled]="busy()" (click)="toggleEditor('appointment', entry)">
                {{ editing()?.kind === 'appointment' && editing()?.token === entry.public_token ? 'Close' : '+ Add services' }}
              </button>
            }
            @if (entry.status === 'booked' || entry.status === 'confirmed' || entry.status === 'queued') {
              <button type="button" class="button-outline" [disabled]="busy()" (click)="cancel.emit({ token: entry.public_token, kind: 'appointment' })">Cancel appointment</button>
            }
          </div>
          @if (editing(); as edit) {
            @if (edit.kind === 'appointment' && edit.token === entry.public_token) {
              <div class="grid gap-2 rounded-xl border border-primary/25 bg-surface-container-low p-3 text-primary">
                <p class="text-label-md font-semibold">Add or update services</p>
                <div class="grid gap-1.5">
                  @for (s of services(); track s.id) {
                    @if (s.is_active) {
                      <label class="flex items-center gap-2 rounded-lg border border-outline bg-white p-2 text-body-sm">
                        <input type="checkbox" class="h-4 w-4" [checked]="edit.service_ids.includes(s.id)" (change)="toggleId('service_ids', s.id)">
                        <span class="flex-1">{{ s.name }} ({{ s.duration_minutes }}m)</span>
                        <span class="font-semibold">₹{{ s.price_rupees }}</span>
                      </label>
                    }
                  }
                  @for (p of packages(); track p.id) {
                    @if (p.is_active) {
                      <label class="flex items-center gap-2 rounded-lg border border-outline bg-white p-2 text-body-sm">
                        <input type="checkbox" class="h-4 w-4" [checked]="edit.package_ids.includes(p.id)" (change)="toggleId('package_ids', p.id)">
                        <span class="flex-1">📦 {{ p.name }} ({{ p.total_duration_minutes }}m)</span>
                        <span class="font-semibold">₹{{ p.offer_price_rupees }}</span>
                      </label>
                    }
                  }
                </div>
                <div class="flex flex-wrap gap-2">
                  <button type="button" class="button !bg-accent !text-on-accent" [disabled]="busy() || (!edit.service_ids.length && !edit.package_ids.length)" (click)="saveEdit()">Save services</button>
                  <button type="button" class="button-outline" [disabled]="busy()" (click)="editing.set(null)">Cancel</button>
                </div>
              </div>
            }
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
  readonly services = input<Service[]>([]);
  readonly packages = input<ServicePackage[]>([]);
  readonly busy = input(false);
  readonly cancel = output<{token: string; kind: 'queue' | 'appointment'}>();
  readonly updateServices = output<{token: string; kind: 'queue' | 'appointment'; service_ids: number[]; package_ids: number[]}>();

  protected readonly editing = signal<{ kind: 'queue' | 'appointment'; token: string; service_ids: number[]; package_ids: number[] } | null>(null);

  protected canEditServices(): boolean {
    return this.services().length > 0 || this.packages().length > 0;
  }

  protected toggleEditor(kind: 'queue' | 'appointment', entry: QueueEntry | Appointment): void {
    const cur = this.editing();
    if (cur && cur.kind === kind && cur.token === entry.public_token) {
      this.editing.set(null);
      return;
    }
    this.editing.set({
      kind,
      token: entry.public_token,
      service_ids: [...(entry.service_ids ?? [])],
      package_ids: [...(entry.package_ids ?? [])],
    });
  }

  protected toggleId(field: 'service_ids' | 'package_ids', id: number): void {
    this.editing.update(cur => {
      if (!cur) return null;
      const list = cur[field];
      return { ...cur, [field]: list.includes(id) ? list.filter(x => x !== id) : [...list, id] };
    });
  }

  protected saveEdit(): void {
    const cur = this.editing();
    if (!cur || (!cur.service_ids.length && !cur.package_ids.length)) return;
    this.updateServices.emit({ token: cur.token, kind: cur.kind, service_ids: cur.service_ids, package_ids: cur.package_ids });
    this.editing.set(null);
  }
}
