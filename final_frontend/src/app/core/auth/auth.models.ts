export type ShopRole = 'owner' | 'manager' | 'barber' | 'receptionist' | 'staff';

export interface StaffToken {
  access_token: string;
  role: ShopRole | 'admin';
  shop_id: number | null;
  staff_name: string;
  barber_id: number | null;
  is_platform_admin: boolean;
  requires_approval: boolean;
  approval_status: string;
  must_change_password: boolean;
  requires_mpin_setup: boolean;
}

export interface CustomerProfile {
  id: number;
  name: string | null;
  email: string | null;
  phone: string | null;
  age?: number | null;
  date_of_birth?: string | null;
  gender?: string | null;
}

export interface CustomerToken {
  access_token: string;
  customer: CustomerProfile;
}

export interface CustomerVerification extends CustomerToken {
  requires_mpin_setup: boolean;
  verification_token: string;
}

export interface CustomerSignup {
  name: string;
  age?: number;
  date_of_birth?: string;
  gender: string;
  phone: string | null;
  terms_accepted: boolean;
}

export interface ShopRegistration {
  name: string;
  address: string;
  phone: string | null;
  gender_type: string;
  aadhaar_number?: string | null;
  pan_number?: string | null;
  latitude: number | null;
  longitude: number | null;
  owner_name: string;
  owner_email: string;
  owner_password: string;
  terms_accepted: boolean;
}

export type Session =
  | { kind: 'customer'; token: string; name: string; profile: CustomerProfile }
  | { kind: 'staff'; token: string; name: string; role: ShopRole | 'admin'; shopId: number | null;
      barberId: number | null; admin: boolean; needsPassword: boolean; needsMpin: boolean };

export type SessionKind = Session['kind'];
export type StaffSession = Extract<Session, { kind: 'staff' }>;

export function staffHome(session: StaffSession): string {
  if (session.needsPassword || session.needsMpin) return '/staff/security';
  return session.admin ? '/admin' : '/staff/dashboard';
}

export function canManageShop(session: StaffSession): boolean {
  return session.admin || session.role === 'owner' || session.role === 'manager';
}
