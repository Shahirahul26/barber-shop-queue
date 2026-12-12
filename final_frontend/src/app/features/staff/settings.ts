import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { AuthService } from '../../core/auth/auth.service';
import { RequestFeedback } from '../../shared/request-feedback';
import { RequestState } from '../../shared/request-state';
import { ShopPage } from './shop-page';

@Component({ imports: [ShopPage, ReactiveFormsModule, RequestFeedback], template: `
  <app-shop-page title="Account Settings">
    <app-request-feedback [pending]="request.pending()" [error]="request.error()" />
    @if (notice()) { <p role="status" class="pill">{{ notice() }}</p> }
    <section class="grid items-start gap-4 lg:grid-cols-2">
      <form class="panel grid gap-4" [formGroup]="mpin" (ngSubmit)="saveMpin()">
        <h2 class="font-headline text-headline-md">Change MPIN</h2>
        <label>Current MPIN or account password<input type="password" formControlName="credential" required autocomplete="current-password"></label>
        <label>New 6-digit MPIN<input type="password" inputmode="numeric" maxlength="6" formControlName="pin" required></label>
        <label>Confirm MPIN<input type="password" inputmode="numeric" maxlength="6" formControlName="confirmation" required></label>
        <button class="button !bg-accent !text-on-accent" [disabled]="request.pending()">Save MPIN</button>
      </form>
      <form class="panel grid gap-4" [formGroup]="password" (ngSubmit)="savePassword()">
        <h2 class="font-headline text-headline-md">Reset my password</h2>
        <label>Current password<input type="password" formControlName="current" required autocomplete="current-password"></label>
        <label>New password<input type="password" formControlName="next" required autocomplete="new-password"></label>
        <label>Confirm new password<input type="password" formControlName="confirmation" required autocomplete="new-password"></label>
        <button class="button !bg-accent !text-on-accent" [disabled]="request.pending()">Reset password</button>
      </form>
    </section>
    <form class="panel grid max-w-2xl gap-4" [formGroup]="email" (ngSubmit)="sendReset()">
      <h2 class="font-headline text-headline-md">Email me a reset link</h2>
      <label>Registered email or phone<input formControlName="identifier" required autocomplete="username"></label>
      <button class="button-outline justify-self-start" [disabled]="request.pending()">Send reset email</button>
    </form>
  </app-shop-page>
` })
export class Settings {
  private readonly api = inject(AuthService);
  private readonly forms = inject(FormBuilder).nonNullable;
  protected readonly request = new RequestState();
  protected readonly notice = signal('');
  protected readonly mpin = this.forms.group({
    credential: ['', Validators.required],
    pin: ['', [Validators.required, Validators.pattern(/^\d{6}$/)]],
    confirmation: ['', Validators.required],
  });
  protected readonly password = this.forms.group({
    current: ['', Validators.required], next: ['', [Validators.required, Validators.minLength(8), Validators.maxLength(128)]], confirmation: ['', Validators.required],
  });
  protected readonly email = this.forms.group({ identifier: ['', [Validators.required, Validators.minLength(3)]] });

  protected saveMpin(): void {
    const { credential, pin, confirmation } = this.mpin.getRawValue();
    if (this.mpin.invalid || pin !== confirmation) { this.request.error.set('Enter your current credential and matching 6-digit MPINs.'); return; }
    void this.request.run(async () => {
      this.notice.set((await this.api.changeStaffMpin(pin, confirmation, credential)).message);
      this.mpin.reset();
    });
  }

  protected savePassword(): void {
    const { current, next, confirmation } = this.password.getRawValue();
    if (this.password.invalid || next !== confirmation) { this.request.error.set('Enter your current password and matching new passwords of at least 8 characters.'); return; }
    void this.request.run(async () => {
      await this.api.changePassword(current, next);
      this.notice.set('Password updated.');
      this.password.reset();
    });
  }

  protected sendReset(): void {
    if (this.email.invalid) { this.request.error.set('Enter your registered email address or phone number.'); return; }
    void this.request.run(async () => this.notice.set((await this.api.requestPasswordReset(this.email.controls.identifier.value.trim())).message));
  }
}
