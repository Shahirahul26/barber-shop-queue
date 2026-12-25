import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { RequestState } from '../../shared/request-state';
import { RequestFeedback } from '../../shared/request-feedback';

@Component({
  imports: [ReactiveFormsModule, RouterLink, RequestFeedback],
  template: `
    <section class="partner partner-access wrap max-w-lg py-10"><div class="panel grid gap-4">
      <h1 class="page-title">Shop invitation</h1>
      @if (invite(); as item) {
        <p>Join {{ item.shop_name }} as {{ item.role }}.</p>
        @if (!notice()) {
          <form class="grid gap-3" [formGroup]="form" (ngSubmit)="respond('approve')">
            <label>Choose a password<input type="password" formControlName="password" minlength="8" required autocomplete="new-password"></label>
            <button class="button" [disabled]="request.pending() || form.invalid">Accept invitation</button>
          </form>
          <button class="button-outline" [disabled]="request.pending()" (click)="respond('reject')">Decline invitation</button>
        }
      }
      @if (notice()) { <p role="status">{{ notice() }}</p><a class="link" routerLink="/staff">Staff sign in</a> }
      <app-request-feedback [pending]="request.pending()" [error]="request.error()" />
    </div></section>
  `,
})
export class StaffInvite {
  private readonly http = inject(HttpClient);
  private readonly token = inject(ActivatedRoute).snapshot.queryParamMap.get('token') ?? '';
  private readonly endpoint = '/api/team-invitations/' + encodeURIComponent(this.token);
  protected readonly request = new RequestState();
  protected readonly invite = signal<{ shop_name: string; role: string } | null>(null);
  protected readonly notice = signal('');
  protected readonly form = inject(FormBuilder).nonNullable.group({ password: ['', [Validators.required, Validators.minLength(8), Validators.maxLength(128)]] });

  constructor() {
    if (!this.token) { this.request.error.set('This invitation link is incomplete.'); return; }
    void this.request.run(async () => this.invite.set(await firstValueFrom(this.http.get<{ shop_name: string; role: string }>(this.endpoint))));
  }

  protected respond(action: 'approve' | 'reject'): void {
    if (action === 'approve' && this.form.invalid) return;
    void this.request.run(async () => {
      const result = await firstValueFrom(this.http.post<{ message: string }>(this.endpoint + '/respond', {
        action, password: action === 'approve' ? this.form.controls.password.value : undefined,
      }));
      this.form.reset();
      this.notice.set(result.message);
    });
  }
}
