import { NgTemplateOutlet } from '@angular/common';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AbstractControl, FormBuilder, FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { CustomerSignup, CustomerToken } from '../../core/auth/auth.models';
import { AuthService } from '../../core/auth/auth.service';
import { SessionService } from '../../core/auth/session.service';
import { RequestFeedback } from '../../shared/request-feedback';
import { RequestState } from '../../shared/request-state';

type Step = 'identity' | 'otp' | 'setup-mpin';
type SignInMethod = 'otp' | 'mpin';
type RegistrationField = 'name' | 'email' | 'date_of_birth' | 'gender' | 'phone' | 'terms';

const emailPattern = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const phonePattern = /^(?:(?:\+?91[\s-]?)?[6-9]\d{9}|\+[1-9]\d{9,14})$/;
const genders = ['female', 'male', 'non_binary', 'prefer_not_to_say'];

function dobBounds(): { min: string; max: string } {
  const today = new Date();
  const minDate = new Date(today.getFullYear() - 110, today.getMonth(), today.getDate());
  const maxDate = new Date(today.getFullYear() - 5, today.getMonth(), today.getDate());
  return { min: minDate.toISOString().slice(0, 10), max: maxDate.toISOString().slice(0, 10) };
}

function validateDob(control: AbstractControl<string>) {
  const value = control.value.trim();
  if (!value) return { required: true };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return { range: true };
  const bounds = dobBounds();
  return value >= bounds.min && value <= bounds.max ? null : { range: true };
}

