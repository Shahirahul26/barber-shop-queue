import { Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { canManageShop } from '../../core/auth/auth.models';
import { SessionService } from '../../core/auth/session.service';

@Component({
  selector: 'app-shop-links',
  imports: [RouterLink, RouterLinkActive],
  template: `
    <nav aria-label="Shop account" class="grid gap-1 text-label-lg">
      @for (link of links; track link.path) {
        <a [routerLink]="link.path" routerLinkActive="bg-accent text-on-accent" class="flex items-center gap-2 rounded-lg px-2 py-2 hover:underline">
          <svg aria-hidden="true" viewBox="0 0 24 24"><path [attr.d]="link.icon"/></svg>{{ link.label }}
        </a>
      }
    </nav>
  `,
})
export class ShopLinks {
  private readonly staff = inject(SessionService).staff();
  private readonly isAdmin = this.staff?.kind === 'staff' && this.staff.admin;
  private readonly manager = this.staff?.kind === 'staff' && canManageShop(this.staff);
  protected readonly links = [
    ...(this.isAdmin ? [{ path: '/admin', label: 'All shops (Admin)', icon: 'M3 21V4h11v17M7 8h3M7 12h3M14 10h7v11H2', manage: false }] : []),
    { path: '/staff/services', label: 'Services', icon: 'M12 21Q2 21 2 9Q12 10 12 21Q22 21 22 9Q12 10 12 21M7 10Q7 6 12 2Q17 6 17 10', manage: true },
    { path: '/staff/packages', label: 'Packages', icon: 'M3 4h18v5H3zM5 9v12h14V9M10 13h4', manage: true },
    { path: '/staff/team', label: 'Team & staff', icon: 'M3 6h18v15H3zM9 3h6v5H9zM7 12h5M7 16h10', manage: true },
    { path: '/staff/offers', label: 'Offers & broadcast', icon: 'M3 9h6l11-5v16L9 15H3zM6 15l2 6h3l-1-5', manage: true },
    { path: '/staff/analytics', label: 'Analytics', icon: 'M4 20V10h3v10zM11 20V4h3v16zM18 20V7h3v13z', manage: false },
    { path: '/staff/settings', label: 'Settings', icon: 'M3 7h4m4 0h10M3 17h10m4 0h4M7 4h4v6H7zM13 14h4v6h-4z', manage: false },
    { path: '/staff/details', label: 'Shop details & QR', icon: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h4v4m-7 0h2', manage: true },
    { path: '/staff/profile', label: 'Profile', icon: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21a8 7 0 0 1 16 0z', manage: false },
    { path: '/contact', label: 'Contact us', icon: 'M3 15v-3a9 9 0 0 1 18 0v4q0 5-8 5M3 11h4v6H3zM17 11h4v6h-4z', manage: false },
  ].filter(link => !link.manage || this.manager);
}
