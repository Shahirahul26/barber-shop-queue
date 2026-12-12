import { Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { SessionService } from '../core/auth/session.service';

@Component({
  selector: 'app-customer-header',
  imports: [RouterLink, RouterLinkActive],
  template: `
    <header class="sticky top-0 z-30 border-b border-outline bg-surface">
      <div class="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <a routerLink="/" class="flex items-center gap-2">
          <span class="grid size-9 place-items-center rounded-[8px] bg-primary text-accent" aria-hidden="true"><span class="material-symbols-outlined">content_cut</span></span>
          <span class="font-headline text-headline-md">GroomNize</span>
        </a>
        <nav aria-label="Customer navigation" class="flex flex-wrap items-center gap-x-4 gap-y-2 text-label-lg sm:gap-x-6">
          <a routerLink="/customer" routerLinkActive="text-primary underline underline-offset-4" [routerLinkActiveOptions]="{ exact: true }">Explore shops</a>
          @if (customer()) {
            <a routerLink="/customer/activity" routerLinkActive="text-primary underline underline-offset-4">My tickets</a>
            <a routerLink="/customer/profile" class="grid size-9 place-items-center rounded-full bg-surface-container font-semibold text-primary" aria-label="Customer profile">{{ initials() }}</a>
          } @else {
            <a class="button" routerLink="/customer/auth">Sign in</a>
          }
        </nav>
      </div>
    </header>
  `,
})
export class CustomerHeader {
  protected readonly customer = inject(SessionService).customer;
  protected readonly initials = computed(() => this.customer()?.name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase() || 'C');
}
