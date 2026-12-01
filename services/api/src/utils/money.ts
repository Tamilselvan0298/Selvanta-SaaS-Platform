/**
 * Paise conversion helpers for financial precision.
 * All currency amounts are persisted as BigInt paise and exchanged as integer strings in JSON.
 */
export function paiseToJson(amount: bigint): string {
  return amount.toString(10);
}

export function jsonToPaise(value: string): bigint {
  if (!/^\d+$/.test(value)) {
    throw new Error("Paise amount must be a non-negative integer string");
  }
  return BigInt(value);
}
