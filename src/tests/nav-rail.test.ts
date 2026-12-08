/** Driving-mode rail: which point the car last left and which one it is heading to, from nav state. */
import { describe, expect, it } from "vitest";
import { navProgress, type RoutePoint } from "@/components/navigation/NavRail";

const pts = (n: number): RoutePoint[] => Array.from({ length: n }, (_, i) => ({ key: `p${i}`, category: i === 0 || i === n - 1 ? "home" : "beach", name: `P${i}` }));

describe("navProgress", () => {
  it("driving leg i: departed point i, heading to i + 1", () => {
    expect(navProgress(pts(5), 0, false)).toEqual({ departure: 0, next: 1 });
    expect(navProgress(pts(5), 2, false)).toEqual({ departure: 2, next: 3 });
  });
  it("arrived at the end of leg i: the car is at i + 1 and leaves from there next", () => {
    expect(navProgress(pts(5), 0, true)).toEqual({ departure: 1, next: 2 });
  });
  it("arrived home on a 1-stop trip: only Home, nothing ahead", () => {
    expect(navProgress(pts(3), 1, true)).toEqual({ departure: 2, next: -1 });
  });
});
