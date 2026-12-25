import { Component, computed, inject } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { SessionService } from '../../core/auth/session.service';
import { staffHome } from '../../core/auth/auth.models';
import { RequestFeedback } from '../../shared/request-feedback';
import { RequestState } from '../../shared/request-state';

@Component({
  imports: [ReactiveFormsModule, RequestFeedback],
  template: `
    <section class="partner partner-access wrap max-w-xl py-10">
      <div class="panel space-y-4">
        <h1 class="page-title">Account security</h1>
        <form class="grid gap-4" [formGroup]="form" (ngSubmit)="save()">
          <label>Current password<input type="password" formControlName="password" autocomplete="current-password" required></label>
          @if (needsPassword()) {
            <label>New password<input type="password" formControlName="newPassword" autocomplete="new-password" minlength="8" required></label>
          } @else {
            <label>New MPIN<input type="password" formControlName="mpin" inputmode="numeric" pattern="[0-9]{6}" required></label>
            <label>Confirm MPIN<input type="password" formControlName="confirmation" inputmode="numeric" pattern="[0-9]{6}" required></label>
          }
          <app-request-feedback [pending]="request.pending()" [error]="request.error()" />
          <button class="button" [disabled]="request.pending()">{{ needsPassword() ? 'Update password' : 'Save MPIN' }}</button>
        </form>
      </div>
    </section>
  `,
})
export class StaffSecurity {
  private readonly sessions = inject(SessionService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly request = new RequestState();
  protected readonly needsPassword = computed(() => {
    const session = this.sessions.staff();
    return session?.kind === 'staff' && session.needsPassword;
  });
  protected readonly form = inject(FormBuilder).nonNullable.group({
    password: ['', Validators.required], newPassword: [''], mpin: [''], confirmation: [''],
  });

  protected save(): void {
    const { password, newPassword, mpin, confirmation } = this.form.getRawValue();
    void this.request.run(async () => {
      if (this.needsPassword()) {
        await this.auth.changePassword(password, newPassword);
        this.sessions.finishSecurityStep('needsPassword');
      } else {
        await this.auth.setStaffMpin(mpin, confirmation, password);
        this.sessions.finishSecurityStep('needsMpin');
      }
      this.form.reset();
      const session = this.sessions.staff();
      if (session?.kind === 'staff' && staffHome(session) !== '/staff/security') {
        await this.router.navigate([staffHome(session)]);
      }
    });
  }
}
