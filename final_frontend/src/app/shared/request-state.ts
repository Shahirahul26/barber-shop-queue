import { signal } from '@angular/core';
import { errorMessage } from '../core/api/api-error';

export class RequestState {
  readonly pending = signal(false);
  readonly error = signal('');

  async run(work: () => Promise<unknown>): Promise<void> {
    if (this.pending()) return;
    this.pending.set(true);
    this.error.set('');
    try { await work(); }
    catch (error) { this.error.set(errorMessage(error)); }
    finally { this.pending.set(false); }
  }
}
