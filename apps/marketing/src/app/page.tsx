import { PLATFORM_NAME, SUBSCRIPTION_TIERS_INR } from "@selvanta/configuration";
import { StatusBadge } from "@selvanta/ui";
import { HeroSection } from "@/sections/HeroSection";

export default function MarketingHomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-center gap-12 px-6 py-16">
      <HeroSection platformName={PLATFORM_NAME} />

      <section aria-label="Planned subscription tiers" className="grid gap-4 md:grid-cols-3">
        {SUBSCRIPTION_TIERS_INR.map((tier) => (
          <div
            key={tier.id}
            className="rounded-2xl border border-violet-500/20 bg-brand-900/60 p-6 backdrop-blur"
          >
            <StatusBadge tone="violet">{tier.name}</StatusBadge>
            <p className="mt-4 text-3xl font-semibold text-white">
              &#8377;{tier.monthlyPriceInr}
              <span className="text-sm font-normal text-slate-400"> / month</span>
            </p>
            <p className="mt-2 text-sm text-slate-300">
              Planned subscription tier for Indian online sellers. Billing integration begins in
              Sprint 7.
            </p>
          </div>
        ))}
      </section>
    </main>
  );
}
