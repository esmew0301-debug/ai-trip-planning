"use client";
import dynamic from "next/dynamic";
import { useEffect } from "react";
import { isPanelExpanded, isTripEmpty } from "@/features/layout";
import { GoogleConfigNotice } from "../map/GoogleConfigNotice";
import { useTripStore } from "@/store/trip-store";
import { AiOrb } from "../assistant/AiOrb";
import { AssistantPrompt } from "../assistant/AssistantPrompt";
import { ConfirmationToast, ProposalToast } from "../assistant/DecisionToasts";
import { PlacePicker } from "../itinerary/PlacePicker";
import { TripPanel } from "../itinerary/TripPanel";
import { TripRail } from "../itinerary/TripRail";
import { NavHud } from "../navigation/NavHud";
import { NavRail } from "../navigation/NavRail";
import { ParkingPanel } from "../planning/ParkingPanel";
import { PlaceDetailCard } from "../planning/PlaceDetailCard";
import { Dock } from "./Dock";
import { DemoMenu, RouteStatus, Toast } from "./Feedback";
import { StatusBar } from "./StatusBar";
import { MapZoom } from "../map/MapZoom";

const MapView = dynamic(() => import("../map/MapView").then((m) => m.MapView), { ssr: false, loading: () => <div className="map-canvas map-canvas--loading" /> });
const NavigationLayer = dynamic(() => import("../navigation/NavigationLayer").then((m) => m.NavigationLayer), { ssr: false });

/**
 * The simulated in-car display. Drawn on the original 1632×940 canvas and scaled to the window
 * (see automotive-tokens.css), so proportions match the design at 1920×1080, 1600×900, 1440×900 and 1366×768.
 */
export function VehicleScreen() {
  const hydrated = useTripStore((s) => s.hydrated);
  const mode = useTripStore((s) => s.mode);
  const panel = useTripStore(isPanelExpanded);
  const empty = useTripStore(isTripEmpty);
  const picker = useTripStore((s) => s.picker);
  const navigating = mode === "SIMULATED_NAVIGATION";
  const requestFit = useTripStore((s) => s.requestFit);

  useEffect(() => {
    // Test hook (dev/test builds only) so the E2E script can assert on the single source of truth.
    // Exposed in development, or in a production build made with NEXT_PUBLIC_E2E=1 for the acceptance run.
    if (process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_E2E === "1") (window as unknown as { __tripStore: typeof useTripStore }).__tripStore = useTripStore;
    void Promise.resolve(useTripStore.persist.rehydrate()).then(() => {
      if (!useTripStore.getState().hydrated) useTripStore.setState({ hydrated: true });
    });
  }, []);

  // Global keyboard: Cmd/Ctrl+Z → undo (outside text fields).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input,textarea")) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        useTripStore.getState().undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <main className="stage">
      <div className={`screen ${panel ? "has-panel" : ""} ${empty && !navigating ? "is-empty" : ""} ${navigating ? "is-navigating" : ""}`} data-mode={mode}>
        <StatusBar />
        <DemoMenu />
        <div className="map-region">
          <MapView />
          <NavigationLayer />
        </div>
        <Dock covered={panel} onRecenter={requestFit} />
        {hydrated && (
          <>
            {navigating ? <NavRail /> : empty ? null : panel ? <TripPanel /> : <TripRail />}
            {picker && <PlacePicker />}
            <PlaceDetailCard />
            <ParkingPanel />
            <AiOrb />
            {!navigating && <MapZoom />}
            {!navigating && <GoogleConfigNotice />}
            <RouteStatus />
            <AssistantPrompt />
            <ProposalToast />
            <ConfirmationToast />
            <NavHud />
            <Toast />
          </>
        )}
      </div>
    </main>
  );
}
