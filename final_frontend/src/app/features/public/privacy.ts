import { Component } from '@angular/core';

@Component({
  template: `<section class="wrap max-w-3xl py-10">
    <h1 class="page-title">Privacy Policy</h1>
    <p class="muted">Effective 16 December 2026</p>
    <article class="panel mt-5 space-y-3 leading-relaxed">
      <p>GroomNize respects your privacy and is committed to protecting the personal information of customers, shop owners, and staff who use our live queue and appointment booking platform.</p>
      <h2 class="pt-3 text-lg font-bold">Information we collect</h2>
      <p>We collect account and booking details you provide directly, including your name, email address, phone number, date of birth, gender, appointment history, shop registration KYC details (for salon partners), and wallet/referral transaction records.</p>
      <h2 class="pt-3 text-lg font-bold">How we use your information</h2>
      <p>We use your information to manage live queues and appointments, send OTP verifications and booking alerts (via email, web push, or SMS), process platform booking convenience fees and shop subscriptions through authorized payment gateways (such as Razorpay), credit referral rewards and wallet refunds, and prevent fraud.</p>
      <h2 class="pt-3 text-lg font-bold">Payments and financial data</h2>
      <p>Online payments are processed securely by our PCI-DSS compliant payment gateway partner (Razorpay). GroomNize does not store your card numbers, CVV, UPI PIN, or net-banking credentials.</p>
      <h2 class="pt-3 text-lg font-bold">Data sharing</h2>
      <p>Your booking details (name, phone number, selected services, and appointment time) are shared only with the specific salon or barbershop you choose to visit, and with infrastructure providers strictly required to deliver the service. We never sell your personal data.</p>
      <h2 class="pt-3 text-lg font-bold">Data security and retention</h2>
      <p>We use encrypted HTTPS transport, hashed credentials/MPINs, and role-based access controls to protect your data. You may request profile updates or account assistance at any time through our Contact Us page.</p>
    </article>
  </section>`,
})
export class PrivacyPolicy {}
