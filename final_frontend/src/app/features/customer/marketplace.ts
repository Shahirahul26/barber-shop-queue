import { DatePipe } from '@angular/common';
import { deviceLocation } from '../../shared/device-location';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Appointment, QueueEntry, Shop } from '../../core/api/shop.models';
import { SavedShopsService } from '../../core/api/saved-shops.service';
import { ShopsService } from '../../core/api/shops.service';
import { SessionService } from '../../core/auth/session.service';
import { CustomerHeader } from '../../shared/customer-header';
import { CustomerTickets } from '../../shared/customer-tickets';
import { RequestState } from '../../shared/request-state';
import { RequestFeedback } from '../../shared/request-feedback';
import { Time12hPipe } from '../../shared/time-12h.pipe';

@Component({
  imports: [DatePipe, ReactiveFormsModule, RouterLink, RequestFeedback, CustomerHeader, CustomerTickets, Time12hPipe],
  templateUrl: './marketplace.html',
})
export class Marketplace {
  protected readonly saved = inject(SavedShopsService);
  private readonly api = inject(ShopsService);
  protected readonly session = inject(SessionService).customer;
  protected readonly request = new RequestState();
  protected readonly tickets = new RequestState();
  protected readonly search = new FormControl('', { nonNullable: true });
  private readonly query = toSignal(this.search.valueChanges, { initialValue: '' });
  private readonly allShops = signal<Shop[]>([]);
  private readonly nearbyShops = signal<Shop[]>([]);
  protected readonly queues = signal<QueueEntry[]>([]);
  protected readonly appointments = signal<Appointment[]>([]);
  protected readonly visitedShopIds = signal<number[]>([]);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly location = new RequestState();
  protected readonly nearbyOnly = signal(false);
  protected readonly showMyVisits = signal(true);
  private manualAllSelected = false;
  protected readonly activeQueues = computed(() =>
    this.queues().filter(q => q.status === 'waiting' || q.status === 'serving' || q.status === 'skipped'));
  protected readonly activeAppointments = computed(() =>
    this.appointments().filter(a => a.status === 'booked' || a.status === 'confirmed' || a.status === 'queued' || a.status === 'serving'));
  protected readonly activeTicketCount = computed(() => this.activeQueues().length + this.activeAppointments().length);
  protected readonly activeTicketShopIds = computed(() => new Set<number>([
    ...this.activeQueues().map(q => q.shop_id),
    ...this.activeAppointments().map(a => a.shop_id),
  ]));
  protected readonly activeTicketsByShop = computed(() => {
    const map: Record<number, { queues: QueueEntry[]; appointments: Appointment[] }> = {};
    for (const q of this.activeQueues()) {
      (map[q.shop_id] ??= { queues: [], appointments: [] }).queues.push(q);
    }
    for (const a of this.activeAppointments()) {
      (map[a.shop_id] ??= { queues: [], appointments: [] }).appointments.push(a);
    }
    return map;
  });
  private readonly shops = computed(() => {
    if (!this.nearbyOnly()) return this.allShops();
    const nearby = this.nearbyShops();
    const nearbyIds = new Set(nearby.map(s => s.id));
    const bookedFar = this.allShops().filter(s => this.activeTicketShopIds().has(s.id) && !nearbyIds.has(s.id));
    return [...bookedFar, ...nearby];
  });
  protected readonly categories = [
    { value: 'all', label: 'All', shortLabel: 'All' },
    { value: 'women', label: "Ladies’ Parlour", shortLabel: 'Women' },
    { value: 'unisex', label: 'Unisex Salon', shortLabel: 'Unisex' },
    { value: 'men', label: "Men’s Barber", shortLabel: 'Men' },
  ];
  protected readonly category = signal('all');
  protected readonly shopNames = computed(() => Object.fromEntries(
    (this.allShops().length ? this.allShops() : this.shops()).map(shop => [shop.id, shop.name]),
  ));
  protected readonly visible = computed(() => {
    const needle = this.query().trim().toLowerCase();
    const activeIds = this.activeTicketShopIds();
    const visitedOrder = new Map(this.visitedShopIds().map((id, idx) => [id, idx]));
    const filtered = this.shops().filter(shop =>
      (this.category() === 'all' || this.category() === shop.gender_type) &&
      [shop.name, shop.address, ...shop.services.map(service => service.name)].join(' ').toLowerCase().includes(needle));
    return [...filtered].sort((a, b) => {
      const aActive = activeIds.has(a.id) ? 0 : 1;
      const bActive = activeIds.has(b.id) ? 0 : 1;
      if (aActive !== bActive) return aActive - bActive;
      const aRank = visitedOrder.has(a.id) ? visitedOrder.get(a.id)! : Number.MAX_SAFE_INTEGER;
      const bRank = visitedOrder.has(b.id) ? visitedOrder.get(b.id)! : Number.MAX_SAFE_INTEGER;
      return aRank - bRank;
    });
  });

