import { Injectable, signal } from '@angular/core';
import { CustomerToken, Session, SessionKind, StaffToken } from './auth.models';

const SESSION_TTL_MS = 60 * 60 * 1000; // 1 hour

interface StoredSession {
  session: Session;
  expiresAt: number;
}

@Injectable({ providedIn: 'root' })
export class SessionService {
  private readonly customerState = signal(this.read('customer'));
  private readonly staffState = signal(this.read('staff'));
  private readonly adminShopState = signal<number | null>(this.readAdminShop());
  readonly customer = this.customerState.asReadonly();
  readonly staff = this.staffState.asReadonly();
  readonly adminShopId = this.adminShopState.asReadonly();

  acceptCustomer(response: CustomerToken): void {
    const emailOrPhone = response.customer.email || response.customer.phone || '';
    if (emailOrPhone) this.saveLastIdentifier('customer', emailOrPhone);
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

  saveLastIdentifier(kind: SessionKind, identifier: string): void {
    const clean = identifier.trim();
    if (!clean) return;
    try { localStorage.setItem('groomnize.lastIdentifier.' + kind, clean); } catch {}
  }

  lastIdentifier(kind: SessionKind): string {
    try { return localStorage.getItem('groomnize.lastIdentifier.' + kind) ?? ''; }
    catch { return ''; }
  }

  updateStaffName(name: string): void {
    const session = this.staff();
    if (session?.kind === 'staff') this.write({ ...session, name });
  }

  finishSecurityStep(step: 'needsPassword' | 'needsMpin'): void {
    const current = this.staff();
    if (current?.kind === 'staff') this.write({ ...current, [step]: false });
  }

  selectAdminShop(shopId: number | null): void {
    if (shopId === null) localStorage.removeItem('groomnize.final.adminShopId');
    else localStorage.setItem('groomnize.final.adminShopId', String(shopId));
    this.adminShopState.set(shopId);
  }

  effectiveShopId(): number | null {
    const session = this.staff();
    if (session?.kind !== 'staff') return null;
    return session.admin ? (this.adminShopState() ?? session.shopId) : session.shopId;
  }

  get(kind: SessionKind): Session | null {
    const current = kind === 'customer' ? this.customer() : this.staff();
    if (!current) return null;
    // Check if the 1-hour TTL has elapsed since last read.
    const fresh = this.read(kind);
    if (!fresh) {
      (kind === 'customer' ? this.customerState : this.staffState).set(null);
      return null;
    }
    return current;
  }

  clear(kind: SessionKind): void {
    localStorage.removeItem(this.key(kind));
    sessionStorage.removeItem(this.key(kind));
    if (kind === 'staff') this.selectAdminShop(null);
    (kind === 'customer' ? this.customerState : this.staffState).set(null);
  }

  private write(session: Session): void {
    const payload: StoredSession = { session, expiresAt: Date.now() + SESSION_TTL_MS };
    localStorage.setItem(this.key(session.kind), JSON.stringify(payload));
    (session.kind === 'customer' ? this.customerState : this.staffState).set(session);
  }

  private read(kind: SessionKind): Session | null {
    try {
      const raw = localStorage.getItem(this.key(kind));
      if (!raw) return null;
      const parsed = JSON.parse(raw) as StoredSession | Session | null;
      if (!parsed) return null;
      if ('expiresAt' in parsed && 'session' in parsed) {
        if (Date.now() > parsed.expiresAt) {
          localStorage.removeItem(this.key(kind));
          return null;
        }
        const s = parsed.session;
        return s?.kind === kind && typeof s.token === 'string' && s.token ? s : null;
      }
      return null;
    } catch { return null; }
  }

  private key(kind: SessionKind): string { return 'groomnize.final.' + kind; }

  private readAdminShop(): number | null {
    const raw = localStorage.getItem('groomnize.final.adminShopId');
    const parsed = raw ? Number(raw) : NaN;
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  }
}
