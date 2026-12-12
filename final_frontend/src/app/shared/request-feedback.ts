import { Component, input } from '@angular/core';

@Component({
  selector: 'app-request-feedback',
  template: `
    @if (pending()) { <p class="text-sm text-stone-600" role="status">Working…</p> }
    @if (error()) { <p class="rounded-xl bg-red-50 p-3 text-sm text-red-800" role="alert">{{ error() }}</p> }
  `,
})
export class RequestFeedback {
  readonly pending = input(false);
  readonly error = input('');
}