  constructor() {
    const route = inject(ActivatedRoute);
    const router = inject(Router);
    const shop = route.snapshot.queryParamMap.get('shop');
    const auth = route.snapshot.queryParamMap.get('auth');
    if (auth === 'signup' || auth === 'signin') {
      void router.navigate(['/customer/auth'], { queryParams: { auth, shop }, replaceUrl: true });
    } else if (shop && /^[0-9]+$/.test(shop)) {
      void router.navigate(['/customer/shops', shop], { replaceUrl: true });
    } else {
      this.loadInitialShops();
      if (this.session()) {
        this.refreshTickets();
        void this.api.customerHistory().then(items => {
          const orderedIds: number[] = [];
          for (const item of items) {
            if (!orderedIds.includes(item.shop_id)) orderedIds.push(item.shop_id);
          }
          this.visitedShopIds.set(orderedIds);
        }).catch(() => {});
        const destroyRef = inject(DestroyRef);
        const timer = setInterval(() => {
          if (this.session() && (this.queues().length || this.appointments().length)) void this.loadTickets();
        }, 10000);
        const onFocus = () => { if (document.visibilityState !== 'hidden' && this.session()) void this.loadTickets(); };
        window.addEventListener('focus', onFocus);
        document.addEventListener('visibilitychange', onFocus);
        destroyRef.onDestroy(() => {
          clearInterval(timer);
          window.removeEventListener('focus', onFocus);
          document.removeEventListener('visibilitychange', onFocus);
        });
      }
    }
  }

  protected image(shop: Shop): string {
    if (shop.photo_url) return shop.photo_url;
    const file = shop.gender_type === 'women' ? 'parlour_styling.jpg' :
      shop.gender_type === 'men' ? 'barber_grooming.jpg' : 'hero_salon_editorial.jpg';
    return '/stitch/home/' + file;
  }

  protected categoryLabel(shop: Shop): string {
    return this.categories.find(category => category.value === shop.gender_type)?.label ?? 'Salon';
  }

  protected directions(shop: Shop): string {
    return 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(shop.address);
  }

  protected selectCategory(value: string): void {
    this.category.set(value);
  }

  protected toggleMyVisits(): void {
    const next = !this.showMyVisits();
    this.showMyVisits.set(next);
    if (next) this.refreshTickets();
  }

  private loadInitialShops(): void {
    this.manualAllSelected = false;
    this.location.error.set('');
    void this.request.run(async () => {
      this.allShops.set(await this.api.list());
    });
    this.autoDetectNearby();
  }

  private autoDetectNearby(): void {
    if (!window.isSecureContext || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      pos => {
        if (this.destroyRef.destroyed || this.manualAllSelected) return;
        void this.api.nearby(pos.coords.latitude, pos.coords.longitude)
          .then(shops => {
            if (this.destroyRef.destroyed || this.manualAllSelected) return;
            this.request.error.set('');
            this.nearbyShops.set(shops);
            this.nearbyOnly.set(true);
          })
          .catch(() => {
            // Fall back silently to all shops if nearby lookup fails.
          });
      },
      () => {
        // Location denied or unavailable — keep showing all shops silently.
      },
      { enableHighAccuracy: false, maximumAge: 60000, timeout: 10000 },
    );
  }

  protected nearby(): void {
    this.manualAllSelected = false;
    void this.location.run(async () => {
      const coords = await deviceLocation('nearby');
      if (this.destroyRef.destroyed) return;
      const shops = await this.api.nearby(coords.latitude, coords.longitude);
      this.request.error.set('');
      this.nearbyShops.set(shops);
      this.nearbyOnly.set(true);
    });
  }

  protected showAll(): void {
    this.manualAllSelected = true;
    this.location.error.set('');
    void this.request.run(async () => {
      this.allShops.set(await this.api.list());
      this.nearbyOnly.set(false);
    });
  }

  protected cancel({token, kind}: {token: string; kind: 'queue' | 'appointment'}): void {
    void this.tickets.run(async () => { await this.api.cancelVisit(token, kind); await this.loadTickets(); });
  }

  protected refreshTickets(): void { void this.tickets.run(() => this.loadTickets()); }
  private async loadTickets(): Promise<void> {
    const [queues, appointments] = await Promise.all([this.api.customerQueues(), this.api.customerAppointments()]);
    this.queues.set(queues);
    this.appointments.set(appointments);
  }
}
