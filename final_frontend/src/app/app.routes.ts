import { Routes } from '@angular/router';
import { customerGuard, staffGuard } from './core/auth/auth.guards';

export const routes: Routes = [
  { path: '', title: 'GroomNize — Live Queue & Booking', data: { standaloneLayout: true }, loadComponent: () => import('./features/public/home').then(m => m.Home) },
  { path: 'contact', title: 'Contact Us | GroomNize', loadComponent: () => import('./features/public/contact').then(m => m.Contact) },
  { path: 'terms', title: 'Terms | GroomNize', loadComponent: () => import('./features/public/terms').then(m => m.Terms) },
  { path: 'customer', children: [
    { path: '', data: { standaloneLayout: true }, title: 'Find a shop | GroomNize', loadComponent: () => import('./features/customer/marketplace').then(m => m.Marketplace) },
    { path: 'auth', title: 'Customer sign in | GroomNize', data: { standaloneLayout: true }, loadComponent: () => import('./features/auth/customer-auth').then(m => m.CustomerAuth) },
    { path: 'profile', data: { standaloneLayout: true }, title: 'Customer profile | GroomNize', canActivate: [customerGuard],
      loadComponent: () => import('./features/customer/profile').then(m => m.Profile) },
    { path: 'activity', data: { standaloneLayout: true }, title: 'My visits | GroomNize', canActivate: [customerGuard],
      loadComponent: () => import('./features/customer/activity').then(m => m.Activity) },
    { path: 'shops/:id', data: { standaloneLayout: true }, title: 'Shop | GroomNize', loadComponent: () => import('./features/customer/shop-detail').then(m => m.ShopDetail) },
  ] },
  { path: 'staff', children: [
    { path: '', title: 'Staff sign in | GroomNize', loadComponent: () => import('./features/auth/staff-auth').then(m => m.StaffAuth) },
    { path: 'invite', title: 'Shop invitation | GroomNize', loadComponent: () => import('./features/auth/staff-invite').then(m => m.StaffInvite) },
    { path: 'register', title: 'Register a shop | GroomNize', loadComponent: () => import('./features/auth/shop-registration').then(m => m.ShopRegistrationPage) },
    { path: 'security', title: 'Account security | GroomNize', canActivate: [staffGuard], data: { security: true },
      loadComponent: () => import('./features/auth/staff-security').then(m => m.StaffSecurity) },
    { path: 'services', title: 'Services | GroomNize', canActivate: [staffGuard], data: { standaloneLayout: true, manage: true }, loadComponent: () => import('./features/staff/catalog').then(m => m.Catalog) },
    { path: 'packages', title: 'Packages | GroomNize', canActivate: [staffGuard], data: { standaloneLayout: true, manage: true, packages: true }, loadComponent: () => import('./features/staff/catalog').then(m => m.Catalog) },
    { path: 'team', title: 'Team & Staff | GroomNize', canActivate: [staffGuard], data: { standaloneLayout: true, manage: true }, loadComponent: () => import('./features/staff/team').then(m => m.Team) },
    { path: 'offers', title: 'Offers & Broadcast | GroomNize', canActivate: [staffGuard], data: { standaloneLayout: true, manage: true }, loadComponent: () => import('./features/staff/offers').then(m => m.Offers) },
    { path: 'analytics', title: 'Analytics | GroomNize', canActivate: [staffGuard], data: { standaloneLayout: true }, loadComponent: () => import('./features/staff/analytics').then(m => m.Analytics) },
    { path: 'settings', title: 'Account Settings | GroomNize', canActivate: [staffGuard], data: { standaloneLayout: true }, loadComponent: () => import('./features/staff/settings').then(m => m.Settings) },
    { path: 'details', title: 'Shop Details & QR | GroomNize', canActivate: [staffGuard], data: { standaloneLayout: true, manage: true }, loadComponent: () => import('./features/staff/details').then(m => m.Details) },
    { path: 'profile', title: 'Shop Profile | GroomNize', canActivate: [staffGuard], data: { standaloneLayout: true }, loadComponent: () => import('./features/staff/profile').then(m => m.StaffProfile) },
    { path: 'dashboard', title: 'Shop dashboard | GroomNize', data: { standaloneLayout: true }, canActivate: [staffGuard],
      loadComponent: () => import('./features/staff/dashboard').then(m => m.Dashboard) },
  ] },
  { path: 'admin/login', title: 'Admin sign in | GroomNize', data: { adminLogin: true },
    loadComponent: () => import('./features/auth/staff-auth').then(m => m.StaffAuth) },
  { path: 'admin', title: 'Platform admin | GroomNize', canActivate: [staffGuard], data: { admin: true },
    loadComponent: () => import('./features/admin/admin').then(m => m.Admin) },
  { path: '**', redirectTo: '' },
];
