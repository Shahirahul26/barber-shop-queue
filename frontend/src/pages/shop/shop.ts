import { Component, ViewEncapsulation } from '@angular/core';
import { PageView } from '../../page-view';

@Component({
  selector: 'app-shop',
  templateUrl: './shop.html',
  encapsulation: ViewEncapsulation.None,
  styleUrl: './shop.css',
})
export class ShopPage extends PageView {
  constructor() {
    super({
      bodyClass: 'shop-landing',
      links: [
        { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
        { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' },
        { href: 'https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Manrope:wght@500;600;700;800;900&display=swap', rel: 'stylesheet' },
        { rel: 'stylesheet', href: '/static/landing.css?v=5' },
      ],
      scripts: [],
    });
  }
  readonly year = new Date().getFullYear();
}
