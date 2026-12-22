import { Component, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ShopsService } from '../../core/api/shops.service';
import { SessionService } from '../../core/auth/session.service';
import { ShopLinks } from './shop-links';

@Component({
  selector: 'app-shop-page',
  imports: [RouterLink, ShopLinks],
  template: `
    <div class="min-h-dvh bg-surface lg:grid lg:grid-cols-[16rem_minmax(0,1fr)]">
      <aside class="sidebar-5d sticky top-0 z-30 p-4 pt-[max(1rem,env(safe-area-inset-top))] text-white lg:h-dvh lg:overflow-y-auto lg:border-r lg:border-white/10 lg:p-6">
        <div class="min-w-0">
          <a routerLink="/staff/dashboard" class="block font-display text-2xl leading-tight tracking-tight text-accent wrap-break-word hover:opacity-90">{{ shopName() || 'My Salon' }}</a>
          <a routerLink="/" class="mt-1 inline-flex items-center gap-1.5 text-xs text-white/70 transition-colors hover:text-white">
            <img src="/static/groomnize-icon.png" alt="GroomNize" width="18" height="18" class="size-4.5 rounded-[4px] object-cover">
            <span>GroomNize · Partner portal</span>
          </a>
        </div>
        <nav aria-label="Shop operations" class="mt-3 flex flex-wrap gap-2 text-label-lg lg:flex-col">
          <a class="rounded-lg px-2 py-2 hover:bg-primary-container" routerLink="/staff/dashboard">Live queue</a>
          <a class="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-primary-container" routerLink="/staff/dashboard" [queryParams]="{ view: 'appointments' }">
            Appointments
            @if (appointmentCount() !== null) {
              <span class="ml-auto rounded-full bg-white/20 px-2 text-mono-sm">{{ appointmentCount() }}</span>
            }
          </a>
          @if (canWalkIn) { <a class="rounded-lg px-2 py-2 hover:bg-primary-container" routerLink="/staff/dashboard" [queryParams]="{ view: 'token' }">Generate token</a> }
        </nav>
        <div class="mt-3 hidden border-t border-white/20 pt-3 lg:block"><app-shop-links /></div>
        <details class="mt-2 rounded-xl bg-primary-deep/45 p-2 text-label-lg lg:hidden">
          <summary class="cursor-pointer px-2">My account</summary><app-shop-links />
          <button type="button" class="px-2 py-2" (click)="signOut()">Log out</button>
        </details>
        <button type="button" class="mt-3 hidden rounded-lg px-2 py-2 text-label-lg hover:underline lg:block" (click)="signOut()">Log out</button>
      </aside>
      <div class="min-w-0">
        <header class="border-b border-outline bg-surface px-4 py-4 sm:px-8">
          <h1 class="font-headline text-headline-[24px]-mobile sm:text-headline-[30px]">{{ title() }}</h1>
        </header>
        <main class="grid max-w-6xl gap-4 p-4 sm:p-8"><ng-content /></main>
      </div>
    </div>
  `,
})
export class ShopPage {
  readonly title = input.required<string>();
  private readonly sessions = inject(SessionService);
  private readonly router = inject(Router);
  private readonly staff = this.sessions.staff();
  protected readonly canWalkIn = this.staff?.kind === 'staff' && this.staff.role !== 'barber';
  protected readonly appointmentCount = signal<number | null>(null);
  protected readonly shopName = signal<string>('');

  constructor() {
    const api = inject(ShopsService);
    const shopId = this.sessions.effectiveShopId();
    if (shopId !== null) {
      void api.shop(shopId).then(shop => this.shopName.set(shop.name)).catch(() => {});
      void api.staffAppointments(shopId).then(items => this.appointmentCount.set(items.length)).catch(() => {
        this.appointmentCount.set(null);
      });
    }
  }

  protected signOut(): void {
    this.sessions.clear('staff');
    void this.router.navigate(['/staff']);
  }
}
