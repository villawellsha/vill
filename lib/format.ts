/** ₱14,400 (whole pesos). */
export function peso(amount: number): string {
  const n = Math.round(amount);
  return `${n < 0 ? "−" : ""}₱${Math.abs(n).toLocaleString("en-US")}`;
}

export function guestsLabel(min: number, max: number): string {
  return min === max ? `${min} guests` : `${min}–${max} guests`;
}

export function plural(n: number, one: string, many = one + "s"): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "0968 273 8715" for a stored 09XXXXXXXXX number. */
export function formatMobile(mobile: string): string {
  const m = mobile.replace(/^\+63/, "0");
  return /^09\d{9}$/.test(m) ? `${m.slice(0, 4)} ${m.slice(4, 7)} ${m.slice(7)}` : mobile;
}
