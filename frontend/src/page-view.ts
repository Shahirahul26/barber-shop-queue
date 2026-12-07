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
    const stylesheetPromises: Promise<void>[] = [];

    for (const attributes of options.links) {
      const link = this.document.createElement('link');
      for (const [name, value] of Object.entries(attributes)) link.setAttribute(name, value);
      if (attributes['rel'] === 'stylesheet') {
        const href = attributes['href'];
        const alreadyLoaded = href && Array.from(this.document.head.querySelectorAll('link[rel="stylesheet"]')).some((existing) => (existing as HTMLLinkElement).getAttribute('href') === href && Boolean((existing as HTMLLinkElement).sheet));
        if (!alreadyLoaded) {
          stylesheetPromises.push(
            new Promise<void>((resolve) => {
              link.addEventListener('load', () => resolve(), { once: true });
              link.addEventListener('error', () => resolve(), { once: true });
              if (link.sheet) resolve();
            })
          );
        }
      }
      this.document.head.append(link);
      elements.push(link);
    }

    if (stylesheetPromises.length > 0) {
      const body = this.document.body;
      body.style.opacity = '0';
      const reveal = () => {
        body.style.transition = 'opacity 0.1s ease-out';
        body.style.opacity = '1';
      };
      const timer = setTimeout(reveal, 200);
      Promise.all(stylesheetPromises).then(() => {
        clearTimeout(timer);
        reveal();
      });
    }

    this.destroy.onDestroy(() => {
      this.document.body.className = originalClass;
      this.document.body.style.opacity = '';
      this.document.body.style.transition = '';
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
