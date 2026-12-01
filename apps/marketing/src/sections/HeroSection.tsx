import { StatusBadge } from "@selvanta/ui";

interface HeroSectionProps {
  platformName: string;
}

export function HeroSection({ platformName }: HeroSectionProps) {
  return (
    <section className="space-y-6">
      <StatusBadge tone="emerald">Foundation Scaffold</StatusBadge>
      <h1 className="text-4xl font-bold tracking-tight text-white sm:text-5xl">
        {platformName} Commerce Platform
      </h1>
      <p className="max-w-2xl text-lg text-slate-300">
        Multi-tenant e-commerce SaaS platform engineered for Tamil Nadu and Indian online sellers.
        This marketing website is independently deployable on Firebase Hosting.
      </p>
    </section>
  );
}
