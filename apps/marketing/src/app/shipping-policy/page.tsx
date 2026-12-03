import type { Metadata } from "next";
import { LegalPageShell } from "@/components/LegalPageShell";

export const metadata: Metadata = {
  title: "Shipping & Service Delivery Policy — SELVANTA",
  description:
    "Digital SaaS provisioning and service delivery timelines for SELVANTA platform subscriptions.",
};

export default function ShippingPolicyPage() {
  return (
    <LegalPageShell
      badge="Service Delivery"
      title="Shipping &amp; Service Delivery Policy"
      subtitle="SELVANTA is a cloud-based software-as-a-service (SaaS) platform with instant digital activation."
    >
      <section className="space-y-3">
        <h2>1. Instant Digital Provisioning (No Physical Shipping)</h2>
        <p>
          All SELVANTA plans (Starter, Growth, and Scale) are{" "}
          <strong>100% digital software subscriptions</strong>. No physical goods are shipped for
          platform plan purchases.
        </p>
        <p>
          Immediately after your subscription payment is verified through Razorpay, your Merchant
          Dashboard access, store workspace, and active subscription status are provisioned
          automatically — typically within <strong>1 to 5 minutes</strong>.
        </p>
      </section>

      <section className="space-y-3">
        <h2>2. Delivery Confirmation &amp; Access</h2>
        <p>
          Upon successful checkout on <strong>selvanta.in</strong>, you receive instant on-screen
          access credentials and confirmation for your Merchant Dashboard at{" "}
          <strong>app.selvanta.in</strong>. If you experience any delay in activation after payment,
          email <a href="mailto:selvanta.official@gmail.com">selvanta.official@gmail.com</a> with
          your Razorpay payment ID for priority assistance.
        </p>
      </section>

      <section className="space-y-3">
        <h2>3. Physical Shipping by Independent Merchants</h2>
        <p>
          Independent retail brands operating storefronts powered by SELVANTA are solely responsible
          for packaging, dispatching, and delivering physical products ordered by their shoppers
          according to the shipping terms published on their individual storefronts.
        </p>
      </section>
    </LegalPageShell>
  );
}
