import { Component, ViewEncapsulation } from '@angular/core';
import { dashboardFonts, PageView } from '../../page-view';
import { applyBranding } from '../../branding';

@Component({
  selector: 'app-terms',
  templateUrl: './terms.html',
  styleUrl: '../../theme/dashboard.css',
  encapsulation: ViewEncapsulation.None,
})
export class TermsPage extends PageView {
  constructor() {
    super({
      bodyClass: 'legal-site',
      links: [
        dashboardFonts,
      ],
      scripts: [],
    });
  }

  protected override async start(): Promise<void> {
    applyBranding();
  }
}
