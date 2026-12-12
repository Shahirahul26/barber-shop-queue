import { Injectable, signal } from '@angular/core';
import { CustomerToken, Session, SessionKind, StaffToken } from './auth.models';

@Injectable({ providedIn: 'root' })
export class SessionService {
  private readonly customerState = signal(this.read('customer'));
  private readonly staffState = signal(this.read('staff'));
  readonly customer = this.customerState.asReadonly();
  readonly staff = this.staffState.asReadonly();

  acceptCustomer(response: CustomerToken): void {
    this.write({
      kind: 'customer', token: response.access_token,
      name: response.customer.name || 'Customer', profile: response.customer,
    });
  }

  acceptStaff(response: StaffToken): void {
    if (response.requires_approval || response.approval_status !== 'approved') {
      throw new Error('This shop is awaiting approval.');
    }
    this.write({
      kind: 'staff', token: response.access_token, name: response.staff_name, role: response.role,
      shopId: response.shop_id, barberId: response.barber_id, admin: response.is_platform_admin,
      needsPassword: response.must_change_password, needsMpin: response.requires_mpin_setup,
    });
  }

  updateStaffName(name: string): void {
    const session = this.staff();
    if (session?.kind === 'staff') this.write({ ...session, name });
  }

  finishSecurityStep(step: 'needsPassword' | 'needsMpin'): void {
    const current = this.staff();
    if (current?.kind === 'staff') this.write({ ...current, [step]: false });
  }

  get(kind: SessionKind): Session | null {
    return kind === 'customer' ? this.customer() : this.staff();
  }

  clear(kind: SessionKind): void {
    sessionStorage.removeItem(this.key(kind));
    (kind === 'customer' ? this.customerState : this.staffState).set(null);
  }

  private write(session: Session): void {
    sessionStorage.setItem(this.key(session.kind), JSON.stringify(session));
    (session.kind === 'customer' ? this.customerState : this.staffState).set(session);
  }

  private read(kind: SessionKind): Session | null {
    try {
      const session: Session | null = JSON.parse(sessionStorage.getItem(this.key(kind)) ?? 'null');
      return session?.kind === kind && typeof session.token === 'string' && session.token ? session : null;
    } catch { return null; }
  }

  private key(kind: SessionKind): string { return 'groomnize.final.' + kind; }
}
