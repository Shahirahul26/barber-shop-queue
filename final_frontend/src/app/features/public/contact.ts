import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';

@Component({
  imports: [ReactiveFormsModule, RouterLink],
  template: `
    <section class="border-b border-outline bg-surface-container py-gutter-xl">
      <div class="wrap">
        <p class="mb-2 text-label-sm uppercase text-primary">Contact Us</p>
        <h1 class="font-display text-display-md-mobile sm:text-display-md">Talk directly with our team.</h1>
      </div>
    </section>
    <div class="wrap grid gap-5 py-gutter-xl">
      <section class="grid gap-3">
        <h2 class="font-headline text-headline-lg-mobile sm:text-headline-lg">Our Contact Team</h2>
        <div class="grid gap-3 md:grid-cols-3">
          @for (person of people; track person.phone) {
            <article class="panel grid gap-3">
              <div><h3 class="text-title-lg">{{ person.name }}</h3><p class="text-body-sm text-on-surface-variant">{{ person.area }}</p></div>
              <div class="flex flex-wrap gap-2">
                <a class="button !bg-accent !text-on-accent" [href]="'https://wa.me/' + person.phone" target="_blank" rel="noopener noreferrer">WhatsApp</a>
                <a class="button-outline" [href]="'tel:+' + person.phone">Call</a>
              </div>
            </article>
          }
        </div>
      </section>
      <div class="grid items-start gap-4 lg:grid-cols-2">
        <form class="panel grid gap-4" [formGroup]="form" (ngSubmit)="prepare()">
          <h2 class="font-headline text-headline-md">Send us a message</h2>
          <div class="grid gap-3 sm:grid-cols-2">
            <label>I am a<select formControlName="role"><option>Salon / Shop Owner</option><option>Barber / Staff</option><option>Customer</option><option>Business Partner</option></select></label>
            <label>Connect with<select formControlName="recipient">@for (person of people; track person.phone) { <option [value]="person.phone">{{ person.name }}</option> }</select></label>
          </div>
          <label><span>Your name&nbsp;<span class="text-error" aria-hidden="true">*</span></span><input formControlName="name" maxlength="100" required></label>
          <label>City / shop name (optional)<input formControlName="city" maxlength="100"></label>
          <label><span>Message&nbsp;<span class="text-error" aria-hidden="true">*</span></span><textarea formControlName="message" maxlength="1000" rows="4" required></textarea></label>
          @if (error()) { <p class="text-body-sm text-error" role="alert">{{ error() }}</p> }
          <button class="button !bg-accent !text-on-accent">Send via WhatsApp</button>
          @if (link()) { <a class="link" [href]="link()" target="_blank" rel="noopener noreferrer">Open prepared message in WhatsApp</a> }
        </form>
        <article class="panel grid gap-3">
          <h2 class="font-headline text-headline-md">Support &amp; Office Details</h2>
          <p class="text-body-md">Get help with shop onboarding, live queues, bookings, or offers.</p>
          <p class="text-body-sm">Faridabad · Sector 91, Near K Block, Haryana</p>
          <p class="text-body-sm">Regional desk · Mumbai, Maharashtra</p>
          <div class="flex flex-wrap gap-2">
            <a class="button-outline" routerLink="/customer">Customer portal</a>
            <a class="button-outline" routerLink="/staff/register">Register my shop</a>
          </div>
        </article>
      </div>
    </div>
  `,
})
export class Contact {
  protected readonly people = [
    { name: 'Rahul Kumar', area: 'North India Operations · Faridabad', phone: '919910376604' },
    { name: 'Rohit Kumar', area: 'Shop Onboarding · Faridabad', phone: '917210859958' },
    { name: 'Pallavi Patil', area: 'West India Partnerships · Mumbai', phone: '917039152302' },
  ];
  protected readonly error = signal('');
  protected readonly link = signal('');
  protected readonly form = inject(FormBuilder).nonNullable.group({
    role: ['Salon / Shop Owner'], recipient: [this.people[0].phone],
    name: ['', [Validators.required, Validators.maxLength(100)]], city: [''], message: ['', [Validators.required, Validators.maxLength(1000)]],
  });

  protected prepare(): void {
    const { role, recipient, name, city, message } = this.form.getRawValue();
    this.link.set('');
    if (this.form.invalid || name.trim().length < 2 || !message.trim() || !this.people.some(person => person.phone === recipient)) {
      this.error.set('Enter your name and a message.');
      return;
    }
    this.error.set('');
    const lines = ['Name: ' + name.trim(), 'Role: ' + role, city.trim() ? 'City / shop: ' + city.trim() : '', message.trim()].filter(Boolean);
    const url = 'https://wa.me/' + recipient + '?text=' + encodeURIComponent(lines.join('\n'));
    this.link.set(url);
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}
