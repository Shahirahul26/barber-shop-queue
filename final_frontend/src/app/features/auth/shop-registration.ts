import { Component, inject, signal } from '@angular/core';
import { AbstractControl, FormBuilder, FormControl, ReactiveFormsModule, ValidatorFn, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { RequestFeedback } from '../../shared/request-feedback';
import { RequestState } from '../../shared/request-state';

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
  protected readonly request = new RequestState();
  protected readonly location = new RequestState();
  protected readonly coordinates = signal<{ latitude: number; longitude: number } | null>(null);
  protected readonly form = inject(FormBuilder).nonNullable.group({
    name: ['', trimmedLength(2, 120)],
    address: ['', [trimmedLength(5, 240), (control: AbstractControl<string>) =>
      /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(control.value.trim()) ? { address: true } : null]],
    phone: ['', (control: AbstractControl<string>) => {
      const value = control.value.trim();
      return !value || phonePattern.test(value) ? null : { pattern: true };
    }],
    gender_type: ['unisex', Validators.pattern(/^(unisex|men|women)$/)],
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
      if (!window.isSecureContext || !navigator.geolocation) throw new Error('Location access requires HTTPS or localhost.');
      const { coords } = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, () => reject(new Error('Location is unavailable. You can submit with your street address.')), { timeout: 10000 });
      });
      this.coordinates.set({ latitude: coords.latitude, longitude: coords.longitude });
    });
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
        latitude: this.coordinates()?.latitude ?? null,
        longitude: this.coordinates()?.longitude ?? null,
      }, photo);
      this.form.reset();
      fileInput.value = '';
      this.coordinates.set(null);
      dialog.showModal();
    });
  }

  protected close(dialog: HTMLDialogElement): void {
    dialog.close();
    void this.router.navigate(['/staff']);
  }
}
