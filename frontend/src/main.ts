import { provideHttpClient } from '@angular/common/http';
import { Component } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideRouter, RouterOutlet, Routes } from '@angular/router';

const routes: Routes = [
  { path: '', title: "GroomNize · Skip the Barber Shop Wait", loadComponent: () => import('./pages/landing/landing').then((module) => module.LandingPage) },
  { path: 'customer', title: "GroomNize · Live Customer Queue & Bookings", loadComponent: () => import('./pages/customer/customer').then((module) => module.CustomerPage) },
  { path: 'staff', title: "GroomNize · Staff dashboard", loadComponent: () => import('./pages/staff/staff').then((module) => module.StaffPage) },
  { path: 'admin', title: "GroomNize · Platform admin", loadComponent: () => import('./pages/admin/admin').then((module) => module.AdminPage) },
  { path: 'shop', title: "GroomNize for Shops · Keep Every Chair Moving", loadComponent: () => import('./pages/shop/shop').then((module) => module.ShopPage) },
  { path: 'terms', title: "GroomNize · Terms and Conditions", loadComponent: () => import('./pages/terms/terms').then((module) => module.TermsPage) },
  { path: 'presentation', title: "GroomNize — Win-Win Salon Queue & Booking Presentation", loadComponent: () => import('./pages/presentation/presentation').then((module) => module.PresentationPage) },
  { path: 'visiting-card', title: "GroomNize — Executive Visiting Card", loadComponent: () => import('./pages/visiting-card/visiting-card').then((module) => module.VisitingCardPage) },
  { path: 'demo', title: "GroomNize · Full Software Video Demo", loadComponent: () => import('./pages/demo/demo').then((module) => module.DemoPage) },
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
