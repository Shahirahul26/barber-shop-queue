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
          <span class="material-symbols-outlined text-lg" aria-hidden="true">{{ link.icon }}</span>{{ link.label }}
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
    ...(this.isAdmin ? [{ path: '/admin', label: 'All shops (Admin)', icon: 'admin_panel_settings', manage: false }] : []),
    { path: '/staff/services', label: 'Services', icon: 'spa', manage: true },
    { path: '/staff/packages', label: 'Packages', icon: 'inventory_2', manage: true },
    { path: '/staff/team', label: 'Team & staff', icon: 'badge', manage: true },
    { path: '/staff/offers', label: 'Offers & broadcast', icon: 'campaign', manage: true },
    { path: '/staff/analytics', label: 'Analytics', icon: 'bar_chart', manage: false },
    { path: '/staff/settings', label: 'Settings', icon: 'settings', manage: false },
    { path: '/staff/details', label: 'Shop details & QR', icon: 'qr_code_2', manage: true },
    { path: '/staff/profile', label: 'Profile', icon: 'person', manage: false },
    { path: '/contact', label: 'Contact us', icon: 'support_agent', manage: false },
  ].filter(link => !link.manage || this.manager);
}
