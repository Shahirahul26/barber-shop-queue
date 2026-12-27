import { Component, computed, inject, input } from '@angular/core';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { SessionService } from '../core/auth/session.service';

@Component({
  selector: 'app-customer-header',
  imports: [RouterLink, RouterLinkActive],
  template: `
    <header class="guest-header" [class.shop-header]="shopName()">
      @if (shopName(); as name) {
        <div class="shop-identity">
          <span class="shop-monogram" aria-hidden="true">{{ shopInitials() }}</span>
          <div>
            <h1>{{ name }}</h1>
            <a routerLink="/">Powered by GroomNize</a>
          </div>
        </div>
      } @else {
        <a class="guest-brand" routerLink="/">
          <img src="/static/groomnize-icon.png" alt="" width="34" height="34">GroomNize
        </a>
      }
      <nav aria-label="Customer navigation" [class.signed-in]="customer()">
        <!-- <a routerLink="/customer" routerLinkActive="current" ariaCurrentWhenActive="page"
           [routerLinkActiveOptions]="{ paths: 'exact', queryParams: 'ignored', matrixParams: 'ignored', fragment: 'ignored' }">
          <svg class="guest-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0M15 15l6 6"/></svg>Explore
        </a> -->
        @if (customer()) {
          <a routerLink="/customer/activity" routerLinkActive="current" ariaCurrentWhenActive="page"><svg class="guest-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M2 5h20v5a2 2 0 0 0 0 4v5H2v-5a2 2 0 0 0 0-4zM15 6v2m0 3v2m0 3v2"/></svg>My visits</a>
          <a routerLink="/customer/profile" routerLinkActive="current" ariaCurrentWhenActive="page"><span>{{ initials() }}</span>Profile</a>
          <!-- <button type="button" class="inline-flex min-h-9 items-center gap-1 rounded-xl border border-error/30 bg-red-50 px-2.5 py-1 text-xs font-semibold text-error hover:bg-red-100" (click)="signOut()" aria-label="Log out">
            <span class="material-symbols-outlined text-base!" aria-hidden="true">logout</span><span>Logout</span>
          </button> -->
        } @else {
          <a class="guest-login" routerLink="/customer/auth">Sign in</a>
        }
      </nav>
    </header>
  `,
})
export class CustomerHeader {
  readonly shopName = input<string>();
  private readonly sessions = inject(SessionService);
  private readonly router = inject(Router);
  protected readonly shopInitials = computed(() =>
    this.shopName()?.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu)
      ?.slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase() || '•'
  );
  protected readonly customer = this.sessions.customer;
  protected readonly initials = computed(() => this.customer()?.name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase() || 'C');

  protected signOut(): void {
    this.sessions.clear('customer');
    void this.router.navigate(['/customer/auth']);
  }
}
