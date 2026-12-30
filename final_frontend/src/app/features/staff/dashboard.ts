import { DatePipe, TitleCasePipe } from '@angular/common';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Appointment, AppointmentStatus, QueueAction, QueueEntry, Shop, ShopCancelQuota } from '../../core/api/shop.models';
import { ShopSocketEvent, ShopsService } from '../../core/api/shops.service';
import { canManageShop, StaffSession } from '../../core/auth/auth.models';
import { SessionService } from '../../core/auth/session.service';
import { ShopRail, ShopTab as Tab } from './shop-rail';
import { RequestState } from '../../shared/request-state';
import { RequestFeedback } from '../../shared/request-feedback';

const queueActions: Partial<Record<QueueEntry['status'], QueueAction[]>> = {
  waiting: ['start', 'skip', 'cancel'], serving: ['complete', 'cancel'], skipped: ['restore', 'cancel'],
};

@Component({ imports: [DatePipe, TitleCasePipe, ReactiveFormsModule, RequestFeedback, ShopRail], templateUrl: './dashboard.html' })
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
  protected readonly cancelQuota = signal<ShopCancelQuota | null>(null);
  protected readonly notice = signal('');
  protected readonly liveAlert = signal<{ kind: 'queue' | 'appointment'; text: string } | null>(null);
  protected readonly soundMuted = signal(false);
  protected readonly pushEnabled = signal(typeof Notification !== 'undefined' && Notification.permission === 'granted');
  protected readonly assignment = signal<Record<number, number>>({});
  protected readonly walkInAttempted = signal(false);
  protected readonly walkInCatalogTab = signal<'services' | 'packages'>('services');
  protected readonly editingVisit = signal<{ kind: 'queue' | 'appointment'; id: number; service_ids: number[]; package_ids: number[] } | null>(null);
  protected readonly activeServices = computed(() => (this.shop()?.services ?? []).filter(service => service.is_active));
  protected readonly activePackages = computed(() => (this.shop()?.packages ?? []).filter(item => item.is_active));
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
    const stopWatch = this.api.watchShop(this.shopId, (event) => {
      this.handleSocketEvent(event);
      void this.reload();
    });
    inject(DestroyRef).onDestroy(stopWatch);
  }

  private handleSocketEvent(event?: ShopSocketEvent): void {
    if (!event || (event.type !== 'new_queue_entry' && event.type !== 'new_appointment')) return;
    if (this.barber && event.barber_id && event.barber_id !== this.staff.barberId) return;
    if (event.type === 'new_queue_entry') {
      this.liveAlert.set({ kind: 'queue', text: `New Queue Token ${event.token || ''} · ${event.customer_name || 'Customer'} (${event.service_name || 'Service'})` });
    } else {
      this.liveAlert.set({ kind: 'appointment', text: `New Appointment ${event.token || ''} · ${event.customer_name || 'Customer'} (${event.service_name || 'Service'}${event.scheduled_label ? ' · ' + event.scheduled_label : ''})` });
    }
    if (!this.soundMuted()) this.playChime();
  }

  protected toggleSound(): void {
    const nextMuted = !this.soundMuted();
    this.soundMuted.set(nextMuted);
    if (!nextMuted) this.playChime();
  }

  private playChime(): void {
    try {
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate?.([180, 80, 180]);
      }
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') void ctx.resume();
      const compressor = ctx.createDynamicsCompressor();
      compressor.connect(ctx.destination);
      const now = ctx.currentTime;
      [987.77, 1318.51, 1567.98].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const start = now + idx * 0.14;
        osc.type = 'triangle';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(0.85, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.42);
        osc.connect(gain);
        gain.connect(compressor);
        osc.start(start);
        osc.stop(start + 0.44);
      });
    } catch {}
  }

  protected async enablePushAlerts(): Promise<void> {
    if (typeof Notification === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      this.notice.set('Browser push alerts are not supported on this device. In-app sound alerts remain active.');
      return;
    }
    void this.request.run(async () => {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        this.notice.set('Notification permission was not granted.');
        return;
      }
      const vapid = await this.api.vapidPublicKey();
      if (!vapid.enabled || !vapid.public_key) {
        this.pushEnabled.set(true);
        this.notice.set('In-app sound alerts enabled! (Configure VAPID keys on server for background push.)');
        return;
      }
      const reg = await navigator.serviceWorker.register('/static/sw.js');
      await navigator.serviceWorker.ready;
      const padding = '='.repeat((4 - (vapid.public_key.length % 4)) % 4);
      const base64 = (vapid.public_key + padding).replace(/-/g, '+').replace(/_/g, '/');
      const raw = atob(base64);
      const appServerKey = Uint8Array.from(raw, ch => ch.charCodeAt(0));
      const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appServerKey }));
      const json = sub.toJSON();
      if (json.endpoint && json.keys?.['p256dh'] && json.keys?.['auth']) {
        await this.api.subscribeStaffPush(this.shopId, { endpoint: json.endpoint, p256dh: json.keys['p256dh'], auth: json.keys['auth'] });
      }
      this.pushEnabled.set(true);
      this.notice.set('Instant push & sound alerts enabled for this device.');
    });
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

  protected openServiceEditor(kind: 'queue' | 'appointment', entry: QueueEntry | Appointment): void {
    const cur = this.editingVisit();
    if (cur && cur.kind === kind && cur.id === entry.id) {
      this.editingVisit.set(null);
      return;
    }
    this.editingVisit.set({
      kind,
      id: entry.id,
      service_ids: [...(entry.service_ids ?? [])],
      package_ids: [...(entry.package_ids ?? [])],
    });
  }

  protected toggleEditService(kind: 'service_ids' | 'package_ids', id: number): void {
    this.editingVisit.update(cur => {
      if (!cur) return null;
      const list = cur[kind];
      return { ...cur, [kind]: list.includes(id) ? list.filter(x => x !== id) : [...list, id] };
    });
  }

  protected saveEditedServices(): void {
    const cur = this.editingVisit();
    if (!cur || (!cur.service_ids.length && !cur.package_ids.length)) {
      this.request.error.set('Select at least one service or package.');
      return;
    }
    this.notice.set('');
    void this.request.run(async () => {
      if (cur.kind === 'queue') {
        await this.api.updateQueueServices(cur.id, cur.service_ids, cur.package_ids);
      } else {
        await this.api.updateAppointmentServices(cur.id, cur.service_ids, cur.package_ids);
      }
      this.editingVisit.set(null);
      this.notice.set('Services updated and synced.');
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
      this.walkInCatalogTab.set('services');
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
    const loadQuota = this.api.shopCancelQuota(this.shopId).then(q => this.cancelQuota.set(q)).catch(() => {});
    await Promise.all([
      loadAppointments,
      loadQuota,
      this.api.shop(this.shopId).then(shop => this.shop.set(shop)),
      tab === 'queue' ? this.api.staffQueue(this.shopId).then(queue => this.queue.set(queue)) : undefined,
    ]);
  }
}
