import { Component, ViewEncapsulation } from '@angular/core';
import { PageView } from '../../page-view';
import { applyBranding } from '../../branding';

@Component({
  selector: 'app-customer',
  templateUrl: './customer.html',
  encapsulation: ViewEncapsulation.None,
})
export class CustomerPage extends PageView {
  constructor() {
    super({
      bodyClass: 'customer-page',
      links: [
        { rel: 'manifest', href: '/manifest.webmanifest' },
        { rel: 'stylesheet', href: '/static/styles.css?v=91' },
      ],
      scripts: [],
    });
  }

  protected override async start(): Promise<void> {
    applyBranding();
    await import('./customer-controller');
  }
}
