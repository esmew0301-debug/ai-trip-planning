/**
 * Sunset time from the NOAA solar-position algorithm (accurate to about a minute at mid latitudes).
 * Used instead of a hard-coded time so sunset plans follow the trip's date.
 */

const rad = Math.PI / 180;

/** Pacific time offset (hours) for a date: PDT from the 2nd Sunday of March to the 1st Sunday of November. */
export function pacificOffsetHours(isoDate: string): number {
  const [y, m, d] = isoDate.split("-").map(Number);
  const nthSunday = (month: number, n: number) => {
    const first = new Date(Date.UTC(y, month - 1, 1)).getUTCDay();
    return 1 + ((7 - first) % 7) + (n - 1) * 7;
  };
  const start = nthSunday(3, 2);
  const end = nthSunday(11, 1);
  const dst = (m > 3 && m < 11) || (m === 3 && d >= start) || (m === 11 && d < end);
  return dst ? -7 : -8;
}

/** Minutes after local midnight of sunset at (lat, lng) on isoDate, in the given UTC offset (hours). */
export function sunsetMinutes(isoDate: string, lat = 32.7157, lng = -117.1611, utcOffsetHours = pacificOffsetHours(isoDate)): number {
  const [y, m, d] = isoDate.split("-").map(Number);
  const date = Date.UTC(y, m - 1, d);
  const dayOfYear = Math.round((date - Date.UTC(y, 0, 0)) / 86400000);
  const gamma = ((2 * Math.PI) / 365) * (dayOfYear - 1 + 0.5);
  const eqTime =
    229.18 * (0.000075 + 0.001868 * Math.cos(gamma) - 0.032077 * Math.sin(gamma) - 0.014615 * Math.cos(2 * gamma) - 0.040849 * Math.sin(2 * gamma));
  const decl =
    0.006918 - 0.399912 * Math.cos(gamma) + 0.070257 * Math.sin(gamma) - 0.006758 * Math.cos(2 * gamma) + 0.000907 * Math.sin(2 * gamma) - 0.002697 * Math.cos(3 * gamma) + 0.00148 * Math.sin(3 * gamma);
  // Zenith 90.833° accounts for refraction and the sun's radius (official sunset).
  const cosH = Math.cos(90.833 * rad) / (Math.cos(lat * rad) * Math.cos(decl)) - Math.tan(lat * rad) * Math.tan(decl);
  const ha = Math.acos(Math.max(-1, Math.min(1, cosH))) / rad;
  const utcMinutes = 720 - 4 * (lng - ha) - eqTime;
  return Math.round(utcMinutes + utcOffsetHours * 60);
}
