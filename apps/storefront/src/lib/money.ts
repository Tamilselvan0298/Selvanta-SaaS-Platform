export function formatPaiseInr(paiseString: string): string {
  const paise = BigInt(paiseString || "0");
  const whole = paise / 100n;
  const fraction = (paise % 100n).toString().padStart(2, "0");
  const wholeFormatted = Number(whole).toLocaleString("en-IN");
  return fraction === "00" ? `₹${wholeFormatted}` : `₹${wholeFormatted}.${fraction}`;
}
