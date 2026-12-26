import { NgTemplateOutlet } from '@angular/common';
import { Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ShopLinks } from './shop-links';

export type ShopTab = 'queue' | 'appointments' | 'walkIn';

@Component({
  selector: 'aside[appShopRail]',
  imports: [NgTemplateOutlet, RouterLink, ShopLinks],
  host: { class: 'shop-rail' },
  template: `
      <div class="shop-brand">
        <a routerLink="/" aria-label="GroomNize home"><img src="/static/groomnize-icon.png" alt="" width="38" height="38"></a>
        <div class="min-w-0 flex-1">
          <span>GroomNize · Partner</span>
          <a routerLink="/staff/dashboard">{{ shopName() || 'My Salon' }}</a>
        </div>
        <button type="button" class="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-xl border border-white/30 bg-white/10 px-2.5 py-1 text-xs font-semibold text-white lg:hidden" (click)="logout.emit()" aria-label="Log out">
          <span class="material-symbols-outlined text-base!" aria-hidden="true">logout</span>Logout
        </button>
      </div>
      <nav class="operations" aria-label="Shop operations" (click)="menu.open = false">
        @for (item of operations; track item.id) {
          @if (item.id !== 'walkIn' || canWalkIn()) {
            <ng-template #label>
              <svg aria-hidden="true" viewBox="0 0 24 24"><path [attr.d]="item.path"/></svg>
              <span>{{ item.label }}</span>
              @if (item.id === 'queue' && waiting() !== null) { <small>{{ waiting() }}</small> }
              @if (item.id === 'appointments' && appointments() !== null) { <small>{{ appointments() }}</small> }
            </ng-template>
            @if (tab()) {
              <button type="button" [attr.aria-pressed]="tab() === item.id" [disabled]="pending()" (click)="selected.emit(item.id)">
                <ng-container [ngTemplateOutlet]="label" />
              </button>
            } @else {
              <a routerLink="/staff/dashboard" [queryParams]="item.query">
                <ng-container [ngTemplateOutlet]="label" />
              </a>
            }
          }
        }
      </nav>
      <ng-template #links>
        <app-shop-links />
        @if (shopId() !== null) { <a [routerLink]="['/customer/shops', shopId()]">Customer view</a> }
        <button type="button" (click)="logout.emit()">Log out</button>
      </ng-template>
      <details #menu class="mobile-menu" (keydown.escape)="menu.open = false">
        <summary>Menu <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 5h16M4 12h16M4 19h16"/></svg></summary>
        <div class="account-links"><ng-container [ngTemplateOutlet]="links" /></div>
      </details>
      <div class="desktop-menu account-links"><ng-container [ngTemplateOutlet]="links" /></div>
  `,
})
export class ShopRail {
  readonly shopName = input<string>();
  readonly shopId = input<number | null>(null);
  readonly canWalkIn = input.required<boolean>();
  readonly tab = input<ShopTab>();
  readonly pending = input(false);
  readonly waiting = input<number | null>(null);
  readonly appointments = input<number | null>(null);
  readonly selected = output<ShopTab>();
  readonly logout = output<void>();

  protected readonly operations = [
    { id: 'queue', label: 'Live queue', query: null, path: 'M8 6h13M8 12h13M8 18h13M3 6h1M3 12h1M3 18h1' },
    { id: 'appointments', label: 'Appointments', query: { view: 'appointments' }, path: 'M4 5h16v16H4zM8 3v4m8-4v4M4 10h16M9 15h6' },
    { id: 'walkIn', label: 'Walk-in', query: { view: 'token' }, path: 'M12 4v16M4 12h16' },
  ] as const;
}
