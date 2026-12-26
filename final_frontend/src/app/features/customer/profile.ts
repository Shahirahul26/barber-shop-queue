import { Component, computed, inject, signal } from '@angular/core';
import { FormBuilder, FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { CustomerWallet, Shop } from '../../core/api/shop.models';
import { ShopsService } from '../../core/api/shops.service';
import { SavedShopsService } from '../../core/api/saved-shops.service';
import { CustomerProfile } from '../../core/auth/auth.models';
import { AuthService } from '../../core/auth/auth.service';
import { SessionService } from '../../core/auth/session.service';
import { CustomerHeader } from '../../shared/customer-header';
import { RequestFeedback } from '../../shared/request-feedback';
import { RequestState } from '../../shared/request-state';

@Component({
  imports: [CustomerHeader, ReactiveFormsModule, RouterLink, RequestFeedback],
  templateUrl: './profile.html',
  styleUrl: './profile.css',
})
export class Profile {
  private readonly auth = inject(AuthService);
  private readonly sessions = inject(SessionService);
  private readonly router = inject(Router);
  private readonly shops = inject(ShopsService);
  protected readonly saved = inject(SavedShopsService);
  protected readonly photoFailed = signal(new Set<number>());
  protected hidePhoto(id: number): void {
    this.photoFailed.update(ids => new Set(ids).add(id));
  }
  private cachedProfile(): CustomerProfile | null {
    const session = this.sessions.customer();
    return session && session.kind === 'customer' ? session.profile : null;
  }
  protected readonly profile = signal<CustomerProfile | null>(this.cachedProfile());
  protected readonly request = new RequestState();
  protected readonly savedRequest = new RequestState();
  protected readonly walletRequest = new RequestState();
  protected readonly wallet = signal<CustomerWallet | null>(null);
  protected readonly referralInput = new FormControl('', { nonNullable: true });
  protected readonly walletNotice = signal('');
  protected readonly status = signal('');
  private readonly available = signal<Shop[]>([]);
  protected readonly savedShops = computed(() => this.available().filter(shop => this.saved.ids().includes(shop.id)));
  protected readonly initials = computed(() => this.profile()?.name?.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase() || 'C');
  protected readonly form = inject(FormBuilder).nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(100)]],
    date_of_birth: ['', [Validators.required, Validators.pattern(/^\d{4}-\d{2}-\d{2}$/)]],
    gender: ['', Validators.required],
  });

  constructor() {
    if (this.profile()) {
      this.resetDetails();
    }
    void this.auth.customerProfile().then(profile => {
      this.profile.set(profile);
      if (!this.form.dirty) this.resetDetails();
      const session = this.sessions.customer();
      if (session) this.sessions.acceptCustomer({ access_token: session.token, customer: profile });
    }).catch(() => {
      if (!this.profile()) this.request.error.set('Could not load profile details.');
    });
    // Phase 1 Wallet & Referrals disabled for now
    // void this.walletRequest.run(async () => this.wallet.set(await this.shops.customerWallet()));
    if (this.saved.ids().length) void this.savedRequest.run(async () => this.available.set(await this.shops.list()));
  }

  protected resetDetails(): void {
    const profile = this.profile();
    if (!profile) return;
    this.form.reset({ name: profile.name ?? '', date_of_birth: profile.date_of_birth ?? '', gender: profile.gender ?? '' });
    this.status.set('');
    this.request.error.set('');
  }

  protected save(): void {
    const { name, date_of_birth, gender } = this.form.getRawValue();
    if (this.form.invalid || name.trim().length < 2 || !date_of_birth) {
      this.request.error.set('Enter your name, date of birth, and a gender option.');
      return;
    }
    this.status.set('');
    void this.request.run(async () => {
      const profile = await this.auth.updateCustomerProfile({ name: name.trim(), date_of_birth, gender });
      this.profile.set(profile);
      this.resetDetails();
      const session = this.sessions.customer();
      if (session) this.sessions.acceptCustomer({ access_token: session.token, customer: profile });
      this.status.set('Personal details saved.');
    });
  }

  protected copyReferralCode(): void {
    const code = this.wallet()?.referral_code;
    if (!code) return;
    void navigator.clipboard?.writeText(code);
    this.walletNotice.set(`Referral code ${code} copied!`);
  }

  protected applyReferral(): void {
    const code = this.referralInput.value.trim().toUpperCase();
    if (code.length < 4) {
      this.walletRequest.error.set('Enter a valid referral code.');
      return;
    }
    this.walletNotice.set('');
    void this.walletRequest.run(async () => {
      const updated = await this.shops.applyReferral(code);
      this.wallet.set(updated);
      this.referralInput.setValue('');
      this.walletNotice.set(`Referral code applied! Complete your first service to unlock ₹${updated.referee_welcome_rupees} for you and ₹${updated.referrer_reward_rupees} for your friend.`);
    });
  }

  protected signOut(): void {
    this.sessions.clear('customer');
    void this.router.navigate(['/customer/auth']);
  }
}
