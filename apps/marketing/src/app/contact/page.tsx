import type { Metadata } from "next";
import Link from "next/link";
import { LegalPageShell } from "@/components/LegalPageShell";

export const metadata: Metadata = {
  title: "Contact Us — SELVANTA",
  description:
    "Reach the SELVANTA Commerce Platform support and onboarding team in Tamil Nadu, India.",
};

export default function ContactPage() {
  const merchantAppUrl = (process.env.NEXT_PUBLIC_MERCHANT_URL || "http://localhost:5173").replace(
    /\/+$/,
    "",
  );

  return (
    <LegalPageShell
      badge="Customer Support"
      title="Contact Us"
      subtitle="Have questions about launching your brand on SELVANTA, billing, Razorpay setup, or custom domains? Our team is here to help."
    >
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="rounded-2xl border border-purple-500/25 bg-[#0A051C] p-5">
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-amber-300">
            Official Support Email
          </p>
          <a
            href="mailto:selvanta.official@gmail.com"
            className="mt-2 block text-base font-bold !text-white !no-underline hover:!text-purple-300"
          >
            selvanta.official@gmail.com
          </a>
          <p className="mt-1.5 text-xs text-slate-400">
            For merchant onboarding, billing, refunds, and technical support. Typical response time:
            within 24 business hours.
          </p>
        </div>

        <div className="rounded-2xl border border-purple-500/25 bg-[#0A051C] p-5">
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-purple-300">
            Operating Location &amp; Hours
          </p>
          <p className="mt-2 text-base font-bold text-white">Tamil Nadu, India</p>
          <p className="mt-1.5 text-xs text-slate-400">
            Monday – Saturday · 9:00 AM – 7:00 PM IST (excluding public holidays)
          </p>
        </div>
      </div>

      <section className="space-y-3 border-t border-white/10 pt-6">
        <h2>Platform &amp; Billing Details</h2>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <strong>Platform Name:</strong> SELVANTA Commerce Platform
          </li>
          <li>
            <strong>Website:</strong> <a href="https://selvanta.in">https://selvanta.in</a>
          </li>
          <li>
            <strong>Merchant Portal:</strong>{" "}
            <a href={`${merchantAppUrl}/login`}>{merchantAppUrl}</a>
          </li>
          <li>
            <strong>Grievance &amp; Refund Desk:</strong>{" "}
            <a href="mailto:selvanta.official@gmail.com">selvanta.official@gmail.com</a>
          </li>
        </ul>
      </section>

      <div className="flex flex-wrap gap-3 pt-2">
        <a
          href="mailto:selvanta.official@gmail.com?subject=SELVANTA%20Support%20Inquiry"
          className="rounded-full bg-gradient-to-r from-[#9333EA] to-[#A855F7] px-6 py-2.5 text-xs font-bold !text-white !no-underline shadow-lg shadow-purple-700/35 transition hover:brightness-110"
        >
          Email Support →
        </a>
        <Link
          href="/#pricing"
          className="rounded-full border border-purple-400/35 bg-white/[0.04] px-6 py-2.5 text-xs font-semibold !text-purple-100 !no-underline transition hover:bg-purple-500/15"
        >
          View Plans &amp; Pricing
        </Link>
      </div>
    </LegalPageShell>
  );
}
