import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Appointment, QueueEntry, Shop } from '../../core/api/shop.models';
import { SavedShopsService } from '../../core/api/saved-shops.service';
import { ShopsService } from '../../core/api/shops.service';
import { SessionService } from '../../core/auth/session.service';
import { CustomerHeader } from '../../shared/customer-header';
import { RequestState } from '../../shared/request-state';
import { RequestFeedback } from '../../shared/request-feedback';

@Component({
  imports: [ReactiveFormsModule, RouterLink, RequestFeedback, CustomerHeader],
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
  private readonly shops = signal<Shop[]>([]);
  protected readonly queues = signal<QueueEntry[]>([]);
  protected readonly appointments = signal<Appointment[]>([]);
  protected readonly visitedShopIds = signal<number[]>([]);
  protected readonly nearbyOnly = signal(false);
  protected readonly categories = [
    { value: 'all', label: 'All', icon: 'storefront' },
    { value: 'women', label: "Ladies’ Parlour", icon: 'spa' },
    { value: 'unisex', label: 'Unisex Salon', icon: 'face_retouching_natural' },
    { value: 'men', label: "Men’s Barber", icon: 'content_cut' },
  ];
  protected readonly category = signal('all');
  protected readonly shopNames = computed(() => Object.fromEntries(this.shops().map(shop => [shop.id, shop.name])));
  protected readonly visible = computed(() => {
    const needle = this.query().trim().toLowerCase();
    const visitedOrder = new Map(this.visitedShopIds().map((id, idx) => [id, idx]));
    const filtered = this.shops().filter(shop =>
      (this.category() === 'all' || this.category() === shop.gender_type) &&
      [shop.name, shop.address, ...shop.services.map(service => service.name)].join(' ').toLowerCase().includes(needle));
    return [...filtered].sort((a, b) => {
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
      this.showAll();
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

  protected nearby(): void {
    void this.request.run(async () => {
      if (!isSecureContext || !navigator.geolocation) throw new Error('Location access requires HTTPS or localhost.');
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, () => reject(new Error('Location is unavailable. Search by shop or area instead.')), { timeout: 10000 });
      });
      this.shops.set(await this.api.nearby(position.coords.latitude, position.coords.longitude));
      this.nearbyOnly.set(true);
    });
  }

  protected showAll(): void {
    void this.request.run(async () => {
      this.shops.set(await this.api.list());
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
