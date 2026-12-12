import { HttpContext, HttpContextToken, HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { SessionKind } from './auth.models';
import { SessionService } from './session.service';

const SESSION_KIND = new HttpContextToken<SessionKind | null>(() => null);

export function authenticated(kind: SessionKind) {
  return { context: new HttpContext().set(SESSION_KIND, kind) };
}

export const sessionInterceptor: HttpInterceptorFn = (request, next) => {
  const kind = request.context.get(SESSION_KIND);
  if (!kind || !request.url.startsWith('/api/')) return next(request);

  const sessions = inject(SessionService);
  const router = inject(Router);
  const session = sessions.get(kind);
  if (!session) return throwError(() => new Error('Please sign in to continue.'));

  return next(request.clone({ setHeaders: { Authorization: 'Bearer ' + session.token } })).pipe(
    catchError((error: unknown) => {
      if (error instanceof HttpErrorResponse && error.status === 401 && sessions.get(kind)?.token === session.token) {
        sessions.clear(kind);
        void router.navigate([kind === 'customer' ? '/customer/auth' : '/staff']);
      }
      return throwError(() => error);
    }),
  );
};
