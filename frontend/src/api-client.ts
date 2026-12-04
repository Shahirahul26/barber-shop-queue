import { signal } from '@angular/core';

const pendingRequests = signal(0);
export const apiRequestsPending = pendingRequests.asReadonly();

export async function fetchApi(path: string, options?: RequestInit) {
  pendingRequests.update((count) => count + 1);
  try {
    const response = await fetch(path, { ...options, cache: 'no-store' });
    const body = await response.text();
    return {
      ok: response.ok,
      status: response.status,
      async json() {
        return JSON.parse(body);
      },
    };
  } finally {
    pendingRequests.update((count) => count - 1);
  }
}