@Component({
  imports: [ReactiveFormsModule, RouterLink, RequestFeedback, NgTemplateOutlet],
  templateUrl: './customer-auth.html',
})
export class CustomerAuth {
  private readonly auth = inject(AuthService);
  private readonly sessions = inject(SessionService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly forms = inject(FormBuilder).nonNullable;
  protected readonly mode = signal<'signin' | 'signup'>(this.route.snapshot.queryParamMap.get('auth') === 'signup' ? 'signup' : 'signin');
  private readonly viewport = window.matchMedia('(max-width: 767px)');
  protected readonly mobile = signal(this.viewport.matches);
  protected readonly method = signal<SignInMethod>('otp');
  protected readonly otpBoxes = [0, 1, 2, 3, 4, 5];
  protected readonly step = signal<Step>('identity');
  protected readonly request = new RequestState();
  protected readonly notice = signal('');
  protected readonly identity = this.forms.group({ email: ['', (control: AbstractControl<string>) => {
    const email = control.value.trim();
    if (!email) return { required: true };
    return email.length <= 255 && emailPattern.test(email) ? null : { email: true };
  }] });
  protected readonly dobLimits = dobBounds();
  protected readonly signup = this.forms.group({
    name: ['', (control: AbstractControl<string>) => {
      const length = control.value.trim().length;
      if (!length) return { required: true };
      return length >= 2 && length <= 100 ? null : { length: true };
    }],
    date_of_birth: ['', validateDob],
    gender: ['', (control: AbstractControl<string>) => genders.includes(control.value) ? null : { required: true }],
    phone: ['', (control: AbstractControl<string>) => {
      const phone = control.value.trim();
      return !phone || phonePattern.test(phone) ? null : { phone: true };
    }],
    terms: [false, Validators.requiredTrue],
  });
  protected readonly code = this.forms.group({ otp: ['', [Validators.required, Validators.pattern(/^[0-9]{6}$/)]] });
  protected readonly mpin = this.forms.group({
    identifier: [''],
    pin: ['', [Validators.required, Validators.pattern(/^[0-9]{6}$/)]],
    confirmation: ['', Validators.pattern(/^[0-9]{6}$/)],
  });
  private verificationToken = '';
  private profile?: CustomerSignup;

  constructor() {
    const destroy = inject(DestroyRef);
    const onViewportChange = (event: MediaQueryListEvent) => this.mobile.set(event.matches);
    this.viewport.addEventListener('change', onViewportChange);
    destroy.onDestroy(() => this.viewport.removeEventListener('change', onViewportChange));
    this.route.queryParamMap.pipe(takeUntilDestroyed(destroy)).subscribe(params => {
      const mode = params.get('auth') === 'signup' ? 'signup' : 'signin';
      if (this.mode() !== mode) this.choose(mode);
    });
  }

  protected methodColor(method: SignInMethod): string {
    return this.method() === method ? 'bg-surface-card text-on-surface border border-outline' :
      'text-on-surface-variant hover:text-on-surface';
  }

  protected choose(mode: 'signin' | 'signup'): void {
    this.mode.set(mode);
    this.step.set('identity');
    this.method.set('otp');
    this.profile = undefined;
    this.verificationToken = '';
    this.code.reset();
    this.mpin.reset();
    this.notice.set('');
    this.request.error.set('');
  }

  protected registrationError(field: RegistrationField): string | null {
    const control = field === 'email' ? this.identity.controls.email : this.signup.controls[field];
    if (!control.touched || !control.invalid) return null;

    switch (field) {
      case 'name': return control.hasError('required') ? 'Enter your full name.' : 'Enter a name between 2 and 100 characters.';
      case 'email': return control.hasError('required') ? 'Enter your email address.' : 'Enter a valid email address, such as name@example.com.';
      case 'date_of_birth': return control.hasError('required') ? 'Select your date of birth.' : 'Enter a valid date of birth (age 5 to 110 years).';
      case 'gender': return 'Select a gender option.';
      case 'phone': return 'Enter a valid 10-digit Indian mobile number or include your country code.';
      case 'terms': return 'Accept the Terms and Conditions to continue.';
    }
  }

  protected sendCode(): void {
    if (this.identity.invalid || (this.mode() === 'signup' && this.signup.invalid)) {
      this.identity.markAllAsTouched();
      if (this.mode() === 'signup') {
        this.signup.markAllAsTouched();
        this.request.error.set('');
      } else {
        this.request.error.set(this.registrationError('email') ?? 'Enter a valid email address.');
      }
      return;
    }
    const mode = this.mode();
    void this.request.run(async () => {
      if (mode === 'signup' && this.step() === 'identity') {
        const value = this.signup.getRawValue();
        if (!value.date_of_birth) return;
        this.profile = { name: value.name.trim(), date_of_birth: value.date_of_birth, gender: value.gender, phone: value.phone.trim() || null, terms_accepted: value.terms };
      }
      const response = await this.auth.requestOtp(this.email(), mode);
      if (this.mode() !== mode) return;
      this.notice.set(response.message + (response.development_otp ? ' Development code: ' + response.development_otp : ''));
      this.step.set('otp');
    });
  }

  protected verify(): void {
    if (this.code.invalid) return;
    void this.request.run(async () => {
      const response = await this.auth.verifyOtp(this.email(), this.code.getRawValue().otp, this.profile);
      if (response.requires_mpin_setup) {
        this.verificationToken = response.verification_token;
        this.notice.set('');
        this.step.set('setup-mpin');
      } else await this.finish(response);
    });
  }

  protected useMpin(): void {
    const { identifier, pin } = this.mpin.getRawValue();
    if (!identifier.trim() || this.mpin.controls.pin.invalid) {
      this.request.error.set('Enter your email or mobile number and your 6-digit MPIN.');
      return;
    }
    void this.request.run(async () => this.finish(await this.auth.signInCustomerMpin(identifier.trim(), pin)));
  }

  protected saveMpin(): void {
    const { pin, confirmation } = this.mpin.getRawValue();
    if (this.mpin.invalid || pin !== confirmation) {
      this.request.error.set('Enter matching 6-digit MPINs.');
      return;
    }
    void this.request.run(async () => this.finish(await this.auth.completeCustomerMpin(this.verificationToken, pin, confirmation)));
  }

  protected email(): string { return this.identity.getRawValue().email.trim().toLowerCase(); }
  private async finish(session: CustomerToken): Promise<void> {
    this.sessions.acceptCustomer(session);
    const shop = this.route.snapshot.queryParamMap.get('shop');
    if (shop && /^[0-9]+$/.test(shop)) {
      const mode = this.route.snapshot.queryParamMap.get('mode');
      await this.router.navigate(['/customer/shops', shop], { queryParams: { mode } });
    } else {
      await this.router.navigate(['/customer']);
    }
  }
}
