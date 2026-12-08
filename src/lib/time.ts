/** "2hour 15min" — the format used in the original design. */
export function formatDurationLong(seconds: number): string {
  const total = Math.round(seconds / 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}min`;
  if (m === 0) return `${h}hour`;
  return `${h}hour ${m}min`;
}

/** "45min" / "1h 05min" for map chips. */
export function formatDurationShort(seconds: number): string {
  const total = Math.max(1, Math.round(seconds / 60));
  if (total < 60) return `${total}min`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${h}h ${String(m).padStart(2, "0")}min`;
}

export function formatClock(minutesAfterMidnight: number, withPeriod = true): string {
  const m = ((Math.round(minutesAfterMidnight) % 1440) + 1440) % 1440;
  const h24 = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2, "0");
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return withPeriod ? `${h12}:${mm} ${h24 < 12 ? "AM" : "PM"}` : `${h12}:${mm}`;
}

export function formatMiles(meters: number): string {
  const mi = meters / 1609.344;
  if (mi < 0.1) return `${Math.round(meters * 3.28084 / 10) * 10} ft`;
  return `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function formatTripDate(iso: string): string {
  const [, mo, d] = iso.split("-").map(Number);
  return `${MONTHS[mo - 1]} ${d}`;
}
