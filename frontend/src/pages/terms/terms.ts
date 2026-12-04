import { Component, ViewEncapsulation } from '@angular/core';
import { PageView } from '../../page-view';
import { applyBranding } from '../../branding';

@Component({
  selector: 'app-terms',
  templateUrl: './terms.html',
  encapsulation: ViewEncapsulation.None,
})
export class TermsPage extends PageView {
  constructor() {
    super({
      bodyClass: 'legal-site',
      links: [
        { rel: 'stylesheet', href: '/static/styles.css?v=91' },
      ],
      scripts: [],
    });
  }

  protected override async start(): Promise<void> {
    applyBranding();
  }
}
