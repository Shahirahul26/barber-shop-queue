import { Component, ViewEncapsulation } from '@angular/core';
import { dashboardFonts, PageView } from '../../page-view';
import { applyBranding } from '../../branding';

@Component({
  selector: 'app-customer',
  templateUrl: './customer.html',
  styleUrl: '../../theme/dashboard.css',
  encapsulation: ViewEncapsulation.None,
})
export class CustomerPage extends PageView {
  constructor() {
    super({
      bodyClass: 'customer-page',
      links: [
        { rel: 'manifest', href: '/manifest.webmanifest' },
        dashboardFonts,
      ],
      scripts: [],
    });
  }

  protected override async start(): Promise<void> {
    applyBranding();
    await import('./customer-controller');
  }
}
