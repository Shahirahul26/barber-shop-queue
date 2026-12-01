import { Component, ViewEncapsulation, signal } from '@angular/core';
import { PageView } from '../../page-view';

@Component({
  selector: 'app-presentation',
  templateUrl: './presentation.html',
  encapsulation: ViewEncapsulation.None,
  styleUrl: './presentation.css',
  host: { '(window:keydown)': 'handleKey($event)' },
})
export class PresentationPage extends PageView {
  constructor() {
    super({
      bodyClass: 'antialiased',
      links: [],
      scripts: [
        { src: 'https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js' },
      ],
    });
  }
  readonly slides = [1, 2, 3, 4, 5, 6, 7, 8];
  readonly current = signal(1);

  move(step: number): void {
    this.current.update((current) => Math.max(1, Math.min(this.slides.length, current + step)));
  }

  handleKey(event: KeyboardEvent): void {
    if (['ArrowRight', ' ', 'PageDown'].includes(event.key) && event.target === document.body) {
      event.preventDefault();
      this.move(1);
    } else if (['ArrowLeft', 'PageUp'].includes(event.key)) {
      this.move(-1);
    }
  }

  print(): void {
    window.print();
  }
}
