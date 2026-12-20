import { DatePipe } from '@angular/common';
import { Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { FormBuilder, FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { RequestFeedback } from '../../shared/request-feedback';
import { RequestState } from '../../shared/request-state';
import { BroadcastTemplate, Campaign, Offer, ShopManagement } from './shop-management';
import { ShopPage } from './shop-page';

@Component({ imports: [ShopPage, DatePipe, ReactiveFormsModule, RequestFeedback], templateUrl: './offers.html' })
export class Offers {
  private readonly api = inject(ShopManagement);
  private readonly forms = inject(FormBuilder).nonNullable;
  private readonly editor = viewChild.required<ElementRef<HTMLDialogElement>>('editor');
  protected readonly broadcastTab = signal(false);
  protected readonly loaded = signal(false);
  protected readonly request = new RequestState();
  protected readonly notice = signal('');
  protected readonly offers = signal<Offer[]>([]);
  protected readonly templates = signal<BroadcastTemplate[]>([]);
  protected readonly campaigns = signal<Campaign[]>([]);
  protected readonly confirmSend = signal(false);
  protected readonly confirmDelete = signal<Offer | null>(null);
  protected readonly image = signal<string | null>(null);
  protected readonly templateId = signal<number | null>(null);
  protected readonly flyerChoices = [
    { label: 'Bridal', url: '/static/offer-themes/wedding-unisex.jpg' },
    { label: 'Salon', url: '/static/offer-themes/salon-women.jpg' },
    { label: 'Groom', url: '/static/offer-themes/salon-men.jpg' },
  ];
  protected readonly placeholders = [
    { label: 'Customer name', token: '{{customer_name}}' }, { label: 'Shop name', token: '{{shop_name}}' },
    { label: 'Offer title', token: '{{offer_title}}' }, { label: 'Discount', token: '{{discount}}' },
    { label: 'Promo code', token: '{{promo_code}}' }, { label: 'Valid until', token: '{{valid_until}}' },
    { label: 'Booking link', token: '{{booking_link}}' },
  ];
  protected readonly form = this.forms.group({
    title: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(120)]],
    occasion: ['custom'], target_gender: ['unisex'], discount_type: new FormControl<'percent' | 'flat'>('percent', { nonNullable: true }),
    discount_value: [10, [Validators.required, Validators.min(1), Validators.max(100000)]],
    promo_code: ['', [Validators.required, Validators.pattern(/^[A-Za-z0-9_-]{3,30}$/)]],
    valid_until: ['', Validators.required], description: ['', Validators.maxLength(500)],
    max_redemptions: new FormControl<number | null>(null, Validators.min(1)),
  });
  protected readonly message = this.forms.group({
    offer_id: new FormControl<number | null>(null),
    audience_segment: ['all_past'], channel: ['email'],
    subject: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(160)]],
    body_template: ['', [Validators.required, Validators.minLength(5), Validators.maxLength(2000)]],
  });
  protected readonly templateName = new FormControl('', { nonNullable: true, validators: [Validators.minLength(2), Validators.maxLength(100)] });

  constructor() { void this.request.run(() => this.load()); }

  protected selectTab(broadcast: boolean): void {
    this.broadcastTab.set(broadcast);
    this.confirmDelete.set(null);
    this.notice.set('');
  }

  protected openEditor(): void {
    this.confirmDelete.set(null);
    this.notice.set('');
    this.request.error.set('');
    const dialog = this.editor().nativeElement;
    dialog.showModal();
    dialog.scrollTop = 0;
  }

  protected dismiss(): void {
    if (this.request.pending()) return;
    this.notice.set('');
    this.request.error.set('');
    this.closeEditor();
  }

  private closeEditor(): void {
    this.editor().nativeElement.close();
    this.form.reset();
    this.image.set(null);
    this.message.reset();
    this.templateName.reset();
    this.templateId.set(null);
    this.confirmSend.set(false);
  }

  protected upload(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.item(0);
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size === 0 || file.size > 5 * 1024 * 1024) {
      this.request.error.set('Choose a nonempty JPG, PNG, or WebP image no larger than 5 MB.');
      input.value = '';
      return;
    }
    void this.request.run(async () => this.image.set((await this.api.uploadOfferImage(file)).image_url));
  }

  protected create(): void {
    const { valid_until, description, ...value } = this.form.getRawValue();
    const until = new Date(valid_until);
    if (this.form.invalid || value.title.trim().length < 2 || Number.isNaN(+until) || until <= new Date() ||
        (value.discount_type === 'percent' && value.discount_value > 100)) {
      this.request.error.set('Enter a title, valid promo code, discount, and future expiry. Percentage discounts can’t exceed 100%.');
      return;
    }
    void this.request.run(async () => {
      await this.api.createOffer({ ...value, title: value.title.trim(), promo_code: value.promo_code.toUpperCase(),
        valid_until: until.toISOString(), description: description.trim() || null, image_url: this.image() });
      this.closeEditor();
      this.notice.set('Coupon created.');
      await this.load();
    });
  }

  protected toggle(offer: Offer): void {
    void this.request.run(async () => { await this.api.toggleOffer(offer.id, !offer.is_active); await this.load(); });
  }

  protected remove(): void {
    const offer = this.confirmDelete();
    if (!offer) return;
    void this.request.run(async () => { await this.api.deleteOffer(offer.id); this.confirmDelete.set(null); await this.load(); });
  }

  protected useTemplate(index: number): void {
    if (index < 0) { this.templateId.set(null); return; }
    const template = this.templates()[index];
    if (template) {
      this.templateId.set(template.id);
      this.message.patchValue({ subject: template.subject, body_template: template.body_template });
    }
  }

  protected append(token: string): void {
    const body = this.message.controls.body_template;
    body.setValue((body.value ? body.value + ' ' : '') + token);
  }

  protected saveTemplate(): void {
    const name = this.templateName.value.trim();
    if (this.message.invalid || name.length < 2 || this.templateName.invalid) { this.request.error.set('Enter a template name, subject, and message.'); return; }
    void this.request.run(async () => {
      const { subject, body_template } = this.message.getRawValue();
      await this.api.createTemplate(name, subject, body_template);
      this.templateName.reset();
      this.notice.set('Template saved.');
      await this.load();
    });
  }

  protected send(): void {
    if (this.message.invalid) { this.request.error.set('Enter a subject and message before sending.'); return; }
    if (!this.confirmSend()) { this.confirmSend.set(true); return; }
    this.confirmSend.set(false);
    void this.request.run(async () => {
      const campaign = await this.api.broadcast({ ...this.message.getRawValue(), template_id: this.templateId() });
      this.closeEditor();
      this.notice.set('Broadcast finished. Sent ' + campaign.sent_count + ', failed ' + campaign.failed_count + '.');
      await this.load();
    });
  }

  private async load(): Promise<void> {
    const [offers, templates, campaigns] = await Promise.all([this.api.offers(), this.api.templates(), this.api.campaigns()]);
    this.offers.set(offers); this.templates.set(templates); this.campaigns.set(campaigns);
    this.loaded.set(true);
  }
}
