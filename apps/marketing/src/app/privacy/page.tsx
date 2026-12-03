import type { Metadata } from "next";
import { LegalPageShell } from "@/components/LegalPageShell";

export const metadata: Metadata = {
  title: "Privacy Policy — SELVANTA",
  description:
    "How SELVANTA collects, uses, secures, and protects merchant and customer data across our multi-tenant e-commerce SaaS platform.",
};

export default function PrivacyPolicyPage() {
  return (
    <LegalPageShell
      badge="Legal & Privacy"
      title="Privacy Policy"
      subtitle="SELVANTA is committed to protecting the privacy and security of merchants and shoppers using our commerce platform."
    >
      <section className="space-y-3">
        <h2>1. Information We Collect</h2>
        <p>
          When you register for a SELVANTA subscription, create a store, or contact our support
          team, we collect business and account details including your name, email address, phone
          number, store name, business category, and optional GSTIN or business address.
        </p>
        <p>
          When shoppers place orders on merchant storefronts powered by SELVANTA, we process
          customer name, contact email/phone, shipping address, and order items solely on behalf of
          the respective merchant to fulfill orders and send transaction updates.
        </p>
      </section>

      <section className="space-y-3">
        <h2>2. Payments &amp; Financial Security</h2>
        <p>
          Online subscription payments and storefront digital payments (UPI, GPay, PhonePe, cards,
          net banking) are processed securely through <strong>Razorpay</strong>. SELVANTA does{" "}
          <strong>not</strong> store raw debit/credit card numbers, CVV codes, UPI PINs, or
          net-banking passwords on our servers.
        </p>
      </section>

      <section className="space-y-3">
        <h2>3. How We Use Information</h2>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>Provision and maintain your isolated SELVANTA store and Merchant Dashboard.</li>
          <li>Authenticate users securely via Firebase Authentication.</li>
          <li>Verify subscription payments, process invoices, and prevent fraud or abuse.</li>
          <li>Store uploaded product and banner media privately in encrypted cloud storage.</li>
          <li>Respond to customer support, technical assistance, and legal compliance requests.</li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2>4. Data Isolation, Retention &amp; Sharing</h2>
        <p>
          We never sell personal or merchant data to third-party advertisers. Data is strictly
          isolated per merchant store and shared only with essential infrastructure and payment
          partners (Google Cloud, Firebase Authentication, Neon PostgreSQL, and Razorpay) required
          to operate the service, or when required by Indian law.
        </p>
      </section>

      <section className="space-y-3">
        <h2>5. Your Rights &amp; Contact</h2>
        <p>
          You may request access, correction, or deletion of your SELVANTA account data by emailing{" "}
          <a href="mailto:selvanta.official@gmail.com">selvanta.official@gmail.com</a>. We respond
          to privacy requests within 7 business days.
        </p>
      </section>
    </LegalPageShell>
  );
}
