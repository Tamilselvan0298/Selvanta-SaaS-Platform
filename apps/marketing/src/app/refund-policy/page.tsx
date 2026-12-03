import type { Metadata } from "next";
import { LegalPageShell } from "@/components/LegalPageShell";

export const metadata: Metadata = {
  title: "Cancellation & Refund Policy — SELVANTA",
  description:
    "Clear subscription cancellation, refund eligibility, and processing timeline policy for SELVANTA SaaS plans.",
};

export default function RefundPolicyPage() {
  return (
    <LegalPageShell
      badge="Billing & Refunds"
      title="Cancellation &amp; Refund Policy"
      subtitle="Transparent cancellation and refund guidelines for SELVANTA SaaS subscriptions and platform billing."
    >
      <section className="space-y-3">
        <h2>1. Subscription Cancellation</h2>
        <p>
          You may cancel your SELVANTA subscription plan at any time before your next billing cycle
          by contacting <a href="mailto:selvanta.official@gmail.com">selvanta.official@gmail.com</a>{" "}
          from your registered account email. Once cancelled, no further renewal charges will be
          billed, and your store remains accessible through the end of the current paid period.
        </p>
      </section>

      <section className="space-y-3">
        <h2>2. Refund Eligibility</h2>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <strong>Duplicate or Erroneous Charges:</strong> 100% refundable upon verification.
          </li>
          <li>
            <strong>First-Time Plan Purchases:</strong> Eligible for a full refund within{" "}
            <strong>7 calendar days</strong> of payment if technical issues on SELVANTA prevent you
            from accessing or provisioning your store.
          </li>
          <li>
            <strong>Partial Billing Periods:</strong> Outside the 7-day window, monthly and annual
            subscription fees are non-refundable for unused portions of an active billing cycle.
          </li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2>3. Refund Processing Timeline</h2>
        <p>
          Approved refunds are initiated back to your original payment method via Razorpay within{" "}
          <strong>2 business days</strong> of approval and typically reflect in your bank account,
          UPI app, or card statement within <strong>5–7 business days</strong> depending on your
          bank.
        </p>
      </section>

      <section className="space-y-3">
        <h2>4. Orders Placed on Independent Merchant Stores</h2>
        <p>
          For physical goods or services purchased from an independent brand storefront hosted on
          SELVANTA, cancellation, return, and refund policies are managed directly by that merchant
          store using the support contact displayed on their storefront&apos;s Policies page.
        </p>
      </section>
    </LegalPageShell>
  );
}
