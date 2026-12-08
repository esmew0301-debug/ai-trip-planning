/**
 * Road-network driving time and distance between catalogue places, measured once with the OSRM
 * driving router (scripts/measure-drive-matrix.mjs → drive-matrix.json). Typical speeds, no live
 * traffic. The planner compares candidate itineraries with these; the trip's own route is routed live.
 */
import M from "./drive-matrix.json";

export const DRIVE_SOURCE = `${M.source} · measured ${M.measuredAt}`;
const IDX = new Map(M.ids.map((id, i) => [id, i]));

/** Measured road drive between two catalogue places, or undefined when either is not in the table. */
export function roadDrive(a: string, b: string): { minutes: number; km: number } | undefined {
  if (a === b) return { minutes: 0, km: 0 };
  const i = IDX.get(a);
  const j = IDX.get(b);
  if (i === undefined || j === undefined) return undefined;
  const s = M.seconds[i][j];
  const m = M.meters[i][j];
  if (s == null || m == null) return undefined;
  return { minutes: s / 60, km: m / 1000 };
}
