import { DatePipe, TitleCasePipe } from '@angular/common';
import { Component, computed, ElementRef, inject, signal, viewChild } from '@angular/core';
import { FormBuilder, FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { StaffMember } from '../../core/api/shop.models';
import { RequestFeedback } from '../../shared/request-feedback';
import { RequestState } from '../../shared/request-state';
import { Invitation, ShopManagement, TeamRole } from './shop-management';
import { ShopPage } from './shop-page';

@Component({ imports: [ShopPage, DatePipe, TitleCasePipe, ReactiveFormsModule, RequestFeedback], templateUrl: './team.html' })
export class Team {
  private readonly api = inject(ShopManagement);
  protected readonly request = new RequestState();
  protected readonly loaded = signal(false);
  protected readonly members = signal<StaffMember[]>([]);
  protected readonly hasStaff = computed(() => this.members().some(member => member.role !== 'owner'));
  private readonly inviteDialog = viewChild.required<ElementRef<HTMLDialogElement>>('inviteDialog');
  protected readonly invitations = signal<Invitation[]>([]);
  protected readonly notice = signal('');
  protected readonly resetTarget = signal<StaffMember | null>(null);
  protected readonly password = new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.minLength(8), Validators.maxLength(128)] });
  protected readonly form = inject(FormBuilder).nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(100)]],
    email: ['', [Validators.required, Validators.email]], role: new FormControl<TeamRole>('barber', { nonNullable: true }),
    start: [''], specialities: [''],
  });

  constructor() { void this.request.run(() => this.load()); }

  protected initials(name: string): string {
    const words = name.trim().split(/\s+/);
    const last = words.length > 1 ? words[words.length - 1] : '';
    return (words[0].charAt(0) + last.charAt(0)).toUpperCase();
  }

  protected openInvite(): void {
    this.notice.set('');
    this.request.error.set('');
    this.form.reset();
    this.inviteDialog().nativeElement.showModal();
  }

  protected closeInvite(): void {
    if (this.request.pending()) return;
    this.request.error.set('');
    this.inviteDialog().nativeElement.close();
  }

  protected invite(): void {
    const { name, email, role, start, specialities } = this.form.getRawValue();
    if (this.form.invalid || name.trim().length < 2) { this.request.error.set('Enter a full name and a valid email address.'); return; }
    this.notice.set('');
    void this.request.run(async () => {
      await this.api.invite({ name: name.trim(), email: email.trim(), role, invite_type: role === 'barber' ? 'barber' : 'staff',
        career_started_on: role === 'barber' ? start || null : null,
        specialities: role === 'barber' ? specialities.split(',').map(value => value.trim()).filter(Boolean) : [] });
      this.inviteDialog().nativeElement.close();
      this.notice.set('Invitation created.');
      await this.load();
    });
  }

  protected cancel(id: number): void { void this.request.run(async () => { await this.api.cancelInvite(id); await this.load(); }); }
  protected toggle(member: StaffMember): void { void this.request.run(async () => { await this.api.setStaffStatus(member.id, !member.is_active); await this.load(); }); }
  protected resetPassword(): void {
    const member = this.resetTarget();
    if (!member || this.password.invalid) return;
    void this.request.run(async () => {
      await this.api.resetStaffPassword(member.id, this.password.value);
      this.password.reset();
      this.resetTarget.set(null);
      this.notice.set('Temporary password saved. The staff member must change it at sign-in.');
    });
  }
  private async load(): Promise<void> {
    const [members, invites] = await Promise.all([this.api.team(), this.api.invitations()]);
    this.members.set(members);
    this.invitations.set(invites.filter(invite => invite.status === 'pending'));
    this.loaded.set(true);
  }
}
