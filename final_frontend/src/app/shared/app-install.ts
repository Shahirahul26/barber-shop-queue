import { Injectable, signal } from '@angular/core';

interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

@Injectable({ providedIn: 'root' })
export class AppInstall {
  private promptEvent?: InstallPrompt;
  readonly busy = signal(false);
  readonly installed = signal(
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true,
  );
  readonly appleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  readonly secure = window.isSecureContext;
  readonly ready = signal(false);

  constructor() {
    // Listen before lazy routes load. Each browser prompt can be used only once.
    window.addEventListener('beforeinstallprompt', event => {
      event.preventDefault();
      this.promptEvent = event as InstallPrompt;
      this.ready.set(true);
    });
    window.addEventListener('appinstalled', () => {
      this.installed.set(true);
      this.promptEvent = undefined;
      this.ready.set(false);
    });
    if (this.secure && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.register('/sw.js').catch(error => {
        console.warn('GroomNize service worker registration failed', error);
      });
    }
  }

  async request(help: HTMLDialogElement): Promise<void> {
    if (this.busy() || this.installed()) return;
    const event = this.promptEvent;
    if (!event) {
      help.showModal();
      return;
    }
    this.promptEvent = undefined;
    this.ready.set(false);
    this.busy.set(true);
    help.close();
    try {
      await event.prompt();
      await event.userChoice;
    } catch {
      if (help.isConnected && !this.installed()) help.showModal();
    } finally {
      this.busy.set(false);
    }
  }
}
