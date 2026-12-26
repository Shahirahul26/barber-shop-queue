import { Component, ElementRef, NgZone, effect, inject, input, output, signal, viewChild } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { AuthService } from '../core/auth/auth.service';
import { SessionService } from '../core/auth/session.service';
import { RequestFeedback } from './request-feedback';
import { RequestState } from './request-state';

@Component({
  selector: 'app-google-customer-btn',
  imports: [ReactiveFormsModule, RequestFeedback],
  template: `
    @if (googleClientId()) {
      <div class="grid gap-3">
        <app-request-feedback [pending]="request.pending()" [error]="request.error()" />
        @if (needsProfile()) {
          <form class="grid gap-3 rounded-2xl border border-primary/25 bg-surface-container-low p-4" [formGroup]="profileForm" (ngSubmit)="finishProfile()">
            <p class="font-title text-title-md text-primary">Review your details &amp; complete registration</p>
            <label>Your name<input formControlName="name" autocomplete="name" required></label>
            <div class="grid grid-cols-2 gap-3">
              <label>Age<input type="number" inputmode="numeric" min="5" max="110" formControlName="age" placeholder="e.g. 25" required></label>
              <label>Gender
                <select formControlName="gender" required>
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                  <option value="non_binary">Non-binary</option>
                  <option value="prefer_not_to_say">Prefer not to say</option>
                </select>
              </label>
            </div>
            <label>Phone (optional)<input type="tel" formControlName="phone" placeholder="10-digit mobile"></label>
            <!-- Phase 1 Wallet/Referral disabled for now
            <label>Referral code (optional)<input formControlName="referral_code" maxlength="24" placeholder="e.g. GRMN-AB12CD"></label>
            -->
            <button class="button !bg-accent !text-on-accent" [disabled]="request.pending()">Continue with Google</button>
          </form>
        } @else {
          <div #googleBtn class="flex min-h-11 w-full justify-center"></div>
          <div class="flex items-center gap-3 text-xs text-on-surface-variant">
            <span class="h-px flex-1 bg-outline"></span>
            <span>or continue with email</span>
            <span class="h-px flex-1 bg-outline"></span>
          </div>
        }
      </div>
    }
  `,
})
export class GoogleCustomerBtn {
  readonly mode = input<'signin' | 'signup'>('signup');
  readonly authenticated = output<void>();
  readonly registrationRequired = output<string>();

  private readonly auth = inject(AuthService);
  private readonly sessions = inject(SessionService);
  private readonly zone = inject(NgZone);
  private readonly googleBtn = viewChild<ElementRef<HTMLDivElement>>('googleBtn');

  protected readonly request = new RequestState();
  protected readonly googleClientId = signal('');
  protected readonly scriptReady = signal(false);
  protected readonly needsProfile = signal(false);
  private socialToken = '';

  protected readonly profileForm = inject(FormBuilder).nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(100)]],
    age: [25, [Validators.required, Validators.min(5), Validators.max(110)]],
    gender: ['prefer_not_to_say', Validators.required],
    phone: [''],
    referral_code: [''],
  });

  constructor() {
    void this.loadConfig();

    effect(() => {
      const clientId = this.googleClientId();
      const ready = this.scriptReady();
      const profileStep = this.needsProfile();
      const container = this.googleBtn()?.nativeElement;
      if (!clientId || !ready || profileStep || !container) return;
      const gsi = window.google?.accounts?.id;
      if (!gsi) return;
      container.innerHTML = '';
      gsi.initialize({
        client_id: clientId,
        callback: (res) => {
          if (res.credential) {
            this.zone.run(() => this.handleCredential(res.credential!));
          }
        },
      });
      gsi.renderButton(container, { theme: 'outline', size: 'large', width: 320, text: 'continue_with', shape: 'pill' });
    });
  }

  private async loadConfig(): Promise<void> {
    const cfg = await this.auth.customerSocialConfig().catch(() => null);
    if (!cfg?.google_enabled || !cfg.google_client_id) return;
    this.googleClientId.set(cfg.google_client_id);
    await this.loadGoogleScript();
    this.scriptReady.set(true);
  }

  private loadGoogleScript(): Promise<void> {
    if (window.google?.accounts?.id) return Promise.resolve();
    return new Promise((resolve) => {
      const existing = document.querySelector<HTMLScriptElement>('script[src="https://accounts.google.com/gsi/client"]');
      if (existing) {
        if (window.google?.accounts?.id) { resolve(); return; }
        existing.addEventListener('load', () => resolve(), { once: true });
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => resolve();
      document.head.appendChild(script);
    });
  }

  private handleCredential(credential: string): void {
    void this.request.run(async () => {
      const res = await this.auth.customerGoogleLogin(credential, this.mode());
      if (!res.needs_profile && res.access_token && res.customer) {
        this.sessions.acceptCustomer({ access_token: res.access_token, customer: res.customer });
        this.authenticated.emit();
        return;
      }
      this.socialToken = res.social_token || '';
      this.profileForm.patchValue({
        name: res.prefill_name || '',
        age: res.prefill_age || 25,
        gender: res.prefill_gender || 'prefer_not_to_say',
      });
      this.needsProfile.set(true);
    }).then(() => {
      const err = this.request.error();
      if (this.mode() === 'signin' && err && /not authorized|not registered|register first/i.test(err)) {
        this.registrationRequired.emit(err);
      }
    });
  }

  protected finishProfile(): void {
    const { name, age, gender, phone, referral_code } = this.profileForm.getRawValue();
    if (this.profileForm.invalid || name.trim().length < 2) {
      this.request.error.set('Enter your name, age, and gender to continue.');
      return;
    }
    void this.request.run(async () => {
      const token = await this.auth.customerSocialComplete({
        social_token: this.socialToken,
        name: name.trim(),
        age: Number(age),
        gender,
        phone: phone.trim() || null,
        referral_code: referral_code.trim() || null,
      });
      this.sessions.acceptCustomer(token);
      this.authenticated.emit();
    });
  }
}
