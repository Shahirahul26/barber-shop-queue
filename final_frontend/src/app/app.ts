import { Component, inject, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { SessionKind, staffHome } from './core/auth/auth.models';
import { SessionService } from './core/auth/session.service';

@Component({
  selector: 'app-root',
  imports: [RouterLink, RouterLinkActive, RouterOutlet],
  template: `
    @if (!standaloneLayout()) {
    <a class="sr-only focus:not-sr-only focus:p-3" href="#main">Skip to content</a>
    <header class="border-b border-outline bg-surface text-ink">
      <div class="wrap flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4">
        <a routerLink="/" class="flex items-center gap-2.5 text-lg font-bold tracking-tight">
          <img src="/static/groomnize-icon.png" alt="" width="34" height="34" class="rounded-lg"> GroomNize
        </a>
        <nav aria-label="Main navigation" class="flex flex-wrap gap-x-4 gap-y-2 text-sm">
          <a routerLink="/customer" routerLinkActive="text-emerald-800 underline underline-offset-4">Find a shop</a>
          @if (sessions.customer()) {
            <a routerLink="/customer/activity" routerLinkActive="text-emerald-800 underline underline-offset-4">My visits</a>
            <button (click)="signOut('customer')">Customer sign out</button>
          } @else {
            <a routerLink="/customer/auth">Customer sign in</a>
          }
          @if (sessions.staff(); as staff) {
            @if (staff.kind === 'staff') {
              <a [routerLink]="staffHome(staff)">{{ staff.admin ? 'Admin' : 'Shop dashboard' }}</a>
              <button (click)="signOut('staff')">Staff sign out</button>
            }
          } @else {
            <a routerLink="/staff">Staff sign in</a>
          }
        </nav>
      </div>
    </header>
    }
    <div id="main" [class.min-h-[70vh]]="!standaloneLayout()" [attr.role]="standaloneLayout() ? null : 'main'">
      <router-outlet (activate)="updateLayout()" />
    </div>
    @if (!standaloneLayout()) {
    <footer class="mt-12 border-t border-outline">
      <div class="wrap flex flex-wrap items-center justify-between gap-4 py-6 text-sm text-ink-muted">
        <span>GroomNize</span>
        <div class="flex flex-wrap gap-4">
          <a class="link" routerLink="/terms">Terms</a>
          <a class="link" routerLink="/privacy">Privacy</a>
          <a class="link" routerLink="/refund-policy">Refund Policy</a>
        </div>
      </div>
    </footer>
    }
  `,
})
export class App {
  protected readonly sessions = inject(SessionService);
  protected readonly staffHome = staffHome;
  private readonly router = inject(Router);
  protected readonly standaloneLayout = signal(['/', '/customer/auth'].includes(window.location.pathname.replace(/\/$/, '') || '/'));

  protected updateLayout(): void {
    let route = this.router.routerState.snapshot.root;
    while (route.firstChild) route = route.firstChild;
    this.standaloneLayout.set(route.data['standaloneLayout'] === true);
  }

  protected signOut(kind: SessionKind): void {
    this.sessions.clear(kind);
    void this.router.navigate([kind === 'customer' ? '/customer' : '/staff']);
  }
}
