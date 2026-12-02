import { headers } from "next/headers";

/**
 * Strips port numbers and normalizes incoming request hostnames for tenant lookup.
 */
export function normalizeHostname(rawHost: string): string {
  const first = rawHost.split(",")[0] ?? rawHost;
  const hostWithoutPort = first.split(":")[0] ?? first;
  return hostWithoutPort.trim().toLowerCase();
}

export async function getRequestHostname(): Promise<string> {
  const headerStore = await headers();
  const rawHost = headerStore.get("x-forwarded-host") ?? headerStore.get("host") ?? "localhost";
  return normalizeHostname(rawHost);
}
