import { deviceLocation, shopLocationMessage } from '../../shared/device-location';
import { Component, DestroyRef, ElementRef, inject, signal, viewChild } from '@angular/core';
import { AbstractControl, FormBuilder, FormControl, ReactiveFormsModule, ValidatorFn, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { RequestFeedback } from '../../shared/request-feedback';
import { RequestState } from '../../shared/request-state';

declare global {
  interface Window {
    L?: {
      map: (el: HTMLElement) => any;
      tileLayer: (url: string, opts: Record<string, unknown>) => { addTo: (m: any) => void };
      marker: (coords: [number, number], opts: Record<string, unknown>) => any;
    };
  }
}

const emailPattern = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const phonePattern = /^(?:(?:\+?91[\s-]?)?[6-9]\d{9}|\+[1-9]\d{9,14})$/;
const kycTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);

function trimmedLength(min: number, max: number): ValidatorFn {
  return control => {
    const value: string = control.value.trim();
    return !value ? { required: true } : value.length < min || value.length > max ? { length: true } : null;
  };
}

function validatePhoto(control: AbstractControl<File | null>) {
  const file = control.value;
  if (!file) return null;
  if (!kycTypes.has(file.type)) return { format: true };
  if (file.size === 0) return { empty: true };
  return file.size > 5 * 1024 * 1024 ? { size: true } : null;
}

const messages = {
  name: { required: 'Enter your shop name.', length: 'Enter a shop name between 2 and 120 characters.' },
  address: { required: 'Enter the shop’s street address.', length: 'Enter an address between 5 and 240 characters.', address: 'Enter the shop’s physical street address.' },
  phone: { pattern: 'Enter a valid 10-digit Indian mobile number or include your country code.' },
  gender_type: { pattern: 'Choose a shop type.' },
  aadhaar_number: { pattern: 'Enter exactly 12 digits.' },
  pan_number: { pattern: 'Enter a valid PAN, for example ABCDE1234F.' },
  photo: { format: 'Choose a JPG, PNG, or WebP image.', empty: 'The selected image is empty. Choose another image.', size: 'Choose an image that is 5 MB or smaller.' },
  owner_name: { required: 'Enter the owner’s full name.', length: 'Enter an owner name between 2 and 100 characters.' },
  owner_email: { required: 'Enter the owner’s email address.', email: 'Enter a valid email address, such as name@example.com.' },
  owner_password: { required: 'Enter a password.', minlength: 'Use at least 8 characters.', maxlength: 'Use no more than 128 characters.' },
  terms_accepted: { required: 'Accept the Terms and Conditions to continue.' },
} satisfies Record<string, Record<string, string>>;

