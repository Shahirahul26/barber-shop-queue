import { Component, ViewEncapsulation } from '@angular/core';
import { PageView } from '../../page-view';
import { applyBranding } from '../../branding';

@Component({
  selector: 'app-staff',
  templateUrl: './staff.html',
  encapsulation: ViewEncapsulation.None,
})
export class StaffPage extends PageView {
  constructor() {
    super({
      bodyClass: 'staff-page',
      links: [
        { rel: 'stylesheet', href: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css' },
        { rel: 'stylesheet', href: '/static/styles.css?v=90' },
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
