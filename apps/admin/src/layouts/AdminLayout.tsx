import { PLATFORM_NAME } from "@selvanta/configuration";
import { StatusBadge } from "@selvanta/ui";
import type { ReactNode } from "react";

interface AdminLayoutProps {
  children: ReactNode;
}

export function AdminLayout({ children }: AdminLayoutProps) {
  return (
    <div className="min-h-screen bg-[#070312] text-slate-100">
      <header className="sticky top-0 z-20 border-b border-violet-500/20 bg-[#0d0521]/90 px-4 py-4 backdrop-blur sm:px-6">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-violet-600 to-amber-500 text-sm font-bold text-white">
              S
            </span>
            <span className="text-base font-bold tracking-wide text-white sm:text-lg">
              {PLATFORM_NAME} Super-Admin
            </span>
          </div>
          <StatusBadge tone="amber">Restricted Platform Console</StatusBadge>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">{children}</main>
    </div>
  );
}
