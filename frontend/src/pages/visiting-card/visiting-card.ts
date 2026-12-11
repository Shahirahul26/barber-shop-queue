import { Component, ViewEncapsulation, signal } from '@angular/core';
import { mediaPageFonts, PageView } from '../../page-view';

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
      links: [mediaPageFonts],
      scripts: [],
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
