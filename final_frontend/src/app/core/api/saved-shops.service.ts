import { Injectable, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class SavedShopsService {
  private readonly key = 'groomnize.final.savedShops';
  private readonly shopIds = signal<number[]>(this.read());
  readonly ids = this.shopIds.asReadonly();

  toggle(id: number): void {
    this.shopIds.update(ids => ids.includes(id) ? ids.filter(saved => saved !== id) : [...ids, id]);
    localStorage.setItem(this.key, JSON.stringify(this.shopIds()));
  }

  private read(): number[] {
    try {
      const ids: unknown = JSON.parse(localStorage.getItem(this.key) ?? '[]');
      return Array.isArray(ids) ? ids.filter((id): id is number => Number.isSafeInteger(id) && id > 0) : [];
    } catch { return []; }
  }
}
