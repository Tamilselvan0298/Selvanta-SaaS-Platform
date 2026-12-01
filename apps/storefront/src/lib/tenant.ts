/**
 * Strips port numbers and normalizes incoming request hostnames for tenant lookup.
 */
export function normalizeHostname(rawHost: string): string {
  const hostWithoutPort = rawHost.split(":")[0] ?? rawHost;
  return hostWithoutPort.trim().toLowerCase();
}
