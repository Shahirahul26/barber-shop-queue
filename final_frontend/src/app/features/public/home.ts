import { AppInstall } from '../../shared/app-install';
import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink, Scroll } from '@angular/router';

type Role = 'customer' | 'partner';
type Venue = 'parlour' | 'barber';
interface Review { comment: string; shop_name: string; stars: number }

const tickets = {
  parlour: {
    code: 'A24', initials: 'GG', venue: 'Glow & Grace Parlour', detail: 'Haircut & Facial · Priya',
    ahead: '2', minutes: '14', service: '10:30 AM · Styling & Facial', queue: 'Only 2 guests ahead',
  },
  barber: {
    code: 'B12', initials: 'BB', venue: 'Blade & Bloom Barber', detail: 'Classic Cut & Beard · Vikram',
    ahead: '1', minutes: '8', service: '11:15 AM · Hair + Beard', queue: 'Only 1 guest ahead',
  },
};

@Component({
  imports: [RouterLink],
  templateUrl: './home.html',
  styleUrl: './home.css',
})
export class Home {
  protected readonly install = inject(AppInstall);
  private readonly screen = window.matchMedia('(max-width: 1023px)');
  protected readonly mobile = signal(this.screen.matches);
  protected readonly role = signal<Role>('customer');
  protected readonly menuOpen = signal(false);
  protected readonly venue = signal<Venue>('parlour');
  protected readonly ticket = computed(() => tickets[this.venue()]);
  protected readonly reviews = signal<Review[]>([]);
  private readonly reviewIndex = signal(0);
  protected readonly review = computed(() => this.reviews()[this.reviewIndex()]);
  protected readonly stars = [1, 2, 3, 4, 5];
  protected readonly toggleMenu = (open: boolean) => !open;

  constructor() {
    const shop = inject(ActivatedRoute).snapshot.queryParamMap.get('shop');
    const router = inject(Router);
    if (shop && /^[0-9]+$/.test(shop)) {
      void router.navigate(['/customer/shops', shop], { replaceUrl: true });
    }
    const destroy = inject(DestroyRef);
    // Scroll after Angular restores the viewport and the mobile drawer closes.
    // Back and forward navigation keep their saved scroll positions.
    router.events.pipe(takeUntilDestroyed(destroy)).subscribe(event => {
      if (event instanceof Scroll && event.anchor && !event.position) {
        const target = document.getElementById(event.anchor);
        queueMicrotask(() => {
          target?.scrollIntoView({ block: 'start' });
          target?.focus({ preventScroll: true });
        });
      }
    });
    const updateViewport = (event: MediaQueryListEvent) => this.mobile.set(event.matches);
    this.screen.addEventListener('change', updateViewport);
    destroy.onDestroy(() => this.screen.removeEventListener('change', updateViewport));
    inject(HttpClient).get<Review[]>('/api/feedback').pipe(takeUntilDestroyed(destroy)).subscribe({
      next: reviews => this.reviews.set(reviews),
      error: () => {},
    });
  }

  protected tabColor(role: Role): string {
    return this.role() === role ? 'bg-primary-deep text-on-primary-deep' :
      'text-on-surface-variant hover:text-on-surface';
  }

  protected moveRole(event: KeyboardEvent): void {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const target = event.key === 'Home' ? 'customer' : event.key === 'End' ? 'partner' :
      this.role() === 'customer' ? 'partner' : 'customer';
    this.role.set(target);
    const tabs = (event.currentTarget as HTMLElement).closest('[role=tablist]');
    tabs?.querySelector<HTMLElement>(`[id$="-${target}"]`)?.focus();
  }

  protected previewColor(venue: Venue): string {
    return this.venue() === venue ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:text-on-surface';
  }

  protected moveReview(delta: number): void {
    const count = this.reviews().length;
    if (count) this.reviewIndex.update(index => (index + delta + count) % count);
  }
}
