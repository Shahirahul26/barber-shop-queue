import { NgTemplateOutlet } from '@angular/common';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AbstractControl, FormBuilder, FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { CustomerSignup, CustomerToken } from '../../core/auth/auth.models';
import { AuthService } from '../../core/auth/auth.service';
import { SessionService } from '../../core/auth/session.service';
import { RequestFeedback } from '../../shared/request-feedback';
import { GoogleCustomerBtn } from '../../shared/google-customer-btn';
import { RequestState } from '../../shared/request-state';

type Step = 'identity' | 'otp' | 'setup-mpin';
type SignInMethod = 'otp' | 'mpin';
type RegistrationField = 'name' | 'email' | 'age' | 'gender' | 'phone' | 'terms';

const emailPattern = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const phonePattern = /^(?:(?:\+?91[\s-]?)?[6-9]\d{9}|\+[1-9]\d{9,14})$/;
const genders = ['female', 'male', 'non_binary', 'prefer_not_to_say'];

function validateAge(control: AbstractControl<string>) {
  const raw = String(control.value ?? '').trim();
  if (!raw) return { required: true };
  const num = Number(raw);
  return Number.isInteger(num) && num >= 5 && num <= 110 ? null : { range: true };
}

@Component({
  imports: [ReactiveFormsModule, RouterLink, RequestFeedback, GoogleCustomerBtn, NgTemplateOutlet],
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
  protected readonly method = signal<SignInMethod>('mpin');
  protected readonly otpBoxes = [0, 1, 2, 3, 4, 5];
  protected readonly step = signal<Step>('identity');
  protected readonly request = new RequestState();
  protected readonly notice = signal('');
  protected readonly identity = this.forms.group({ email: [this.sessions.lastIdentifier('customer'), (control: AbstractControl<string>) => {
    const email = control.value.trim();
    if (!email) return { required: true };
    return email.length <= 255 && emailPattern.test(email) ? null : { email: true };
  }] });
  protected readonly signup = this.forms.group({
    name: ['', (control: AbstractControl<string>) => {
      const length = control.value.trim().length;
      if (!length) return { required: true };
      return length >= 2 && length <= 100 ? null : { length: true };
    }],
    age: ['', validateAge],
    gender: ['', (control: AbstractControl<string>) => genders.includes(control.value) ? null : { required: true }],
    phone: ['', (control: AbstractControl<string>) => {
      const phone = control.value.trim();
      return !phone || phonePattern.test(phone) ? null : { phone: true };
    }],
    terms: [false, Validators.requiredTrue],
  });
  protected readonly code = this.forms.group({ otp: ['', [Validators.required, Validators.pattern(/^[0-9]{6}$/)]] });
  protected readonly mpin = this.forms.group({
    identifier: [this.sessions.lastIdentifier('customer')],
    pin: ['', [Validators.required, Validators.pattern(/^[0-9]{6}$/)]],
    confirmation: ['', Validators.pattern(/^[0-9]{6}$/)],
  });
  private verificationToken = '';
  private profile?: CustomerSignup;
  private carriedError = '';
  private redirectTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    const destroy = inject(DestroyRef);
    const onViewportChange = (event: MediaQueryListEvent) => this.mobile.set(event.matches);
    this.viewport.addEventListener('change', onViewportChange);
    destroy.onDestroy(() => {
      this.viewport.removeEventListener('change', onViewportChange);
      if (this.redirectTimer) clearTimeout(this.redirectTimer);
    });
    this.route.queryParamMap.pipe(takeUntilDestroyed(destroy)).subscribe(params => {
      const mode = params.get('auth') === 'signup' ? 'signup' : 'signin';
      if (this.mode() !== mode) this.choose(mode);
    });
  }

  protected methodColor(method: SignInMethod): string {
    return this.method() === method ? 'bg-surface-card text-on-surface border border-outline shadow-xs' :
      'border border-transparent text-on-surface-variant hover:text-on-surface';
  }

  protected choose(mode: 'signin' | 'signup'): void {
    if (this.redirectTimer) {
      clearTimeout(this.redirectTimer);
      this.redirectTimer = undefined;
    }
    this.mode.set(mode);
    this.step.set('identity');
    this.method.set('mpin');
    this.profile = undefined;
    this.verificationToken = '';
    this.code.reset();
    const savedId = this.sessions.lastIdentifier('customer');
    this.mpin.reset({ identifier: savedId, pin: '', confirmation: '' });
    if (savedId && savedId.includes('@')) this.identity.controls.email.setValue(savedId);
    this.notice.set('');
    this.request.error.set(mode === 'signup' ? this.carriedError : '');
    this.carriedError = '';
  }

  protected registrationError(field: RegistrationField): string | null {
    const control = field === 'email' ? this.identity.controls.email : this.signup.controls[field];
    if (!control.touched || !control.invalid) return null;

    switch (field) {
      case 'name': return control.hasError('required') ? 'Enter your full name.' : 'Enter a name between 2 and 100 characters.';
      case 'email': return control.hasError('required') ? 'Enter your email address.' : 'Enter a valid email address, such as name@example.com.';
      case 'age': return control.hasError('required') ? 'Enter your age.' : 'Enter an age between 5 and 110 years.';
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
        const ageNum = Number(String(value.age).trim());
        if (!Number.isInteger(ageNum)) return;
        this.profile = { name: value.name.trim(), age: ageNum, gender: value.gender, phone: value.phone.trim() || null, terms_accepted: value.terms };
      }
      const response = await this.auth.requestOtp(this.email(), mode);
      if (this.mode() !== mode) return;
      this.sessions.saveLastIdentifier('customer', this.email());
      this.notice.set(response.message + (response.development_otp ? ' Development code: ' + response.development_otp : ''));
      this.step.set('otp');
    }).then(() => {
      if (mode === 'signin' && this.isUnregisteredError(this.request.error())) {
        this.redirectToCreateAccount(this.request.error());
      }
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
    const trimmed = identifier.trim();
    void this.request.run(async () => {
      const token = await this.auth.signInCustomerMpin(trimmed, pin);
      this.sessions.saveLastIdentifier('customer', trimmed);
      await this.finish(token);
    }).then(() => {
      if (this.isUnregisteredError(this.request.error())) {
        if (trimmed.includes('@')) this.identity.controls.email.setValue(trimmed);
        this.redirectToCreateAccount(this.request.error());
      }
    });
  }

  protected onRegistrationRequired(message: string): void {
    this.redirectToCreateAccount(message);
  }

  private isUnregisteredError(message: string): boolean {
    const lower = (message || '').toLowerCase();
    return lower.includes('not authorized')
      || lower.includes('not registered')
      || lower.includes('register first')
      || lower.includes('sign up first')
      || lower.includes('account not found');
  }

  private redirectToCreateAccount(message: string): void {
    if (this.mode() === 'signup') return;
    const clean = message.trim() || 'Account not found. Please create an account first.';
    this.carriedError = clean;
    this.request.error.set(`${clean} Redirecting to Create Account...`);
    if (this.redirectTimer) clearTimeout(this.redirectTimer);
    this.redirectTimer = setTimeout(() => {
      this.redirectTimer = undefined;
      void this.router.navigate(['/customer/auth'], {
        queryParams: { auth: 'signup' },
        queryParamsHandling: 'merge',
      });
    }, 1500);
  }

  protected saveMpin(): void {
    const { pin, confirmation } = this.mpin.getRawValue();
    if (this.mpin.invalid || pin !== confirmation) {
      this.request.error.set('Enter matching 6-digit MPINs.');
      return;
    }
    void this.request.run(async () => this.finish(await this.auth.completeCustomerMpin(this.verificationToken, pin, confirmation)));
  }

  protected onGoogleAuthenticated(): void {
    const shop = this.route.snapshot.queryParamMap.get('shop');
    if (shop && /^[0-9]+$/.test(shop)) {
      const mode = this.route.snapshot.queryParamMap.get('mode');
      void this.router.navigate(['/customer/shops', shop], { queryParams: { mode } });
    } else {
      void this.router.navigate(['/customer']);
    }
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
