import { provideHttpClient } from '@angular/common/http';
import { Component, isDevMode, signal } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideRouter, RouterOutlet, Routes } from '@angular/router';

const routes: Routes = [
  { path: '', title: "GroomNize · Skip the Barber Shop Wait", loadComponent: () => import('./pages/landing/landing').then((module) => module.LandingPage) },
  { path: 'customer', title: "GroomNize · Live Customer Queue & Bookings", loadComponent: () => import('./pages/customer/customer').then((module) => module.CustomerPage) },
  { path: 'staff', title: "GroomNize · Staff dashboard", loadComponent: () => import('./pages/staff/staff').then((module) => module.StaffPage) },
  { path: 'admin', title: "GroomNize · Platform admin", loadComponent: () => import('./pages/admin/admin').then((module) => module.AdminPage) },
  { path: 'shop', title: "GroomNize for Shops · Keep Every Chair Moving", loadComponent: () => import('./pages/shop/shop').then((module) => module.ShopPage) },
  { path: 'terms', title: "GroomNize · Terms and Conditions", loadComponent: () => import('./pages/terms/terms').then((module) => module.TermsPage) },
  { path: 'contact', title: "GroomNize · Contact Us", loadComponent: () => import('./pages/contact/contact').then((module) => module.ContactPage) },
  { path: 'presentation', title: "GroomNize — Win-Win Salon Queue & Booking Presentation", loadComponent: () => import('./pages/presentation/presentation').then((module) => module.PresentationPage) },
  { path: 'visiting-card', title: "GroomNize — Executive Visiting Card", loadComponent: () => import('./pages/visiting-card/visiting-card').then((module) => module.VisitingCardPage) },
  { path: 'demo', title: "GroomNize · Full Software Video Demo", loadComponent: () => import('./pages/demo/demo').then((module) => module.DemoPage) },
  { path: '**', redirectTo: '' },
];

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  host: {
    '(window:beforeinstallprompt)': 'captureInstallPrompt($event)',
    '(window:appinstalled)': 'installPrompt.set(null)',
    '(window:online)': 'offline.set(false)',
    '(window:offline)': 'offline.set(true)',
  },
  template: `
    <div class="pwa-status">
      @if (offline()) {
        <p role="status">You’re offline. Live queues and bookings need a connection.</p>
      }
      @if (installPrompt()) {
        <button type="button" (click)="install()">Install GroomNize</button>
      }
    </div>
    <router-outlet />
  `,
  styles: `
    .pwa-status {
      position: fixed;
      z-index: 1000;
      right: max(1rem, env(safe-area-inset-right));
      bottom: max(1rem, env(safe-area-inset-bottom));
      left: 1rem;
      display: grid;
      justify-items: end;
      gap: .5rem;
      pointer-events: none;
    }
    .pwa-status p, .pwa-status button {
      margin: 0;
      padding: .6rem .9rem;
      border-radius: .5rem;
      color: #fff;
      background: #17231c;
      font: 500 .875rem/1.4 system-ui, sans-serif;
      pointer-events: auto;
    }
  `,
})
class App {
  readonly installPrompt = signal<InstallPromptEvent | null>(null);
  readonly offline = signal(!navigator.onLine);

  captureInstallPrompt(event: Event): void {
    event.preventDefault();
    this.installPrompt.set(event as InstallPromptEvent);
  }

  async install(): Promise<void> {
    const prompt = this.installPrompt();
    this.installPrompt.set(null);
    await prompt?.prompt().catch(console.error);
  }
}

interface InstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
}

bootstrapApplication(App, {
  providers: [provideHttpClient(), provideRouter(routes)],
}).then(() => {
  if (!isDevMode() && 'serviceWorker' in navigator) {
    return navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
  }
  return undefined;
}).catch(console.error);
