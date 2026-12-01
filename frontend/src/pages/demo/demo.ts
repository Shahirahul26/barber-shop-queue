import { Component, ViewEncapsulation, signal } from '@angular/core';
import { PageView } from '../../page-view';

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
      links: [],
      scripts: [
        { src: 'https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js' },
      ],
    });
  }

  readonly chapters = [
    { id: 'register', title: '1. Register Shop & GPS', start: 0.0 },
    { id: 'approval_login', title: '2. Admin Approval & Login', start: 32.17 },
    { id: 'services', title: '3. Services (Add, Edit, Delete)', start: 52.58 },
    { id: 'team', title: '4. Team, Availability, Leave & Invite', start: 76.41 },
    { id: 'walkin', title: '5. Walk-In Token (Multi-Service)', start: 104.36 },
    { id: 'queue', title: '6. Live Queue (Start, Done, Pause, Skip)', start: 125.59 },
    { id: 'appointments', title: '7. Appointments', start: 146.38 },
    { id: 'analytics', title: '8. Analytics & Transparency', start: 157.67 },
    { id: 'settings', title: '9. Settings (MPIN, Password & Link)', start: 177.55 },
    { id: 'shop_qr', title: '10. Shop Details, Photo & Wall QR', start: 191.91 },
    { id: 'logout', title: '11. Logout', start: 210.64 },
  ];
  readonly currentChapter = signal(this.chapters[0]);

  seek(video: HTMLVideoElement, chapter: (typeof this.chapters)[number]): void {
    video.currentTime = chapter.start;
    this.currentChapter.set(chapter);
    void video.play().catch(() => {});
  }

  updateChapter(time: number): void {
    const chapter = this.chapters.reduce((active, item) => time >= item.start ? item : active);
    this.currentChapter.set(chapter);
  }
}