@Component({ imports: [ReactiveFormsModule, RouterLink, RequestFeedback], templateUrl: './shop-registration.html' })
export class ShopRegistrationPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly mapElement = viewChild<ElementRef<HTMLDivElement>>('mapCanvas');
  protected readonly request = new RequestState();
  protected readonly location = new RequestState();
  protected readonly geoStatus = signal('');
  protected readonly mapOpen = signal(false);
  protected readonly paste = new FormControl('', { nonNullable: true });
  private mapInstance: any = null;
  private mapMarker: any = null;
  protected readonly form = inject(FormBuilder).nonNullable.group({
    name: ['', trimmedLength(2, 120)],
    address: ['', [trimmedLength(5, 240), (control: AbstractControl<string>) =>
      /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(control.value.trim()) ? { address: true } : null]],
    phone: ['', (control: AbstractControl<string>) => {
      const value = control.value.trim();
      return !value || phonePattern.test(value) ? null : { pattern: true };
    }],
    gender_type: ['unisex', Validators.pattern(/^(unisex|men|women)$/)],
    latitude: new FormControl<number | null>(null, [Validators.min(-90), Validators.max(90)]),
    longitude: new FormControl<number | null>(null, [Validators.min(-180), Validators.max(180)]),
    aadhaar_number: ['', (control: AbstractControl<string>) => {
      const value = control.value.trim();
      return !value || /^[0-9]{12}$/.test(value) ? null : { pattern: true };
    }],
    pan_number: ['', (control: AbstractControl<string>) => {
      const value = control.value.trim();
      return !value || /^[A-Za-z]{5}[0-9]{4}[A-Za-z]$/.test(value) ? null : { pattern: true };
    }],
    photo: new FormControl<File | null>(null, validatePhoto),
    owner_name: ['', trimmedLength(2, 100)],
    owner_email: ['', (control: AbstractControl<string>) => {
      const value = control.value.trim();
      if (!value) return { required: true };
      return value.length <= 255 && emailPattern.test(value) ? null : { email: true };
    }],
    owner_password: ['', [Validators.required, Validators.minLength(8), Validators.maxLength(128)]],
    terms_accepted: [false, Validators.requiredTrue],
  });

  constructor() {
    this.destroyRef.onDestroy(() => {
      if (this.mapInstance?.remove) {
        this.mapInstance.remove();
        this.mapInstance = null;
        this.mapMarker = null;
      }
    });
  }

  protected fieldError(field: keyof typeof messages): string | null {
    const control = this.form.controls[field];
    if (!control.touched || !control.errors) return null;
    const errors: Record<string, string> = messages[field];
    return Object.entries(errors).find(([key]) => control.hasError(key))?.[1] ?? null;
  }

  protected selectFile(input: HTMLInputElement): void {
    this.form.controls.photo.setValue(input.files?.item(0) ?? null);
    this.form.controls.photo.markAsTouched();
  }

  protected locate(): void {
    void this.location.run(async () => {
      this.geoStatus.set('');
      const { latitude, longitude } = this.form.controls;
      const previous = [latitude.value, longitude.value];
      const coords = await deviceLocation('shop');
      if (this.destroyRef.destroyed || previous[0] !== latitude.value || previous[1] !== longitude.value) return;
      this.setCoordinates(coords.latitude, coords.longitude, 'Device location');
      this.geoStatus.set(shopLocationMessage(coords));
    });
  }

  protected findFromAddress(): void {
    const address = this.form.controls.address.value.trim();
    if (address.length < 3) {
      this.location.error.set('Enter the shop street address first.');
      return;
    }
    void this.location.run(async () => {
      const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(address)}&limit=1`, { headers: { 'Accept-Language': 'en' } });
      const list = (await res.json()) as Array<{ lat: string; lon: string }>;
      if (!list?.length) throw new Error('Could not find coordinates for this address. Try typing city/pincode or use the interactive map.');
      this.setCoordinates(parseFloat(list[0].lat), parseFloat(list[0].lon), 'Coordinates found for address');
    });
  }

  protected googleMapsUrl(): string {
    const address = this.form.controls.address.value.trim();
    const { latitude, longitude } = this.form.getRawValue();
    if (latitude !== null && longitude !== null) return `https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`;
    if (address) return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
    return 'https://www.google.com/maps';
  }

  protected applyCoordinates(): void {
    const text = this.paste.value.trim();
    const match = text.match(/@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/) ||
      text.match(/[?&](?:q|ll|query)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/) ||
      text.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
    const lat = match ? Number(match[1]) : NaN;
    const lng = match ? Number(match[2]) : NaN;
    if (Number.isNaN(lat) || Number.isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      this.location.error.set('Could not parse coordinates. Example: 28.4089, 77.3178 or paste a Google Maps URL.');
      return;
    }
    this.location.error.set('');
    this.setCoordinates(lat, lng, 'Google Maps coordinates applied');
    this.paste.reset();
  }

  protected toggleMap(): void {
    const next = !this.mapOpen();
    this.mapOpen.set(next);
    if (!next) return;
    setTimeout(() => this.initOrUpdateMap(), 50);
  }

  private initOrUpdateMap(): void {
    const el = this.mapElement()?.nativeElement;
    if (!el) return;
    if (!window.L) {
      this.location.error.set('Interactive map is loading or unavailable. Use Detect location or paste coordinates.');
      return;
    }
    this.location.error.set('');
    const lat = this.form.controls.latitude.value ?? 28.4089;
    const lng = this.form.controls.longitude.value ?? 77.3178;
    const hasCoords = this.form.controls.latitude.value !== null && this.form.controls.longitude.value !== null;

    if (!this.mapInstance) {
      this.mapInstance = window.L.map(el).setView([lat, lng], hasCoords ? 15 : 5);
      window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(this.mapInstance);
      this.mapMarker = window.L.marker([lat, lng], { draggable: true }).addTo(this.mapInstance);
      this.mapMarker.on('dragend', () => {
        const pos = this.mapMarker.getLatLng();
        this.setCoordinates(pos.lat, pos.lng, 'Map pin placed');
      });
      this.mapInstance.on('click', (event: { latlng: { lat: number; lng: number } }) => {
        this.mapMarker.setLatLng(event.latlng);
        this.setCoordinates(event.latlng.lat, event.latlng.lng, 'Map pin placed');
      });
    } else {
      this.mapMarker?.setLatLng([lat, lng]);
      if (hasCoords) this.mapInstance.setView([lat, lng], 15);
    }
    setTimeout(() => this.mapInstance?.invalidateSize(), 150);
  }

  private setCoordinates(lat: number, lng: number, label: string): void {
    const roundedLat = Number(lat.toFixed(6));
    const roundedLng = Number(lng.toFixed(6));
    this.form.patchValue({ latitude: roundedLat, longitude: roundedLng });
    this.location.error.set('');
    this.geoStatus.set(`${label}: ${roundedLat}, ${roundedLng}`);
    if (this.mapMarker && this.mapInstance) {
      this.mapMarker.setLatLng([roundedLat, roundedLng]);
      this.mapInstance.setView([roundedLat, roundedLng], 15);
    }
  }

  protected submit(dialog: HTMLDialogElement, fileInput: HTMLInputElement): void {
    const { photo, ...values } = this.form.getRawValue();
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.request.error.set('Review the highlighted fields before submitting.');
      return;
    }
    void this.request.run(async () => {
      await this.auth.registerShop({
        ...values,
        name: values.name.trim(),
        address: values.address.trim(),
        owner_name: values.owner_name.trim(),
        owner_email: values.owner_email.trim().toLowerCase(),
        aadhaar_number: values.aadhaar_number.trim() || null,
        pan_number: values.pan_number.trim().toUpperCase() || null,
        phone: values.phone.trim() || null,
        latitude: values.latitude,
        longitude: values.longitude,
      }, photo);
      this.form.reset();
      fileInput.value = '';
      this.geoStatus.set('');
      this.mapOpen.set(false);
      dialog.showModal();
    });
  }

  protected close(dialog: HTMLDialogElement): void {
    dialog.close();
    void this.router.navigate(['/staff']);
  }
}
