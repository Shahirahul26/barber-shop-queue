import { DatePipe, TitleCasePipe } from '@angular/common';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Appointment, AppointmentStatus, QueueAction, QueueEntry, Shop } from '../../core/api/shop.models';
import { ShopsService } from '../../core/api/shops.service';
import { canManageShop, StaffSession } from '../../core/auth/auth.models';
import { SessionService } from '../../core/auth/session.service';
import { ShopLinks } from './shop-links';
import { RequestState } from '../../shared/request-state';
import { RequestFeedback } from '../../shared/request-feedback';

type Tab = 'queue' | 'appointments' | 'walkIn';
const queueActions: Partial<Record<QueueEntry['status'], QueueAction[]>> = {
  waiting: ['start', 'skip', 'cancel'], serving: ['complete', 'cancel'], skipped: ['restore', 'cancel'],
};

@Component({ imports: [DatePipe, TitleCasePipe, ReactiveFormsModule, RequestFeedback, RouterLink, ShopLinks], templateUrl: './dashboard.html' })
export class Dashboard {
  private readonly api = inject(ShopsService);
  private readonly sessions = inject(SessionService);
  private readonly router = inject(Router);
  protected readonly staff = this.sessions.staff() as StaffSession;
  protected readonly shopId = this.sessions.effectiveShopId()!;
  protected readonly manage = canManageShop(this.staff);
  protected readonly barber = this.staff.role === 'barber';
  protected readonly request = new RequestState();
  protected readonly tab = signal<Tab>('queue');
  protected readonly shop = signal<Shop | null>(null);
  protected readonly queue = signal<QueueEntry[]>([]);
  protected readonly waiting = computed(() => this.queue().filter(entry => entry.status === 'waiting'));
  protected readonly inChair = computed(() => this.queue().filter(entry => entry.status === 'serving').length);
  protected readonly averageWait = computed(() => {
    const entries = this.waiting();
    return entries.length ? Math.round(entries.reduce((total, entry) => total + entry.estimated_wait_minutes, 0) / entries.length) : 0;
  });
  protected readonly appointments = signal<Appointment[]>([]);
  protected readonly appointmentCount = signal<number | null>(null);
  protected readonly notice = signal('');
  protected readonly assignment = signal<Record<number, number>>({});
  protected readonly walkInAttempted = signal(false);
  protected readonly queueForm = inject(FormBuilder).nonNullable.group({
    customer_name: ['', [Validators.required, Validators.pattern(/^(?=.{2,100}$).*\S.*$/)]],
    phone: ['', Validators.pattern(/^[0-9+ -]{10,20}$/)],
    email: ['', Validators.email],
    service_ids: [[] as number[]],
    package_ids: [[] as number[]],
    barber_id: [0],
  });
  constructor() {
    const view = inject(ActivatedRoute).snapshot.queryParamMap.get('view');
    this.select(view === 'appointments' ? 'appointments' : view === 'token' && !this.barber ? 'walkIn' : 'queue');
    const stopWatch = this.api.watchShop(this.shopId, () => { void this.reload(); });
    inject(DestroyRef).onDestroy(stopWatch);
  }

  protected select(tab: Tab): void {
    void this.request.run(async () => {
      this.tab.set(tab);
      this.notice.set('');
      await this.reload();
    });
  }

  protected signOut(): void {
    this.sessions.clear('staff');
    void this.router.navigate(['/staff']);
  }

  protected actions(entry: QueueEntry): QueueAction[] {
    const actions = queueActions[entry.status] ?? [];
    return this.barber ? actions.filter(action => action === 'start' || action === 'complete') : actions;
  }

  protected assign(id: number, event: Event): void {
    const select = event.target as HTMLSelectElement;
    this.assignment.update(current => ({ ...current, [id]: Number(select.value) }));
  }

  protected updateQueue(entry: QueueEntry, action: QueueAction): void {
    void this.request.run(async () => {
      const assigned = this.assignment()[entry.id];
      await this.api.queueAction(entry.id, action, action === 'start' ? assigned || entry.barber_id || undefined : undefined);
      await this.reload();
    });
  }

  protected status(entry: Appointment, status: AppointmentStatus): void {
    void this.request.run(async () => {
      await this.api.appointmentAction(entry.id, status);
      await this.reload();
    });
  }

  protected toggleWalkInSelection(kind: 'service_ids' | 'package_ids', id: number): void {
    const control = this.queueForm.controls[kind];
    const selected = control.value;
    control.setValue(selected.includes(id) ? selected.filter(value => value !== id) : [...selected, id]);
  }

  protected walkIn(): void {
    if (this.barber || this.shop()?.queue_paused) return;
    this.walkInAttempted.set(true);
    this.queueForm.markAllAsTouched();
    const value = this.queueForm.getRawValue();
    const name = value.customer_name.trim();
    if (this.queueForm.invalid || name.length < 2 || (!value.service_ids.length && !value.package_ids.length)) return;
    void this.request.run(async () => {
      const entry = await this.api.walkIn(this.shopId, {
        customer_name: name, phone: value.phone.trim() || null, email: value.email.trim() || null,
        service_ids: value.service_ids, package_ids: value.package_ids, barber_id: value.barber_id || null,
      });
      this.queueForm.reset();
      this.walkInAttempted.set(false);
      this.notice.set('Walk-in added. Token ' + entry.token + '.');
      await this.reload();
    });
  }

  protected pause(paused: boolean): void {
    void this.request.run(async () => this.shop.set(await this.api.pauseQueue(this.shopId, paused)));
  }

  protected pauseAppointments(enabled: boolean): void {
    void this.request.run(async () => this.shop.set(await this.api.pauseAppointments(this.shopId, enabled)));
  }

  private async reload(): Promise<void> {
    const tab = this.tab();
    const loadAppointments = this.api.staffAppointments(this.shopId).then(items => {
      this.appointments.set(items);
      this.appointmentCount.set(items.length);
    }).catch((error: unknown) => {
      this.appointmentCount.set(null);
      if (tab === 'appointments') throw error;
    });
    await Promise.all([
      loadAppointments,
      this.api.shop(this.shopId).then(shop => this.shop.set(shop)),
      tab === 'queue' ? this.api.staffQueue(this.shopId).then(queue => this.queue.set(queue)) : undefined,
    ]);
  }
}
