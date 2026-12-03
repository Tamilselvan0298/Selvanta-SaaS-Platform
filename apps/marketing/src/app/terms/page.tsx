import type { Metadata } from "next";
import { LegalPageShell } from "@/components/LegalPageShell";

export const metadata: Metadata = {
  title: "Terms & Conditions — SELVANTA",
  description:
    "Terms of Service governing SELVANTA SaaS subscriptions, merchant stores, billing, and acceptable use.",
};

export default function TermsPage() {
  return (
    <LegalPageShell
      badge="Terms of Service"
      title="Terms &amp; Conditions"
      subtitle="These Terms & Conditions govern your access to and use of the SELVANTA e-commerce SaaS platform and related services."
    >
      <section className="space-y-3">
        <h2>1. Platform Scope</h2>
        <p>
          SELVANTA provides multi-tenant e-commerce software enabling Indian businesses and creators
          to build, publish, and manage independent online stores. SELVANTA operates solely as a
          technology provider and is not a party to transactions between merchants and their end
          customers.
        </p>
      </section>

      <section className="space-y-3">
        <h2>2. Subscriptions, Pricing &amp; Zero Commission</h2>
        <p>
          Subscription plans (Starter, Growth, and Scale) are billed in Indian Rupees (INR) on a
          monthly or annual cycle as displayed on <strong>selvanta.in</strong>. SELVANTA charges{" "}
          <strong>0% sales commission</strong> on merchant orders; standard payment gateway fees
          from Razorpay apply directly to online transactions processed through a merchant&apos;s
          Razorpay account.
        </p>
      </section>

      <section className="space-y-3">
        <h2>3. Merchant Responsibilities &amp; Acceptable Use</h2>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            You are responsible for keeping your account credentials secure and maintaining accurate
            business, pricing, tax, and product information on your storefront.
          </li>
          <li>
            You agree not to list illegal, counterfeit, restricted, or fraudulent goods or violate
            applicable Indian e-commerce, consumer protection, or payment regulations.
          </li>
          <li>
            SELVANTA reserves the right to suspend stores that engage in fraud, abuse, or policy
            violations.
          </li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2>4. Intellectual Property</h2>
        <p>
          Merchants retain 100% ownership of their brand names, logos, product photography, and
          customer lists. SELVANTA retains ownership of the SELVANTA software platform, themes, and
          trademarks.
        </p>
      </section>

      <section className="space-y-3">
        <h2>5. Governing Law &amp; Contact</h2>
        <p>
          These terms are governed by the laws of India, with exclusive jurisdiction in the courts
          of Tamil Nadu, India. For questions regarding these terms, contact{" "}
          <a href="mailto:selvanta.official@gmail.com">selvanta.official@gmail.com</a>.
        </p>
      </section>
    </LegalPageShell>
  );
}
