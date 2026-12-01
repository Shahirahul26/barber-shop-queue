import { provideHttpClient } from '@angular/common/http';
import { Component } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideRouter, RouterOutlet, Routes } from '@angular/router';

const routes: Routes = [
  { path: '', title: "TrimTime · Skip the Barber Shop Wait", loadComponent: () => import('./pages/landing/landing').then((module) => module.LandingPage) },
  { path: 'customer', title: "TrimTime · Live Customer Queue & Bookings", loadComponent: () => import('./pages/customer/customer').then((module) => module.CustomerPage) },
  { path: 'staff', title: "TrimTime · Staff dashboard", loadComponent: () => import('./pages/staff/staff').then((module) => module.StaffPage) },
  { path: 'admin', title: "TrimTime · Platform admin", loadComponent: () => import('./pages/admin/admin').then((module) => module.AdminPage) },
  { path: 'shop', title: "TrimTime for Shops · Keep Every Chair Moving", loadComponent: () => import('./pages/shop/shop').then((module) => module.ShopPage) },
  { path: 'terms', title: "TrimTime · Terms and Conditions", loadComponent: () => import('./pages/terms/terms').then((module) => module.TermsPage) },
  { path: 'presentation', title: "TrimTime — Win-Win Salon Queue & Booking Presentation", loadComponent: () => import('./pages/presentation/presentation').then((module) => module.PresentationPage) },
  { path: 'visiting-card', title: "TrimTime — Executive Visiting Card", loadComponent: () => import('./pages/visiting-card/visiting-card').then((module) => module.VisitingCardPage) },
  { path: 'demo', title: "TrimTime · Full Software Video Demo", loadComponent: () => import('./pages/demo/demo').then((module) => module.DemoPage) },
  { path: '**', redirectTo: '' },
];

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  template: '<router-outlet />',
})
class App {}

bootstrapApplication(App, {
  providers: [provideHttpClient(), provideRouter(routes)],
}).catch(console.error);
