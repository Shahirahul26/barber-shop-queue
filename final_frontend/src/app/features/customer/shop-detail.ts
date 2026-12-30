import { DatePipe } from '@angular/common';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { PublicOffer, Shop, ShopRatingsResponse, Slot, VisitHistoryItem, VisitSelection } from '../../core/api/shop.models';
import { ShopsService } from '../../core/api/shops.service';
import { SessionService } from '../../core/auth/session.service';
import { CustomerHeader } from '../../shared/customer-header';
import { CustomerTickets } from '../../shared/customer-tickets';
import { QuickCustomerAuth } from '../../shared/quick-customer-auth';
import { Appointment, QueueEntry } from '../../core/api/shop.models';
import { RequestState } from '../../shared/request-state';
import { RequestFeedback } from '../../shared/request-feedback';
import { Time12hPipe } from '../../shared/time-12h.pipe';

@Component({ imports: [DatePipe, FormsModule, ReactiveFormsModule, RouterLink, RequestFeedback, CustomerHeader, CustomerTickets, QuickCustomerAuth, Time12hPipe], templateUrl: './shop-detail.html', styleUrl: './shop-detail.css' })
export class ShopDetail {
  private readonly api = inject(ShopsService);
  private readonly sessions = inject(SessionService);
  protected readonly customer = computed(() => {
    const session = this.sessions.customer();
    return session?.kind === 'customer' ? session.profile : null;
  });
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  protected shopId = Number(this.route.snapshot.paramMap.get('id'));
  private stopWatch?: () => void;
  protected readonly load = new RequestState();
  protected readonly action = new RequestState();
  protected readonly shop = signal<Shop | null>(null);
  protected readonly closedDates = computed(() => this.shop()?.closed_dates ?? []);
  protected readonly selectedClosedDate = signal<string>('');
  protected readonly closedDateInfo = computed(() => {
    const selected = this.selectedClosedDate();
    return this.closedDates().find(cd => cd.closed_date === selected) ?? null;
  });
  protected readonly offers = signal<PublicOffer[]>([]);
  protected readonly shopRatings = signal<ShopRatingsResponse | null>(null);
  protected readonly unratedVisits = signal<VisitHistoryItem[]>([]);
  protected readonly ratingStars = signal<Record<string, number>>({});
  protected readonly ratingComments = signal<Record<string, string>>({});
  protected readonly flyerIndex = signal(0);
  protected readonly flyerPaused = signal(false);
  protected readonly activeOffer = computed(() => {
    const list = this.offers();
    if (!list.length) return null;
    return list[this.flyerIndex() % list.length];
  });
  protected readonly shopNames = computed(() => { const shop = this.shop(); return shop ? { [shop.id]: shop.name } : {}; });
  protected readonly slots = signal<Slot[] | null>(null);
  protected readonly notice = signal('');
  protected readonly mode = signal<'queue' | 'appointment'>(this.route.snapshot.queryParamMap.get('mode') === 'queue' ? 'queue' : 'appointment');
  protected readonly forOther = signal(false);
  protected readonly queue = signal<QueueEntry[]>([]);
  protected readonly appointments = signal<Appointment[]>([]);
  protected readonly ticketRequest = new RequestState();
  protected readonly selectionKeys = signal<string[]>([]);
  protected readonly showQuickAuth = signal(false);
  protected readonly catalogTab = signal<'services' | 'packages'>('services');
  protected readonly menuSearch = signal('');
  protected readonly activeServices = computed(() => {
    const q = this.menuSearch().trim().toLowerCase();
    return (this.shop()?.services ?? []).filter(service => service.is_active && (!q || service.name.toLowerCase().includes(q) || (service.description ?? '').toLowerCase().includes(q)));
  });
  protected readonly activePackages = computed(() => {
    const q = this.menuSearch().trim().toLowerCase();
    return (this.shop()?.packages ?? []).filter(item => item.is_active && (!q || item.name.toLowerCase().includes(q) || (item.items ?? []).some(s => s.name.toLowerCase().includes(q))));
  });
  protected readonly menu = computed(() => [
    ...(this.shop()?.services ?? []).filter(s => s.is_active).map(s => ({ key: 'service:' + s.id, name: s.name, price: s.price_rupees, minutes: s.duration_minutes })),
    ...(this.shop()?.packages ?? []).filter(p => p.is_active).map(p => ({ key: 'package:' + p.id, name: p.name, price: p.offer_price_rupees, minutes: p.total_duration_minutes })),
  ]);
  protected readonly selected = computed(() => {
    const keys = new Set(this.selectionKeys());
    return this.menu().filter(item => keys.has(item.key));
  });
  protected readonly subtotal = computed(() => this.selected().reduce((sum, item) => sum + item.price, 0));
  protected readonly duration = computed(() => this.selected().reduce((sum, item) => sum + item.minutes, 0));
  protected readonly selectedServiceCount = computed(() => this.selectionKeys().filter(key => key.startsWith('service:')).length);
  protected readonly selectedPackageCount = computed(() => this.selectionKeys().filter(key => key.startsWith('package:')).length);
  protected readonly todayDate = new Date().toLocaleDateString('en-CA');
  private slotRequestSeq = 0;
  protected readonly form = inject(FormBuilder).nonNullable.group({
    name: [this.customer()?.name ?? '', [Validators.required, Validators.minLength(2)]],
    phone: [this.customer()?.phone ?? ''],
    age: [0], barber: [0], date: [this.todayDate], slot: [''], promo: [''],
  });

