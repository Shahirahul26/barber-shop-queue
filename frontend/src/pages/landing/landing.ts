import { Component, ViewEncapsulation } from '@angular/core';
import { LandingBehavior } from '../../landing-behavior';

@Component({
  selector: 'app-landing',
  templateUrl: './landing.html',
  encapsulation: ViewEncapsulation.None,
})
export class LandingPage extends LandingBehavior {
  constructor() {
    super({
      bodyClass: 'customer-landing',
      links: [
        { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
        { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' },
        { href: 'https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Manrope:wght@500;600;700;800&display=swap', rel: 'stylesheet' },
        { rel: 'stylesheet', href: '/static/landing.css?v=5' },
      ],
      scripts: [],
    });
  }
}
