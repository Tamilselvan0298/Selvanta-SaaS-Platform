/**
 * Converts a decimal rupee string (e.g. "499.50" or "1299") into an exact integer paise string
 * using string arithmetic — never floating-point multiplication.
 */
export function rupeesToPaiseString(input: string): string | null {
  const cleaned = input.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) {
    return null;
  }
  const [wholePart, decimalPart = ""] = cleaned.split(".");
  const paddedDecimals = (decimalPart + "00").slice(0, 2);
  const paise = BigInt(wholePart ?? "0") * 100n + BigInt(paddedDecimals);
  return paise.toString(10);
}

/**
 * Formats an integer paise string (e.g. "129900") into Indian Rupees display ("₹1,299.00").
 */
export function formatPaiseInr(paiseString: string): string {
  const paise = BigInt(paiseString || "0");
  const whole = paise / 100n;
  const fraction = (paise % 100n).toString().padStart(2, "0");
  const wholeFormatted = Number(whole).toLocaleString("en-IN");
  return fraction === "00" ? `₹${wholeFormatted}` : `₹${wholeFormatted}.${fraction}`;
}
