import type { ReactNode } from "react";
import { PLATFORM_NAME } from "@selvanta/configuration";
import { StatusBadge } from "@selvanta/ui";

interface DashboardLayoutProps {
  children: ReactNode;
}

export function DashboardLayout({ children }: DashboardLayoutProps) {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 px-6 py-4">
        <div className="mx-auto flex max-w-6xl items-center justify-between">
          <span className="text-lg font-semibold tracking-wide text-white">
            {PLATFORM_NAME} Merchant
          </span>
          <StatusBadge tone="violet">Foundation Scaffold</StatusBadge>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-10">{children}</main>
    </div>
  );
}
