import { provideHttpClient } from '@angular/common/http';
import { Component, isDevMode, signal } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { apiRequestsPending } from './api-client';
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
  host: {
    '(window:beforeinstallprompt)': 'captureInstallPrompt($event)',
    '(window:appinstalled)': 'installPrompt.set(null)',
    '(window:online)': 'reconnect()',
    '(window:offline)': 'offline.set(true)',
  },
  template: `
    @if (offline()) {
      <main class="offline-screen" aria-labelledby="offline-title">
        <section class="offline-card">
          <p class="offline-brand">Groom<span>Nize</span></p>
          <h1 id="offline-title">You’re offline</h1>
          <p>Reconnect to view live queues, book appointments, or manage your shop.</p>
          <button type="button" (click)="retry()">Try again</button>
        </section>
      </main>
    }
    <div class="app-content" [hidden]="offline()">
      @if (installPrompt()) {
        <button class="install-prompt" type="button" (click)="install()">Install GroomNize</button>
      }
      <div class="api-status" role="status">
        @if (apiRequestsPending()) {
          <span class="loading-spinner" aria-hidden="true"></span>
          Loading…
        }
      </div>
      <div class="route-content" [attr.aria-busy]="apiRequestsPending() > 0">
        <router-outlet />
      </div>
    </div>
  `,
  styles: `
    .app-content:not([hidden]), .route-content { display: contents; }
    .app-content[hidden], .api-status:empty { display: none; }
    .install-prompt, .api-status {
      position: fixed;
      z-index: 10000;
      padding: .65rem 1rem;
      border-radius: 999px;
      color: #fffaf0;
      background: #17231c;
      font: 600 .875rem/1.4 system-ui, sans-serif;
      box-shadow: 0 6px 20px #17231c33;
    }
    .install-prompt {
      right: max(1rem, env(safe-area-inset-right));
      bottom: max(1rem, env(safe-area-inset-bottom));
    }
    .api-status {
      top: max(.75rem, env(safe-area-inset-top));
      left: 50%;
      transform: translateX(-50%);
      display: flex;
      align-items: center;
      gap: .5rem;
      pointer-events: none;
    }
    .loading-spinner {
      width: .875rem;
      height: .875rem;
      border: 2px solid #fffaf055;
      border-top-color: #c8f04d;
      border-radius: 50%;
      animation: api-spin .8s linear infinite;
    }
    @keyframes api-spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .loading-spinner { animation: none; } }
    .offline-screen {
  position: fixed;
  z-index: 10001;
  inset: 0;
  display: grid;
  place-items: center;
  box-sizing: border-box;
  width: 100%;
  max-width: none;
  margin: 0;
  padding: 1.25rem;
  overflow: auto;
  background: #f4f0e7;
  color: #fffaf0;
  font: 1rem/1.6 system-ui, sans-serif;
}
.offline-card {
  box-sizing: border-box;
  width: min(100%, 32rem);
  padding: clamp(1.5rem, 6vw, 3.5rem);
  border-radius: 1.5rem;
  background: linear-gradient(135deg, #17231c, #245c52);
  box-shadow: 0 18px 45px #17231c33;
}
.offline-brand {
  margin: 0 0 2rem;
  font-weight: 800;
  letter-spacing: .14em;
  text-transform: uppercase;
}
.offline-brand span { color: #c8f04d; }
.offline-card h1 {
  margin: 0;
  color: inherit;
  font: 700 clamp(2.25rem, 7vw, 4rem)/1.05 'Playfair Display', Georgia, serif;
}
.offline-card > p:not(.offline-brand) { margin: 1rem 0 1.5rem; color: #e1f0ec; }
.offline-card button {
  padding: .75rem 1.2rem;
  border: 0;
  border-radius: .65rem;
  background: #c8f04d;
  color: #17231c;
  font: 700 1rem/1.4 system-ui, sans-serif;
  cursor: pointer;
}
.offline-card button:focus-visible { outline: 2px solid #fffaf0; outline-offset: 4px; }
  `,
})
class App {
  readonly installPrompt = signal<InstallPromptEvent | null>(null);
  readonly offline = signal(!navigator.onLine);
  readonly apiRequestsPending = apiRequestsPending;

  reconnect(): void {
    if (this.offline()) this.retry();
  }

  retry(): void {
    window.location.reload();
  }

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
