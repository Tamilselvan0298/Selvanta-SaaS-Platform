import type { ReactNode } from "react";
import { PLATFORM_NAME } from "@selvanta/configuration";
import { StatusBadge } from "@selvanta/ui";

interface AuthLayoutProps {
  title: string;
  subtitle: string;
  children: ReactNode;
}

export function AuthLayout({ title, subtitle, children }: AuthLayoutProps) {
  return (
    <div className="flex min-h-screen flex-col justify-center bg-[#0b051d] px-4 py-12 text-slate-100">
      <div className="mx-auto w-full max-w-md space-y-6">
        <div className="space-y-2 text-center">
          <StatusBadge tone="violet">{PLATFORM_NAME} Merchant Portal</StatusBadge>
          <h1 className="text-2xl font-bold tracking-tight text-white">{title}</h1>
          <p className="text-sm text-slate-400">{subtitle}</p>
        </div>

        <div className="rounded-2xl border border-violet-500/20 bg-[#150933]/90 p-6 shadow-xl shadow-black/40 backdrop-blur">
          {children}
        </div>
      </div>
    </div>
  );
}
