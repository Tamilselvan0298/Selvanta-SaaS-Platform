import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "SELVANTA — Commerce Platform for Indian Online Sellers",
  description:
    "Launch and manage your online store with SELVANTA. Multi-tenant e-commerce SaaS built for Tamil Nadu and India.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
