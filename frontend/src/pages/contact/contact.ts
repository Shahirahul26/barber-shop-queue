import { Component, ViewEncapsulation } from '@angular/core';
import { dashboardFonts, PageView } from '../../page-view';
import { applyBranding } from '../../branding';

@Component({
  selector: 'app-contact',
  templateUrl: './contact.html',
  styleUrl: '../../theme/dashboard.css',
  encapsulation: ViewEncapsulation.None,
})
export class ContactPage extends PageView {
  constructor() {
    super({
      bodyClass: 'legal-site',
      links: [
        dashboardFonts,
      ],
      scripts: [],
    });
  }

  protected override async start(): Promise<void> {
    applyBranding();
    const form = document.querySelector('#contact-whatsapp-form') as HTMLFormElement | null;
    form?.addEventListener('submit', (event) => {
      event.preventDefault();
      const name = (document.querySelector('#contact-name') as HTMLInputElement)?.value.trim() || '';
      const role = (document.querySelector('#contact-role') as HTMLSelectElement)?.value || '';
      const phone = (document.querySelector('#contact-recipient') as HTMLSelectElement)?.value || '919910376604';
      const city = (document.querySelector('#contact-city') as HTMLInputElement)?.value.trim() || '';
      const msg = (document.querySelector('#contact-message') as HTMLTextAreaElement)?.value.trim() || '';
      const text = [
        `Hello! I am ${name} (${role}).`,
        city ? `Location/Shop: ${city}` : '',
        `Message: ${msg}`,
      ].filter(Boolean).join('\n');
      window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
    });
  }
}
