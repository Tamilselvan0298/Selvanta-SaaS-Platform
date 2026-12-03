import Link from "next/link";

interface StoreNotFoundViewProps {
  hostname: string;
  devStores?: Array<{ name: string; slug: string }>;
}

export function StoreNotFoundView({ hostname, devStores = [] }: StoreNotFoundViewProps) {
  const merchantBaseUrl = (process.env.NEXT_PUBLIC_MERCHANT_URL || "http://localhost:5173").replace(
    /\/+$/,
    "",
  );
  const merchantDesignUrl = `${merchantBaseUrl}/design`;

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-6 bg-[#0b051d] px-6 py-16 text-slate-100">
      <span className="w-fit rounded-full bg-violet-500/15 px-3 py-1 text-xs font-semibold text-violet-200 ring-1 ring-violet-400/30">
        SELVANTA Storefront
      </span>
      <h1 className="text-3xl font-bold text-white">No published store found for {hostname}</h1>
      <p className="text-sm text-slate-300">
        Either this store has not been published yet (still in{" "}
        <code className="text-amber-300">DRAFT</code>), or no verified store domain matches this
        hostname.
      </p>

      {devStores.length > 0 ? (
        <div className="space-y-3 rounded-2xl border border-violet-500/25 bg-[#150933] p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-violet-300">
            Published Local Dev Stores
          </p>
          <div className="space-y-2">
            {devStores.map((store) => (
              <a
                key={store.slug}
                href={`http://${store.slug}.localhost:3001`}
                className="flex items-center justify-between rounded-xl border border-violet-500/20 bg-[#0b051d] px-4 py-3 text-sm font-medium text-white hover:border-violet-400"
              >
                <span>{store.name}</span>
                <span className="font-mono text-xs text-violet-300">
                  {store.slug}.localhost:3001 ↗
                </span>
              </a>
            ))}
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-violet-500/20 bg-[#150933] p-5 text-xs text-slate-300">
          <p className="font-semibold text-white">How to publish your store:</p>
          <ol className="mt-2 list-decimal space-y-1 pl-4">
            <li>
              Open your Merchant Dashboard at{" "}
              <Link href={merchantDesignUrl} className="font-mono text-violet-300 underline">
                {merchantDesignUrl}
              </Link>
              .
            </li>
            <li>
              Select a theme and click <strong>Publish Store</strong>.
            </li>
            <li>
              Add at least one <strong>ACTIVE</strong> product on{" "}
              <code className="text-violet-300">/products</code>, then open your storefront link
              from the dashboard!
            </li>
          </ol>
        </div>
      )}
    </main>
  );
}
