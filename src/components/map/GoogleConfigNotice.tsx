"use client";
import { useEffect, useState } from "react";
import { API_LABEL, type GoogleBlocker } from "@/services/google/errors";
import { useTripStore } from "@/store/trip-store";

const BROWSER_KEY = Boolean(process.env.NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY?.trim());

type Status = {
  serverKey: boolean;
  mock: boolean;
  places: { ok: boolean; blocker?: GoogleBlocker };
  routes: { ok: boolean; blocker?: GoogleBlocker };
};

/**
 * Truthful Google Maps Platform status. The server checks the key against Google itself
 * (/api/google/status), the browser reports Maps JavaScript API errors by name, and any blocker
 * seen on a real request replaces the earlier result. Nothing here is shown as "connected"
 * unless Google actually answered.
 */
export function GoogleConfigNotice() {
  const [status, setStatus] = useState<Status | null>(null);
  const [userOpen, setOpen] = useState<boolean | null>(null);
  const mapsJsBlocker = useTripStore((s) => s.mapsJsBlocker);
  const lastBlocker = useTripStore((s) => s.lastBlocker);
  const mapEngine = useTripStore((s) => s.mapEngine);

  const load = (refresh = false) =>
    fetch(`/api/google/status${refresh ? "?refresh=1" : ""}`)
      .then((r) => r.json())
      .then((j: Status) => {
        setStatus(j);
        useTripStore.setState({ placesLive: j.places.ok, googleMock: j.mock, ...(refresh ? { lastBlocker: null } : {}) });
      })
      .catch(() => setStatus(null));
  useEffect(() => {
    void load();
  }, []);

  const places = lastBlocker?.api === "places" ? { ok: false, blocker: lastBlocker } : status?.places;
  const routes = lastBlocker?.api === "routes" ? { ok: false, blocker: lastBlocker } : status?.routes;
  const mapsOk = BROWSER_KEY && !mapsJsBlocker && mapEngine === "google";
  const rows: { label: string; ok: boolean | null; blocker?: GoogleBlocker; missing?: string }[] = [
    {
      label: `${API_LABEL["maps-js"]} · browser key`,
      ok: !BROWSER_KEY ? false : mapsJsBlocker ? false : mapEngine === "google" ? true : null,
      blocker: mapsJsBlocker ?? undefined,
      missing: BROWSER_KEY ? undefined : "NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY is not set",
    },
    { label: `${API_LABEL.places} · server key`, ok: status ? !!places?.ok : null, blocker: places?.blocker },
    { label: `${API_LABEL.routes} · server key`, ok: status ? !!routes?.ok : null, blocker: routes?.blocker },
  ];
  const allOk = mapsOk && places?.ok && routes?.ok;
  if (allOk && !status?.mock) return null; // fully live — Google's own logo/terms are on the map
  // Collapsed to a small status chip by default (missing keys are expected in the offline demo);
  // opens by itself only when a configured key is actually failing.
  const open = userOpen ?? rows.some((r) => r.blocker && r.blocker.code !== "missing_server_key" && r.blocker.code !== "missing_browser_key");
  const anyLive = mapsOk || places?.ok;
  const chip = status?.mock ? "Mock Google endpoints (test only)" : anyLive ? "Google Maps partly blocked" : "Offline preview · not Google Maps";

  if (!open)
    return (
      <button className="gcfg-chip" onClick={() => setOpen(true)} title="Google Maps Platform status">
        <span className="gcfg-dot" aria-hidden /> {chip}
      </button>
    );

  return (
    <section className="gcfg glass-overlay" role="status" aria-label="Google Maps configuration">
      <header>
        <h2>{status?.mock ? "Test mode: mock Google endpoints" : anyLive ? "Google Maps is only partly working" : "Live Google Maps requires API configuration"}</h2>
        <button className="icon-btn" aria-label="Minimise notice" onClick={() => setOpen(false)}>
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
            <path d="M6 12h12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </header>
      {status?.mock ? (
        <p>The server is pointed at a local mock of Google&apos;s APIs for automated tests. Places, photos and routes here are NOT real Google data.</p>
      ) : !mapsOk && !places?.ok ? (
        <p>
          You&apos;re seeing an <strong>offline preview</strong>: an OpenStreetMap basemap with a small set of curated demo places. It is not Google Maps: no live
          place search, Google photos or Google routes are used until the blockers below are fixed.
        </p>
      ) : (
        <p>Parts of the live integration are blocked. Each line says exactly what Google reported and how to fix it.</p>
      )}
      <ul className="gcfg-list">
        {rows.map((r) => (
          <li key={r.label} className={r.ok ? "is-ok" : r.ok === null ? "" : "is-bad"}>
            <span>{r.label}</span>
            <em>{r.ok === null ? "checking…" : r.ok ? "working" : r.missing ? "missing" : r.blocker?.code === "missing_server_key" ? "missing" : "blocked"}</em>
            {!r.ok && (r.blocker || r.missing) && (
              <p className="gcfg-why">
                {r.blocker ? r.blocker.message : r.missing} <strong>{r.blocker ? r.blocker.fix : "Add it to .env.local and rebuild/restart."}</strong>
                {r.blocker?.link && (
                  <>
                    {" "}
                    <a href={r.blocker.link} target="_blank" rel="noopener noreferrer">
                      Open in Google Cloud
                    </a>
                  </>
                )}
                {r.blocker?.detail && <code>{r.blocker.detail}</code>}
              </p>
            )}
          </li>
        ))}
      </ul>
      <p className="gcfg-foot">
        Keys go in <code>.env.local</code> (see <code>docs/google-maps-setup.md</code>).{" "}
        <button className="text-btn" onClick={() => void load(true)}>
          Check again
        </button>
      </p>
    </section>
  );
}
