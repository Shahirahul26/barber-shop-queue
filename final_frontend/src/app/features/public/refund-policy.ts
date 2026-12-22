import { Component } from '@angular/core';

@Component({
  template: `<section class="wrap max-w-3xl py-10">
    <h1 class="page-title">Refund &amp; Cancellation Policy</h1>
    <p class="muted">Effective 16 December 2026</p>
    <article class="panel mt-5 space-y-3 leading-relaxed">
      <p>This policy explains how appointment cancellations, platform booking convenience fees, GroomNize Wallet credits, and shop subscriptions are handled.</p>
      <h2 class="pt-3 text-lg font-bold">1. Customer Appointment Cancellations</h2>
      <p>Customers receive 30 days of free appointment booking after registration. After the free trial, a small Platform Booking Convenience Fee (₹0 for totals up to ₹500; ₹10 for ₹501–₹1,000; ₹20 for ₹1,001–₹2,000; ₹25 above ₹2,000) applies to confirm appointments. This convenience fee is kept by GroomNize and is not deducted from the shop's service bill.</p>
      <p><strong>If a customer cancels an appointment or does not show up (no-show), the Platform Booking Convenience Fee is non-refundable.</strong></p>
      <h2 class="pt-3 text-lg font-bold">2. Shop / Barber Cancellations &amp; Emergency Closures</h2>
      <p>If a salon or barber cancels a confirmed appointment — or marks an emergency closed date affecting existing appointments — <strong>100% of the Platform Booking Convenience Fee</strong> (including any GroomNize Wallet balance used) is automatically refunded to the customer's <strong>GroomNize Wallet</strong> immediately.</p>
      <h2 class="pt-3 text-lg font-bold">3. GroomNize Wallet &amp; Referral Tokens</h2>
      <p>Wallet credits (from barber cancellation refunds or referral rewards) can be redeemed toward Platform Booking Convenience Fees on future appointments on GroomNize. Wallet credits are non-transferable and non-withdrawable to bank accounts.</p>
      <h2 class="pt-3 text-lg font-bold">4. Partner Shop Subscriptions</h2>
      <p>Approved shops receive a 30-day free trial. Paid subscription plans (1 Month, 6 Months, and 1 Year) activate immediately upon successful payment and are non-refundable once the billing period begins. For duplicate charges or failed activations, please reach out via our Contact Us page within 7 days for resolution.</p>
    </article>
  </section>`,
})
export class RefundPolicy {}
