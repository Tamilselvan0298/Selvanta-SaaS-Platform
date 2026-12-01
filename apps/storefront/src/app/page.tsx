import { headers } from "next/headers";
import { StatusBadge } from "@selvanta/ui";
import { normalizeHostname } from "@/lib/tenant";

export const dynamic = "force-dynamic";

export default async function StorefrontHomePage() {
  const headerStore = await headers();
  const rawHost = headerStore.get("x-forwarded-host") ?? headerStore.get("host") ?? "localhost";
  const hostname = normalizeHostname(rawHost);

  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col justify-center gap-6 px-6 py-16">
      <StatusBadge tone="violet">SSR Multi-Tenant Storefront Scaffold</StatusBadge>
      <h1 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">
        SELVANTA Customer Storefront
      </h1>
      <p className="text-slate-300">
        Resolved request host: <code className="rounded bg-slate-800 px-2 py-1">{hostname}</code>
      </p>
      <p className="max-w-2xl text-sm text-slate-400">
        Tenants are resolved strictly by validated hostname via the backend API (never from a
        client-supplied store ID). Full catalog, cart, and checkout routes will be implemented in
        Sprints 4 and 5.
      </p>
    </main>
  );
}
