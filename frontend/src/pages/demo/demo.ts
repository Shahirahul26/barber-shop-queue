import { Component, ViewEncapsulation, computed, signal } from '@angular/core';
import { mediaPageFonts, PageView } from '../../page-view';

interface DemoChapter {
  id: string;
  title: string;
  start: number;
}

@Component({
  selector: 'app-demo',
  templateUrl: './demo.html',
  encapsulation: ViewEncapsulation.None,
  styleUrl: './demo.css',
})
export class DemoPage extends PageView {
  constructor() {
    super({
      bodyClass: 'antialiased selection:bg-[#e2f752] selection:text-[#091e19]',
      links: [mediaPageFonts],
      scripts: [],
    });
  }

  readonly staffChapters: DemoChapter[] = [
    { id: 'register', title: '1. Register Shop & GPS', start: 0.0 },
    { id: 'approval_login', title: '2. Admin Approval & Login', start: 23.33 },
    { id: 'services', title: '3. Services (Add, Edit, Delete)', start: 41.14 },
    { id: 'team', title: '4. Team, Availability, Leave & Invite', start: 59.5 },
    { id: 'walkin', title: '5. Walk-In Token (Multi-Service)', start: 75.08 },
    { id: 'queue', title: '6. Live Queue (Start, Done, Pause, Skip)', start: 89.89 },
    { id: 'appointments', title: '7. Appointments', start: 101.94 },
    { id: 'analytics', title: '8. Analytics & Transparency', start: 109.55 },
    { id: 'settings', title: '9. Settings (MPIN, Password & Link)', start: 123.47 },
    { id: 'shop_qr', title: '10. Shop Details, Photo & Wall QR', start: 132.4 },
    { id: 'logout', title: '11. Logout', start: 145.08 },
  ];

  readonly customerChapters: DemoChapter[] = [
    { id: 'c_signup', title: '1. Customer Sign Up & OTP', start: 0.0 },
    { id: 'c_qr_scan', title: '2. Scan Shop QR → Direct Shop Page', start: 15.2 },
    { id: 'c_browse', title: '3. Browse Shops & Gender Filter', start: 30.92 },
    { id: 'c_shop', title: '4. Shop Details, Photo & Maps', start: 41.77 },
    { id: 'c_join', title: '5. Join Live Queue (Multi-Service)', start: 50.77 },
    { id: 'c_track', title: '6. Live Queue Tracking', start: 62.37 },
    { id: 'c_appt', title: '7. Book Appointment (Self or Other)', start: 70.41 },
    { id: 'c_profile', title: '8. My Profile & Service History', start: 82.58 },
    { id: 'c_logout', title: '9. Logout', start: 90.19 },
  ];

  readonly activeMode = signal<'staff' | 'customer'>('staff');
  readonly chapters = computed(() =>
    this.activeMode() === 'staff' ? this.staffChapters : this.customerChapters
  );
  readonly videoSrc = computed(() =>
    this.activeMode() === 'staff' ? '/static/demo.mp4?v=3' : '/static/customer_demo.mp4?v=2'
  );
  readonly downloadUrl = computed(() =>
    this.activeMode() === 'staff' ? '/static/demo.mp4' : '/static/customer_demo.mp4'
  );
  readonly downloadName = computed(() =>
    this.activeMode() === 'staff' ? 'GroomNize_Staff_Demo.mp4' : 'GroomNize_Customer_Demo.mp4'
  );
  readonly currentChapter = signal<DemoChapter>(this.staffChapters[0]);

  protected override start(): void {
    const mode = new URLSearchParams(location.search).get('mode');
    if (mode === 'customer') {
      this.activeMode.set('customer');
      this.currentChapter.set(this.customerChapters[0]);
    }
    const pauseOnHide = () => {
      const video = this.document.getElementById('demo-video') as HTMLVideoElement | null;
      if (video && !video.paused) {
        video.pause();
      }
    };
    const onVisibility = () => {
      if (this.document.hidden || this.document.visibilityState === 'hidden') {
        pauseOnHide();
      }
    };
    this.document.addEventListener('visibilitychange', onVisibility);
    this.document.addEventListener('freeze', pauseOnHide);
    window.addEventListener('pagehide', pauseOnHide);
    this.destroy.onDestroy(() => {
      this.document.removeEventListener('visibilitychange', onVisibility);
      this.document.removeEventListener('freeze', pauseOnHide);
      window.removeEventListener('pagehide', pauseOnHide);
    });
  }

  switchMode(mode: 'staff' | 'customer', video: HTMLVideoElement): void {
    if (this.activeMode() === mode) return;
    this.activeMode.set(mode);
    const list = this.chapters();
    this.currentChapter.set(list[0]);
    video.pause();
    video.currentTime = 0;
    video.load();
  }

  seek(video: HTMLVideoElement, chapter: DemoChapter): void {
    video.currentTime = chapter.start;
    this.currentChapter.set(chapter);
    void video.play().catch(() => {});
  }

  updateChapter(time: number): void {
    const list = this.chapters();
    const chapter = list.reduce((active, item) => (time >= item.start ? item : active), list[0]);
    this.currentChapter.set(chapter);
  }
}
