import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "SELVANTA Storefront",
  description: "Multi-tenant SSR storefront powered by SELVANTA Commerce Platform.",
};

export default function StorefrontLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
