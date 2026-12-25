import { Component, ElementRef, NgZone, inject, input, output, signal, viewChild } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../core/auth/auth.service';
import { SessionService } from '../core/auth/session.service';
import { RequestFeedback } from './request-feedback';
import { RequestState } from './request-state';

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (config: { client_id: string; callback: (res: { credential?: string }) => void }) => void;
          renderButton: (el: HTMLElement, options: Record<string, unknown>) => void;
        };
      };
    };
  }
}

@Component({
  selector: 'app-quick-customer-auth',
  imports: [ReactiveFormsModule, RouterLink, RequestFeedback],
  template: `
    <div class="fixed inset-0 z-50 grid place-items-end bg-black/55 p-0 backdrop-blur-xs sm:place-items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Quick sign in">
      <article class="card-5d grid w-full max-w-md gap-4 rounded-b-none rounded-t-[28px] !p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:rounded-[28px]">
        <div class="flex items-start justify-between gap-3">
          <div>
            <p class="text-label-sm uppercase text-primary">Customer sign in</p>
            <h2 class="font-headline text-headline-md">{{ step() === 'profile' ? 'Just your name &amp; age' : 'Sign in to confirm' }}</h2>
          </div>
          <button type="button" aria-label="Close sign in" class="button-outline !px-3 !py-1" (click)="closed.emit()">✕</button>
        </div>

        <app-request-feedback [pending]="request.pending()" [error]="request.error()" />

        @if (step() === 'choose') {
          <p class="text-body-sm text-on-surface-variant">Your selected services and time slot are saved — sign in once and we will confirm automatically.</p>
          @if (googleEnabled()) {
            <div #googleBtn class="flex min-h-11 justify-center"></div>
          }
          <a class="button !bg-accent !text-on-accent" routerLink="/customer/auth" [queryParams]="{ shop: shopId(), mode: mode() }">
            Continue with Email / Phone OTP
          </a>
          <p class="text-center text-xs text-on-surface-variant">
            By continuing, you agree to GroomNize's
            <a routerLink="/terms" target="_blank" class="underline">Terms</a> &amp;
            <a routerLink="/privacy" target="_blank" class="underline">Privacy Policy</a>.
          </p>
        } @else {
          <form class="grid gap-3" [formGroup]="profileForm" (ngSubmit)="finishSocial()">
            <p class="text-body-sm text-on-surface-variant">Welcome! Enter your name and age to complete your quick registration.</p>
            <label>Your name<input formControlName="name" autocomplete="name" required></label>
            <div class="grid grid-cols-2 gap-3">
              <label>Age<input type="number" min="5" max="110" formControlName="age" placeholder="e.g. 25" required></label>
              <label>Phone (optional)<input type="tel" formControlName="phone" placeholder="10-digit mobile"></label>
            </div>
            <!-- Phase 1 Wallet/Referral disabled for now
            <label>Referral code (optional)<input formControlName="referral_code" maxlength="24" placeholder="e.g. GRMN-AB12CD"></label>
            -->
            <button class="button !bg-accent !text-on-accent" [disabled]="request.pending()">Continue &amp; Confirm</button>
          </form>
        }
      </article>
    </div>
  `,
})
export class QuickCustomerAuth {
  readonly shopId = input.required<number>();
  readonly mode = input<'queue' | 'appointment'>('appointment');
  readonly authenticated = output<void>();
  readonly closed = output<void>();

  private readonly auth = inject(AuthService);
  private readonly sessions = inject(SessionService);
  private readonly zone = inject(NgZone);
  private readonly googleBtn = viewChild<ElementRef<HTMLDivElement>>('googleBtn');

  protected readonly request = new RequestState();
  protected readonly step = signal<'choose' | 'profile'>('choose');
  protected readonly googleEnabled = signal(false);
  private socialToken = '';

  protected readonly profileForm = inject(FormBuilder).nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(100)]],
    age: [25, [Validators.required, Validators.min(5), Validators.max(110)]],
    phone: [''],
    referral_code: [''],
  });

  constructor() {
    void this.initGoogle();
  }

  private async initGoogle(): Promise<void> {
    const cfg = await this.auth.customerSocialConfig().catch(() => null);
    if (!cfg?.google_enabled || !cfg.google_client_id) return;
    this.googleEnabled.set(true);
    await this.loadGoogleScript();
    setTimeout(() => {
      const container = this.googleBtn()?.nativeElement;
      const gsi = window.google?.accounts?.id;
      if (!container || !gsi) return;
      gsi.initialize({
        client_id: cfg.google_client_id,
        callback: (res) => {
          if (res.credential) {
            this.zone.run(() => this.handleGoogleCredential(res.credential!));
          }
        },
      });
      gsi.renderButton(container, { theme: 'outline', size: 'large', width: 320, text: 'continue_with', shape: 'pill' });
    }, 50);
  }

  private loadGoogleScript(): Promise<void> {
    if (window.google?.accounts?.id) return Promise.resolve();
    return new Promise((resolve) => {
      const existing = document.querySelector<HTMLScriptElement>('script[src="https://accounts.google.com/gsi/client"]');
      if (existing) { existing.addEventListener('load', () => resolve(), { once: true }); return; }
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => resolve();
      document.head.appendChild(script);
    });
  }

  private handleGoogleCredential(credential: string): void {
    void this.request.run(async () => {
      const res = await this.auth.customerGoogleLogin(credential);
      if (!res.needs_profile && res.access_token && res.customer) {
        this.sessions.acceptCustomer({ access_token: res.access_token, customer: res.customer });
        this.authenticated.emit();
        return;
      }
      this.socialToken = res.social_token || '';
      this.profileForm.patchValue({ name: res.prefill_name || '' });
      this.step.set('profile');
    });
  }

  protected finishSocial(): void {
    const { name, age, phone, referral_code } = this.profileForm.getRawValue();
    if (this.profileForm.invalid || name.trim().length < 2) {
      this.request.error.set('Enter your name and age to continue.');
      return;
    }
    void this.request.run(async () => {
      const token = await this.auth.customerSocialComplete({
        social_token: this.socialToken,
        name: name.trim(),
        age: Number(age),
        phone: phone.trim() || null,
        referral_code: referral_code.trim() || null,
      });
      this.sessions.acceptCustomer(token);
      this.authenticated.emit();
    });
  }
}
