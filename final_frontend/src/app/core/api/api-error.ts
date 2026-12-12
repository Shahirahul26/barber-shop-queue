import { HttpErrorResponse } from '@angular/common/http';

export function errorMessage(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    if (error.status === 0) return 'The server could not be reached. Try again.';
    const detail: unknown = error.error?.detail;
    if (typeof detail === 'string') return detail;
    if (Array.isArray(detail)) {
      return detail.map(item => {
        const field = item.loc?.slice(1).join(' › ');
        return field ? field + ': ' + item.msg : item.msg;
      }).join(' · ');
    }
    return 'The server could not complete this request.';
  }
  return error instanceof Error ? error.message : 'Something went wrong. Try again.';
}
