import { Component, ViewEncapsulation } from '@angular/core';
import { dashboardFonts, PageView } from '../../page-view';
import { applyBranding } from '../../branding';

@Component({
  selector: 'app-admin',
  templateUrl: './admin.html',
  styleUrl: '../../theme/dashboard.css',
  encapsulation: ViewEncapsulation.None,
})
export class AdminPage extends PageView {
  constructor() {
    super({
      bodyClass: 'admin-page',
      links: [
        { rel: 'stylesheet', href: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css' },
        dashboardFonts,
      ],
      scripts: [
        { src: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js' },
      ],
    });
  }

  protected override async start(): Promise<void> {
    applyBranding();
    await import('./admin-controller');
  }
}
