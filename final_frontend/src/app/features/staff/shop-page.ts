import { Component, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ShopsService } from '../../core/api/shops.service';
import { SessionService } from '../../core/auth/session.service';
import { ShopRail } from './shop-rail';

@Component({
  selector: 'app-shop-page',
  imports: [ShopRail],
  template: `
    <div class="partner workspace">
      <aside appShopRail [shopName]="shopName()" [canWalkIn]="canWalkIn" [appointments]="appointmentCount()"
        (logout)="signOut()"></aside>
      <div class="shop-content">
        <header class="work-heading"><div><p>Shop management</p><h1>{{ title() }}</h1></div></header>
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
