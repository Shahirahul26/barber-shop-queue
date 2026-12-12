import { Component, computed, inject, signal } from '@angular/core';
import { FormBuilder, FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Shop } from '../../core/api/shop.models';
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
})
export class Profile {
  private readonly auth = inject(AuthService);
  private readonly sessions = inject(SessionService);
  private readonly router = inject(Router);
  private readonly shops = inject(ShopsService);
  protected readonly saved = inject(SavedShopsService);
  protected readonly profile = signal<CustomerProfile | null>(null);
  protected readonly request = new RequestState();
  protected readonly savedRequest = new RequestState();
  protected readonly status = signal('');
  private readonly available = signal<Shop[]>([]);
  protected readonly savedShops = computed(() => this.available().filter(shop => this.saved.ids().includes(shop.id)));
  protected readonly initials = computed(() => this.profile()?.name?.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase() || 'C');
  protected readonly form = inject(FormBuilder).nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(100)]],
    age: new FormControl<number | null>(null, [Validators.required, Validators.min(5), Validators.max(110)]),
    gender: ['', Validators.required],
  });

  constructor() {
    void this.request.run(async () => {
      const profile = await this.auth.customerProfile();
      this.profile.set(profile);
      this.form.setValue({ name: profile.name ?? '', age: profile.age ?? null, gender: profile.gender ?? '' });
    });
    if (this.saved.ids().length) void this.savedRequest.run(async () => this.available.set(await this.shops.list()));
  }

  protected save(): void {
    const { name, age, gender } = this.form.getRawValue();
    if (this.form.invalid || name.trim().length < 2 || age === null || !Number.isInteger(age)) {
      this.request.error.set('Enter your name, a whole-number age from 5 to 110, and a gender option.');
      return;
    }
    this.status.set('');
    void this.request.run(async () => {
      const profile = await this.auth.updateCustomerProfile({ name: name.trim(), age, gender });
      this.profile.set(profile);
      const session = this.sessions.customer();
      if (session) this.sessions.acceptCustomer({ access_token: session.token, customer: profile });
      this.status.set('Personal details saved.');
    });
  }

  protected signOut(): void {
    this.sessions.clear('customer');
    void this.router.navigate(['/customer/auth']);
  }
}
