import { Component, ElementRef, inject, signal, computed, viewChild } from '@angular/core';
import { FormBuilder, FormControl, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Service, ServicePackage } from '../../core/api/shop.models';
import { RequestFeedback } from '../../shared/request-feedback';
import { RequestState } from '../../shared/request-state';
import { Discount, PackageItem, ShopManagement } from './shop-management';
import { ShopPage } from './shop-page';

@Component({ imports: [ShopPage, ReactiveFormsModule, FormsModule, RouterLink, RequestFeedback], templateUrl: './catalog.html', styleUrl: './catalog.css' })
export class Catalog {
  private readonly api = inject(ShopManagement);
  private readonly forms = inject(FormBuilder).nonNullable;
  protected readonly packageMode = inject(ActivatedRoute).snapshot.data['packages'] === true;
  protected readonly addLabel = this.packageMode ? 'Add Package' : 'Add Service';
  private readonly editor = viewChild.required<ElementRef<HTMLDialogElement>>('editor');
  protected readonly request = new RequestState();
  protected readonly notice = signal('');
  protected readonly services = signal<Service[]>([]);
  protected readonly packages = signal<ServicePackage[]>([]);
  protected readonly rows = computed(() => {
    const entries = this.packageMode ? this.packages() : this.services();
    return entries.map(entry => {
      const bundle = 'offer_price_rupees' in entry;
      const price = bundle ? entry.offer_price_rupees : entry.price_rupees;
      return {
        id: entry.id, name: entry.name, price,
        description: bundle ? null : (entry.description ?? null),
        original: entry.sell_price_rupees ?? price,
        minutes: bundle ? entry.total_duration_minutes : entry.duration_minutes,
        items: bundle ? entry.items ?? [] : [],
        edit: () => bundle ? this.editPackage(entry) : this.editService(entry),
      };
    });
  });
  protected readonly searchLabel = this.packageMode ? 'Search packages' : 'Search services';
  protected readonly searchQuery = signal('');
  protected readonly visibleRows = computed(() => {
    const query = this.searchQuery().trim().toLowerCase();
    return query ? this.rows().filter(row => row.name.toLowerCase().includes(query)) : this.rows();
  });
  protected readonly editId = signal<number | null>(null);
  protected readonly items = signal<PackageItem[]>([]);
  protected readonly suggestedDuration = computed(() => this.items().reduce((sum, item) => sum + item.duration_minutes, 0));
  protected readonly suggestedPrice = computed(() => this.items().reduce((sum, item) => sum + item.sell_price_rupees, 0));
  protected readonly form = this.forms.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(100)]],
    description: ['', Validators.maxLength(300)],
    duration: [30, [Validators.required, Validators.min(5), Validators.max(this.packageMode ? 960 : 480)]],
    price: [0, [Validators.required, Validators.min(0), Validators.max(this.packageMode ? 200000 : 100000)]],
    discount: new FormControl<Discount>('none', { nonNullable: true }),
    value: [0, [Validators.required, Validators.min(0), Validators.max(100000)]],
    label: ['', Validators.maxLength(80)],
  });
  protected readonly custom = this.forms.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(100)]],
    minutes: [30, [Validators.required, Validators.min(5), Validators.max(480)]],
    price: [0, [Validators.required, Validators.min(0), Validators.max(100000)]],
  });
  protected readonly chosenService = new FormControl(0, { nonNullable: true });
  protected readonly showCustom = signal(false);
  protected readonly deleteId = signal<number | null>(null);
  constructor() { void this.request.run(() => this.load()); }

  protected previewPrice(): number {
    const { price, discount, value } = this.form.getRawValue();
    const amount = discount === 'percent' ? Math.round(price * Math.min(value, 100) / 100) : discount === 'flat' ? value : 0;
    return Math.max(0, price - amount);
  }

  protected addService(): void {
    const service = this.services().find(item => item.id === this.chosenService.value);
    if (!service || this.items().some(item => item.service_id === service.id)) return;
    this.addItem({ service_id: service.id, name: service.name, duration_minutes: service.duration_minutes, sell_price_rupees: service.sell_price_rupees ?? service.price_rupees });
    this.chosenService.reset();
  }

  protected addCustom(): void {
    const { name, minutes, price } = this.custom.getRawValue();
    if (this.custom.invalid || name.trim().length < 2) {
      this.request.error.set('Enter a name, duration, and price for the custom item.');
      return;
    }
    this.addItem({ service_id: null, name: name.trim(), duration_minutes: minutes, sell_price_rupees: price });
    this.custom.reset();
    this.showCustom.set(false);
  }

  protected removeItem(index: number): void {
    this.items.update(items => items.filter((_, i) => i !== index));
    this.setSuggestedTotals();
  }

  protected openForm(): void {
    this.notice.set('');
    this.request.error.set('');
    this.deleteId.set(null);
    const dialog = this.editor().nativeElement;
    if (!dialog.open) {
      dialog.showModal();
      dialog.scrollTop = 0;
    }
  }

  protected editService(service: Service): void {
    this.openForm();
    this.editId.set(service.id);
    this.form.setValue({
      name: service.name, description: service.description ?? '', duration: service.duration_minutes, price: service.sell_price_rupees ?? service.price_rupees,
      discount: service.discount_type ?? 'none', value: service.discount_value ?? 0, label: '',
    });
  }

  protected editPackage(item: ServicePackage, asTemplate = false): void {
    this.openForm();
    this.editId.set(asTemplate ? null : item.id);
    this.items.set([...(item.items ?? [])]);
    this.form.setValue({
      name: asTemplate ? '' : item.name, description: '', duration: item.total_duration_minutes, price: item.sell_price_rupees ?? item.offer_price_rupees,
      discount: item.discount_type ?? 'none', value: item.discount_value ?? 0, label: item.day_before_label ?? '',
    });
  }

  protected reset(): void {
    if (!this.request.pending()) this.closeForm();
  }

  private closeForm(): void {
    this.editor().nativeElement.close();
    this.request.error.set('');
    this.form.reset();
    this.custom.reset();
    this.chosenService.reset();
    this.showCustom.set(false);
    this.items.set([]);
    this.editId.set(null);
  }

  protected save(): void {
    const { name, description, duration, price, discount, value, label } = this.form.getRawValue();
    if (this.form.invalid || name.trim().length < 2 || (discount === 'percent' && value > 100) ||
        (this.packageMode && (!this.items().length || this.items().length > 20))) {
      this.request.error.set('Check the name, duration, price, and discount. A package needs 1 to 20 items.');
      return;
    }
    void this.request.run(async () => {
      const pricing = { name: name.trim(), sell_price_rupees: price, discount_type: discount, discount_value: discount === 'none' ? 0 : value, is_active: true };
      if (this.packageMode) {
        await this.api.savePackage({ ...pricing, total_duration_minutes: duration, day_before_label: label.trim() || null, items: this.items() }, this.editId());
      } else {
        await this.api.saveService({ ...pricing, description: description.trim() || null, duration_minutes: duration }, this.editId());
      }
      this.closeForm();
      this.searchQuery.set('');
      this.notice.set(this.packageMode ? 'Package saved.' : 'Service saved.');
      await this.load();
    });
  }

  protected remove(): void {
    const id = this.deleteId();
    if (id === null) return;
    void this.request.run(async () => {
      if (this.packageMode) await this.api.deletePackage(id); else await this.api.deleteService(id);
      this.deleteId.set(null);
      await this.load();
    });
  }

  private addItem(item: PackageItem): void { this.items.update(items => [...items, item]); this.setSuggestedTotals(); }
  private setSuggestedTotals(): void { this.form.patchValue({ duration: this.suggestedDuration() || 30, price: this.suggestedPrice() }); }
  private async load(): Promise<void> {
    const shop = await this.api.shop();
    this.services.set(shop.services);
    if (this.packageMode) this.packages.set(await this.api.packages());
  }
}
