import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { SessionService } from '../../core/auth/session.service';
import { staffHome } from '../../core/auth/auth.models';
import { RequestState } from '../../shared/request-state';
import { RequestFeedback } from '../../shared/request-feedback';

type Mode = 'password' | 'mpin' | 'forgot' | 'reset';

@Component({
  imports: [ReactiveFormsModule, RouterLink, RequestFeedback],
  template: `
    <section [class.partner]="!adminLogin" [class.partner-access]="!adminLogin" class="wrap max-w-xl py-10">
      <div class="panel space-y-5">
        @if (!adminLogin) { <p class="access-label">Partner portal</p> }
        <h1 class="page-title">{{ mode() === 'reset' ? 'Choose a new password' : mode() === 'forgot' ? 'Reset password' : adminLogin ? 'Platform admin sign in' : 'Staff sign in' }}</h1>
        @if (mode() === 'password' || mode() === 'mpin') {
          <div class="auth-choice flex flex-wrap gap-2">
            <button [class]="mode() === 'password' ? 'button' : 'button-outline'" (click)="setMode('password')" [disabled]="request.pending()">Password</button>
            <button [class]="mode() === 'mpin' ? 'button' : 'button-outline'" (click)="setMode('mpin')" [disabled]="request.pending()">MPIN</button>
          </div>
        }
        <form class="grid gap-4" [formGroup]="form" (ngSubmit)="submit()">
          @if (mode() !== 'reset') { <label>Email or phone<input formControlName="identifier" autocomplete="username" required></label> }
          @if (mode() === 'password' || mode() === 'reset') {
            <label>{{ mode() === 'reset' ? 'New password' : 'Password' }}
              <input type="password" formControlName="password" [attr.autocomplete]="mode() === 'reset' ? 'new-password' : 'current-password'" minlength="8" required>
            </label>
          }
          @if (mode() === 'mpin') { <label>6-digit MPIN<input type="password" formControlName="mpin" inputmode="numeric" pattern="[0-9]{6}" required></label> }
          <app-request-feedback [pending]="request.pending()" [error]="request.error()" />
          @if (notice()) { <p role="status">{{ notice() }}</p> }
          <button class="button" [disabled]="request.pending()">{{ mode() === 'reset' ? 'Save password' : mode() === 'forgot' ? 'Send reset link' : 'Sign in' }}</button>
        </form>
        <div class="flex flex-wrap justify-between gap-3 text-sm">
          @if (mode() === 'forgot' || mode() === 'reset') {
            <button class="link" (click)="setMode('password')" [disabled]="request.pending()">Back to sign in</button>
          } @else {
            <button class="link" (click)="setMode('forgot')" [disabled]="request.pending()">Forgot password?</button>
            @if (!adminLogin) { <a class="link" routerLink="/staff/register">Register a new shop</a> }
          }
        </div>
      </div>
    </section>
  `,
})
export class StaffAuth {
  private readonly auth = inject(AuthService);
  private readonly sessions = inject(SessionService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected readonly adminLogin = this.route.snapshot.data['adminLogin'] === true;
  private readonly resetToken = this.route.snapshot.queryParamMap.get('reset_token');
  protected readonly mode = signal<Mode>(this.resetToken ? 'reset' : 'password');
  protected readonly notice = signal('');
  protected readonly request = new RequestState();
  protected readonly form = inject(FormBuilder).nonNullable.group({
    identifier: [this.sessions.lastIdentifier('staff'), Validators.minLength(3)],
    password: ['', Validators.minLength(8)],
    mpin: [''],
  });

  constructor() {
    const query = this.route.snapshot.queryParamMap;
    const token = query.get('invite_token');
    if (token) {
      void this.router.navigate(['/staff/invite'], { queryParams: { token }, replaceUrl: true });
      return;
    }
    if (!this.resetToken && (query.get('auth') === 'signup' || query.get('mode') === 'register')) {
      void this.router.navigate(['/staff/register'], { replaceUrl: true });
    }
  }

  protected setMode(mode: Mode): void {
    this.mode.set(mode);
    this.request.error.set('');
    this.notice.set('');
  }

  protected submit(): void {
    const { identifier, password, mpin } = this.form.getRawValue();
    const mode = this.mode();
    void this.request.run(async () => {
      if (mode === 'forgot') {
        this.notice.set((await this.auth.requestPasswordReset(identifier.trim())).message);
        return;
      }
      if (mode === 'reset' && this.resetToken) {
        const response = await this.auth.resetPassword(this.resetToken, password);
        this.setMode('password');
        this.form.controls.password.reset();
        this.notice.set(response.message);
        void this.router.navigate(['/staff'], { replaceUrl: true });
        return;
      }
      const response = mode === 'mpin' ? await this.auth.signInStaffMpin(identifier.trim(), mpin) :
        await this.auth.signInStaff(identifier.trim(), password);
      if (this.adminLogin && !response.is_platform_admin) {
        throw new Error('Sign in with a platform administrator account to access this page.');
      }
      this.sessions.saveLastIdentifier('staff', identifier.trim());
      this.sessions.acceptStaff(response);
      const session = this.sessions.staff();
      if (session?.kind === 'staff') await this.router.navigate([staffHome(session)]);
    });
  }
}
