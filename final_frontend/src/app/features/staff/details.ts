import { deviceLocation, shopLocationMessage } from '../../shared/device-location';
import { DatePipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { FormBuilder, FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { SessionService } from '../../core/auth/session.service';
import { Shop } from '../../core/api/shop.models';
import { RequestFeedback } from '../../shared/request-feedback';
import { RequestState } from '../../shared/request-state';
import { Time12hPipe } from '../../shared/time-12h.pipe';
import { ShopManagement } from './shop-management';
import { ShopPage } from './shop-page';

@Component({ imports: [DatePipe, ShopPage, ReactiveFormsModule, RequestFeedback, Time12hPipe], templateUrl: './details.html' })
export class Details {
  private readonly api = inject(ShopManagement);
  private readonly sessions = inject(SessionService);
  protected readonly shop = signal<Shop | null>(null);
  protected readonly request = new RequestState();
  protected readonly location = new RequestState();
  protected readonly locationNotice = signal('');
  protected readonly notice = signal('');
  protected readonly link = new URL('/customer?shop=' + (this.sessions.effectiveShopId() ?? ''), location.origin).href;
  protected readonly qr = this.api.shopQr();
  protected readonly paste = new FormControl('', { nonNullable: true });
  protected readonly todayDate = new Date().toLocaleDateString('en-CA');
  protected readonly closedDateForm = inject(FormBuilder).nonNullable.group({
    closed_date: [this.todayDate, Validators.required],
    closed_to: [this.todayDate],
    reason: ['', Validators.maxLength(200)],
  });
  protected readonly form = inject(FormBuilder).nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(120)]],
    address: ['', [Validators.required, Validators.minLength(5), Validators.maxLength(240)]],
    gender_type: ['unisex'], phone: [''], gst: ['', Validators.pattern(/^[0-9A-Za-z]{15}$/)],
    opens_at: ['09:00', Validators.required], closes_at: ['20:00', Validators.required], timezone: ['Asia/Kolkata', Validators.required],
    latitude: new FormControl<number | null>(null, [Validators.min(-90), Validators.max(90)]),
    longitude: new FormControl<number | null>(null, [Validators.min(-180), Validators.max(180)]),
  });

  constructor() {
    void this.request.run(async () => {
      const shop = await this.api.shop();
      this.shop.set(shop);
      this.form.setValue({ name: shop.name, address: shop.address, phone: shop.phone ?? '', gst: shop.gst_number ?? '',
        gender_type: shop.gender_type, opens_at: shop.opens_at, closes_at: shop.closes_at, timezone: shop.timezone,
        latitude: shop.latitude ?? null, longitude: shop.longitude ?? null });
    });
  }

  protected maps(): string {
    const { address, latitude, longitude } = this.form.getRawValue();
    const query = latitude !== null && longitude !== null ? latitude + ',' + longitude : address;
    return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query);
  }

  protected locate(): void {
    void this.location.run(async () => {
      this.locationNotice.set('');
      const { latitude, longitude } = this.form.controls;
      const previous = [latitude.value, longitude.value];
      const coords = await deviceLocation('shop');
      if (previous[0] !== latitude.value || previous[1] !== longitude.value) return;
      this.form.patchValue({ latitude: coords.latitude, longitude: coords.longitude });
      this.locationNotice.set(shopLocationMessage(coords));
    });
  }

  protected applyCoordinates(): void {
    const match = /(-?\d{1,2}(?:\.\d+)?)[,\s]+(-?\d{1,3}(?:\.\d+)?)/.exec(this.paste.value);
    if (!match || Math.abs(Number(match[1])) > 90 || Math.abs(Number(match[2])) > 180) {
      this.request.error.set('Paste valid latitude and longitude, or a Maps link containing coordinates.');
      return;
    }
    this.location.error.set('');
    this.locationNotice.set('');
    this.form.patchValue({ latitude: Number(match[1]), longitude: Number(match[2]) });
    this.request.error.set('');
  }

  protected uploadPhoto(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.item(0);
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size === 0 || file.size > 5 * 1024 * 1024) {
      this.request.error.set('Choose a non-empty JPG, PNG, or WebP image (5 MB or smaller).');
      input.value = '';
      return;
    }
    void this.request.run(async () => {
      this.shop.set(await this.api.uploadShopPhoto(file));
      this.notice.set('Shop photo updated.');
      input.value = '';
    });
  }

  protected addClosedDate(): void {
    const { closed_date, closed_to, reason } = this.closedDateForm.getRawValue();
    const endDate = closed_to || closed_date;
    if (!closed_date || closed_date < this.todayDate) {
      this.request.error.set('Choose today or a future start date to mark closed.');
      return;
    }
    if (endDate < closed_date) {
      this.request.error.set('End date must be on or after the start date.');
      return;
    }
    this.notice.set('');
    void this.request.run(async () => {
      this.shop.set(await this.api.addClosedDate(closed_date, reason.trim() || null, endDate));
      this.closedDateForm.patchValue({ reason: '' });
      this.notice.set(endDate === closed_date ? 'Closed date saved.' : 'Closed date range saved.');
    });
  }

  protected removeClosedDate(id: number): void {
    this.notice.set('');
    void this.request.run(async () => {
      this.shop.set(await this.api.removeClosedDate(id));
      this.notice.set('Closed date removed.');
    });
  }

  protected save(): void {
    const current = this.shop();
    const { name, address, phone, gst, latitude, longitude, ...rest } = this.form.getRawValue();
    if (!current || this.form.invalid || name.trim().length < 2 || address.trim().length < 5 || (latitude === null) !== (longitude === null)) {
      this.request.error.set('Check the shop details and enter both coordinates or leave both blank.');
      return;
    }
    try { new Intl.DateTimeFormat('en', { timeZone: rest.timezone }); }
    catch { this.request.error.set('Enter a valid time zone such as Asia/Kolkata.'); return; }
    void this.request.run(async () => {
      this.shop.set(await this.api.updateShop({ ...rest, name: name.trim(), address: address.trim(), phone: phone.trim() || null,
        gst_number: gst.trim().toUpperCase() || null, latitude, longitude,
        aadhaar_number: current.aadhaar_number, pan_number: current.pan_number, kyc_document_url: current.kyc_document_url }));
      this.notice.set('Shop details saved.');
    });
  }

  protected copy(input: HTMLInputElement): void {
    void this.request.run(async () => {
      try { await navigator.clipboard.writeText(this.link); this.notice.set('Shop link copied.'); }
      catch { input.select(); this.notice.set('Shop link selected. Copy it from the field.'); }
    });
  }
  protected share(): void {
    void this.request.run(async () => {
      try { await navigator.share({ title: this.shop()?.name || 'GroomNize shop', url: this.link }); }
      catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) throw error; }
    });
  }
  protected readonly canShare = typeof navigator.share === 'function';
}
