import { DOCUMENT } from '@angular/common';
import { afterNextRender, DestroyRef, inject } from '@angular/core';

export interface PageOptions {
  bodyClass: string;
  links: Record<string, string>[];
  scripts: Record<string, string>[];
}

export class PageView {
  protected readonly document = inject(DOCUMENT);
  protected readonly destroy = inject(DestroyRef);

  constructor(options: PageOptions) {
    const originalClass = this.document.body.className;
    this.document.body.className = options.bodyClass;
    const elements: HTMLElement[] = [];

    for (const attributes of options.links) {
      const link = this.document.createElement('link');
      for (const [name, value] of Object.entries(attributes)) link.setAttribute(name, value);
      this.document.head.append(link);
      elements.push(link);
    }

    this.destroy.onDestroy(() => {
      this.document.body.className = originalClass;
      for (const element of elements) element.remove();
    });
    afterNextRender(() => {
      for (const attributes of options.scripts) {
        const script = this.document.createElement('script');
        for (const [name, value] of Object.entries(attributes)) script.setAttribute(name, value);
        this.document.head.append(script);
        elements.push(script);
      }
      void Promise.resolve(this.start()).catch(console.error);
    });
  }

  protected start(): void | Promise<void> {}
}
