import { Component, ViewEncapsulation, signal } from '@angular/core';
import { PageView } from '../../page-view';

@Component({
  selector: 'app-visiting-card',
  templateUrl: './visiting-card.html',
  encapsulation: ViewEncapsulation.None,
  styleUrl: './visiting-card.css',
})
export class VisitingCardPage extends PageView {
  constructor() {
    super({
      bodyClass: '',
      links: [],
      scripts: [
        { src: 'https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js' },
      ],
    });
  }
  readonly flipped = signal(false);

  flip(): void {
    this.flipped.update((flipped) => !flipped);
  }

  print(): void {
    window.print();
  }
}
