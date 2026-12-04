import { HttpClient } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { inject, signal } from '@angular/core';
import { PageView } from './page-view';

interface Feedback {
  stars: number;
  comment: string;
  shop_name: string;
}

export class LandingBehavior extends PageView {
  private readonly http = inject(HttpClient);
  private timer: ReturnType<typeof setInterval> | undefined;
  readonly feedback = signal<Feedback[]>([]);
  readonly index = signal(0);
  readonly brand = signal('GroomNize');
  readonly accessRole = signal<'customer' | 'partner'>('customer');
  readonly year = new Date().getFullYear();

  setAccessRole(role: 'customer' | 'partner'): void {
    this.accessRole.set(role);
  }

  protected override start(): void {
    const shop = new URLSearchParams(location.search).get('shop');
    if (shop) {
      location.replace('/customer?shop=' + encodeURIComponent(shop));
      return;
    }
    this.destroy.onDestroy(() => clearInterval(this.timer));
    this.http.get<Feedback[]>('/api/feedback').pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: (items) => {
        this.feedback.set(items);
        this.restart();
      },
      error: () => {},
    });
    this.http.get<{ software_name: string }>('/api/platform/banner').pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: ({ software_name }) => {
        if (!software_name) return;
        this.brand.set(software_name);
        this.document.title = software_name + ' · Skip the wait. Keep every chair moving.';
      },
      error: () => {},
    });
  }

  stars(count: number): string {
    const rating = Math.max(0, Math.min(5, count));
    return '★'.repeat(rating) + '☆'.repeat(5 - rating);
  }

  move(step: number): void {
    const count = this.feedback().length;
    if (count) this.select((this.index() + step + count) % count);
  }

  select(index: number): void {
    this.index.set(index);
    this.restart();
  }

  private restart(): void {
    clearInterval(this.timer);
    if (this.feedback().length > 1) this.timer = setInterval(() => this.move(1), 5500);
  }
}
