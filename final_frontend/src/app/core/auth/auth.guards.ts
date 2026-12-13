import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { canManageShop, staffHome } from './auth.models';
import { SessionService } from './session.service';

export const customerGuard: CanActivateFn = () =>
  !!inject(SessionService).customer() || inject(Router).createUrlTree(['/customer/auth']);

export const staffGuard: CanActivateFn = (route) => {
  const sessions = inject(SessionService);
  const session = sessions.staff();
  const router = inject(Router);
  if (route.data['admin'] && (session?.kind !== 'staff' || !session.admin)) {
    return router.createUrlTree(['/admin/login']);
  }
  if (!session || session.kind !== 'staff') return router.createUrlTree(['/staff']);
  if (route.data['security']) return true;
  if (session.needsPassword || session.needsMpin) return router.createUrlTree(['/staff/security']);
  if (route.data['admin']) return session.admin;
  if (route.data['manage'] && !canManageShop(session)) return router.createUrlTree([staffHome(session)]);
  return sessions.effectiveShopId() !== null || router.createUrlTree([session.admin ? '/admin' : '/staff']);
};