  constructor() {
    this.selectedClosedDate.set(this.todayDate);
    this.form.controls.date.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(val => {
      this.selectedClosedDate.set(val || '');
    });
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      const nextId = Number(params.get('id'));
      if (!nextId) return;
      this.shopId = nextId;
      this.selectionKeys.set([]);
      this.menuSearch.set('');
      this.queue.set([]);
      this.appointments.set([]);
      this.offers.set([]);
      this.slots.set(null);
      this.notice.set('');
      this.catalogTab.set('services');
      this.loadShopAndTickets();
      this.stopWatch?.();
      this.stopWatch = this.api.watchShop(nextId, () => {
        void this.api.shop(nextId).then(shop => this.shop.set(shop));
        void this.api.shopOffers(nextId).then(offers => this.offers.set(offers)).catch(() => {});
        if (this.customer()) this.refreshTickets();
      });
    });
    const onFocus = () => {
      if (document.visibilityState === 'hidden') return;
      void this.api.shop(this.shopId).then(shop => this.shop.set(shop));
      if (this.customer()) this.refreshTickets();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    const timer = setInterval(() => {
      if (!this.flyerPaused() && this.offers().length > 1) {
        this.flyerIndex.update(i => (i + 1) % this.offers().length);
      }
    }, 4000);
    this.destroyRef.onDestroy(() => {
      clearInterval(timer);
      this.stopWatch?.();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    });
  }

  private loadShopAndTickets(): void {
    const targetShopId = this.shopId;
    void this.load.run(async () => {
      const [shop, offers, ratings] = await Promise.all([
        this.api.shop(targetShopId),
        this.api.shopOffers(targetShopId).catch(() => [] as PublicOffer[]),
        this.api.shopRatings(targetShopId).catch(() => null),
      ]);
      if (this.shopId !== targetShopId) return;
      this.shop.set(shop);
      if (!shop.appointments_enabled && this.mode() === 'appointment') {
        this.mode.set('queue');
      }
      this.offers.set(offers);
      this.shopRatings.set(ratings);
    });
    if (this.customer()) {
      this.refreshTickets();
      void this.loadUnratedVisits(targetShopId);
    }
  }

  private async loadUnratedVisits(targetShopId: number): Promise<void> {
    const items = await this.api.customerHistory().catch(() => [] as VisitHistoryItem[]);
    if (this.shopId !== targetShopId) return;
    this.unratedVisits.set(items.filter(item => item.shop_id === targetShopId && !item.rated));
  }

  protected setVisitStar(token: string, stars: number): void {
    this.ratingStars.update(curr => ({ ...curr, [token]: stars }));
  }

  protected setVisitComment(token: string, comment: string): void {
    this.ratingComments.update(curr => ({ ...curr, [token]: comment }));
  }

  protected submitVisitFeedback(item: VisitHistoryItem): void {
    const stars = this.ratingStars()[item.public_token] || 5;
    const comment = (this.ratingComments()[item.public_token] || '').trim() || null;
    const payload = item.rating_type === 'queue'
      ? { queue_public_token: item.public_token, stars, comment, barber_stars: stars, barber_comment: comment }
      : { appointment_public_token: item.public_token, stars, comment, barber_stars: stars, barber_comment: comment };
    void this.ticketRequest.run(async () => {
      await this.api.submitRating(payload);
      this.notice.set(`Thank you! Your ${stars}★ feedback has been submitted.`);
      await Promise.all([
        this.loadUnratedVisits(this.shopId),
        this.api.shop(this.shopId).then(shop => this.shop.set(shop)),
        this.api.shopRatings(this.shopId).then(ratings => this.shopRatings.set(ratings)),
      ]);
    });
  }

  protected prevFlyer(): void {
    const len = this.offers().length;
    if (len > 1) this.flyerIndex.update(i => (i - 1 + len) % len);
  }

  protected nextFlyer(): void {
    const len = this.offers().length;
    if (len > 1) this.flyerIndex.update(i => (i + 1) % len);
  }

  protected applyOffer(offer: PublicOffer): void {
    this.form.controls.promo.setValue(offer.promo_code);
    if (this.shop()?.appointments_enabled) {
      this.choose('appointment');
    }
    this.notice.set(`Coupon ${offer.promo_code} applied! Choose your services below.`);
    document.querySelector('#visit-form-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  protected choose(mode: 'queue' | 'appointment'): void {
    this.mode.set(mode);
    this.chooseGuest(false);
    this.clearSlots();
    if (mode === 'appointment' && this.selectionKeys().length && this.form.controls.date.value) {
      this.findSlots();
    }
  }

  protected chooseGuest(other: boolean): void {
    if (this.forOther() === other) return;
    this.forOther.set(other);
    this.form.patchValue({ name: other ? '' : this.customer()?.name ?? '', phone: other ? '' : this.customer()?.phone ?? '', age: 0 });
  }

  protected toggleService(key: string): void {
    this.selectionKeys.update(values => values.includes(key) ? values.filter(value => value !== key) : [...values, key]);
    this.clearSlots();
    if (this.mode() === 'appointment' && this.selectionKeys().length && this.form.controls.date.value) {
      this.findSlots();
    }
  }

  protected refreshTickets(): void { void this.ticketRequest.run(() => this.loadTickets()); }

  protected cancelTicket({token, kind}: {token: string; kind: 'queue' | 'appointment'}): void {
    void this.ticketRequest.run(async () => { await this.api.cancelVisit(token, kind); await this.loadTickets(); });
  }

  protected updateTicketServices({token, kind, service_ids, package_ids}: {token: string; kind: 'queue' | 'appointment'; service_ids: number[]; package_ids: number[]}): void {
    void this.ticketRequest.run(async () => {
      if (kind === 'queue') {
        await this.api.customerUpdateQueueServices(token, service_ids, package_ids);
      } else {
        await this.api.customerUpdateAppointmentServices(token, service_ids, package_ids);
      }
      await this.loadTickets();
    });
  }

  private async loadTickets(): Promise<void> {
    const targetShopId = this.shopId;
    const [queue, appointments] = await Promise.all([
      this.api.customerQueues(targetShopId),
      this.api.customerAppointments(targetShopId),
    ]);
    if (this.shopId !== targetShopId) return;
    this.queue.set(queue.filter(ticket => ticket.shop_id === targetShopId));
    this.appointments.set(appointments.filter(ticket => ticket.shop_id === targetShopId));
    void this.loadUnratedVisits(targetShopId);
  }
  protected clearSlots(refreshIfReady = false): void {
    this.slotRequestSeq++;
    this.slots.set(null);
    this.form.controls.slot.reset();
    if (refreshIfReady && this.mode() === 'appointment' && this.selectionKeys().length && this.form.controls.date.value) {
      this.findSlots();
    }
  }

  protected findSlots(): void {
    const { date } = this.form.getRawValue();
    const selection = this.selectionKeys();
    if (!selection.length || !date) { this.action.error.set('Choose a service and a date first.'); return; }
    this.slots.set(null);
    this.form.controls.slot.reset();
    const reqId = ++this.slotRequestSeq;
    void this.action.run(async () => {
      const options = this.selection();
      const results = await this.api.slots(this.shopId, date, options);
      if (reqId === this.slotRequestSeq) this.slots.set(results);
    });
  }

  protected onQuickAuthenticated(): void {
    this.showQuickAuth.set(false);
    const profile = this.customer();
    if (profile && !this.forOther()) {
      this.form.patchValue({ name: profile.name ?? '', phone: profile.phone ?? '' });
    }
    this.refreshTickets();
    this.submit();
  }

  protected submit(): void {
    if (this.selected().length !== this.selectionKeys().length) {
      this.selectionKeys.set(this.selected().map(item => item.key));
      this.clearSlots();
      this.action.error.set('The menu changed. Please review your selection.');
      return;
    }
    if (!this.selectionKeys().length) {
      this.action.error.set('Choose at least one service or package first.');
      return;
    }
    const booking = this.mode() === 'appointment';
    if (booking && !this.slots()?.some(option => option.value === this.form.controls.slot.value)) {
      this.action.error.set('Choose an available time slot.');
      return;
    }
    if (!this.customer()) {
      this.action.error.set('');
      this.showQuickAuth.set(true);
      return;
    }
    if (this.form.invalid || this.form.controls.name.value.trim().length < 2) {
      this.action.error.set('Enter your name and choose a service or package.');
      return;
    }
    const { name, phone, slot, age, promo } = this.form.getRawValue();
    if (booking && this.forOther() && (!Number.isInteger(age) || age < 1 || age > 120)) {
      this.action.error.set('Enter an age between 1 and 120 for your guest.');
      return;
    }
    this.notice.set('');
    void this.action.run(async () => {
      const visit = { ...this.selection(), customer_name: name.trim(), phone: phone.trim() || null, email: this.customer()?.email, promo_code: promo.trim() || null };
      const saved = booking ? await this.api.book(this.shopId, visit, slot, { book_for_other: this.forOther(), age: this.forOther() ? age : null }) : await this.api.join(this.shopId, visit);
      this.notice.set((booking ? 'Appointment booked. ' : 'You joined the queue. ') + 'Your token is ' + saved.token + '.');
      this.clearSlots();
      this.refreshTickets();
    });
  }

  private selection(): VisitSelection {
    return {
      service_ids: this.selectionKeys().filter(key => key.startsWith('service:')).map(key => Number(key.split(':')[1])),
      package_ids: this.selectionKeys().filter(key => key.startsWith('package:')).map(key => Number(key.split(':')[1])),
      barber_id: this.form.controls.barber.value || null,
    };
  }
}
