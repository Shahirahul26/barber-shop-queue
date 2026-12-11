import { Component, ViewEncapsulation } from '@angular/core';
import { dashboardFonts, PageView } from '../../page-view';
import { applyBranding } from '../../branding';

@Component({
  selector: 'app-staff',
  templateUrl: './staff.html',
  styleUrl: '../../theme/dashboard.css',
  encapsulation: ViewEncapsulation.None,
})
export class StaffPage extends PageView {
  constructor() {
    super({
      bodyClass: 'staff-page',
      links: [
        { rel: 'stylesheet', href: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css' },
        dashboardFonts,
      ],
      scripts: [
        { id: 'google-identity-script', src: 'https://accounts.google.com/gsi/client' },
        { src: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js' },
      ],
    });
  }

  protected override async start(): Promise<void> {
    applyBranding();
    await import('./staff-controller');
  }
}
