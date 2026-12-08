"use client";
import { useEffect, useRef, useState } from "react";
import { useTripStore } from "@/store/trip-store";
import {
  IconCar,
  IconChevronDown,
  IconChevronUp,
  IconFan,
  IconGrid,
  IconMusic,
  IconNavArrow,
  IconNext,
  IconPause,
  IconPhone,
  IconPlay,
  IconPrev,
  IconVolume,
} from "../icons";

/** Demo playlist — metadata only, nothing streams. */
const TRACKS = [
  { title: "Snooze", artist: "SZA", art: "art-ocean" },
  { title: "Coastline", artist: "Demo Track", art: "art-dusk" },
  { title: "Night Drive", artist: "Demo Track", art: "art-city" },
];

function Temp({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  return (
    <div className="dock-temp" role="group" aria-label={label}>
      <button className="dock-chev" aria-label={`${label} up`} onClick={() => onChange(Math.min(28, value + 1))}>
        <IconChevronUp />
      </button>
      <span className="dock-temp__value" aria-live="polite">
        {value}
        <sup>°</sup>
      </span>
      <button className="dock-chev" aria-label={`${label} down`} onClick={() => onChange(Math.max(16, value - 1))}>
        <IconChevronDown />
      </button>
    </div>
  );
}

export function Dock({ covered, onRecenter }: { covered: boolean; onRecenter: () => void }) {
  const [left, setLeft] = useState(20);
  const [right, setRight] = useState(20);
  const [vol, setVol] = useState(6);
  const [volShown, setVolShown] = useState(false);
  const [fanAuto, setFanAuto] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [track, setTrack] = useState(0);
  const [app, setApp] = useState<string | null>(null);
  const volTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const showToast = useTripStore((s) => s.showToast);

  useEffect(() => () => clearTimeout(volTimer.current), []);
  const changeVol = (d: number) => {
    setVol((v) => Math.max(0, Math.min(10, v + d)));
    setVolShown(true);
    clearTimeout(volTimer.current);
    volTimer.current = setTimeout(() => setVolShown(false), 1400);
  };
  const t = TRACKS[track];

  return (
    <footer className={`dock ${covered ? "dock--covered" : ""}`} aria-label="Vehicle dock">
      <div className="dock__left">
        <button className="dock-icon dock-car" aria-label="Vehicle (demo)" onClick={() => showToast("Vehicle settings aren't part of this demo.")}>
          <IconCar />
        </button>
        <div className="dock-vol" role="group" aria-label="Volume">
          <button className="dock-chev" aria-label="Volume up" onClick={() => changeVol(1)}>
            <IconChevronUp />
          </button>
          <IconVolume className="dock-vol__icon" />
          <button className="dock-chev" aria-label="Volume down" onClick={() => changeVol(-1)}>
            <IconChevronDown />
          </button>
          {volShown && (
            <div className="dock-vol__meter" aria-live="polite">
              <span style={{ width: `${vol * 10}%` }} />
              <em>{vol}</em>
            </div>
          )}
        </div>
        <Temp value={left} onChange={setLeft} label="Driver temperature" />
        <button className="dock-fan" aria-pressed={fanAuto} onClick={() => setFanAuto((v) => !v)}>
          <IconFan />
          <span>{fanAuto ? "Auto" : "Manual"}</span>
        </button>
      </div>
      <Temp value={right} onChange={setRight} label="Passenger temperature" />

      <div className="dock__apps">
        <button className="dock-app dock-app--phone" aria-label="Phone (demo)" onClick={() => setApp(app === "Phone" ? null : "Phone")}>
          <IconPhone />
        </button>
        <button className="dock-app dock-app--music" aria-label="Music (demo)" onClick={() => setApp(app === "Music" ? null : "Music")}>
          <IconMusic />
        </button>
        <button className="dock-app dock-app--video" aria-label="Video (demo)" onClick={() => setApp(app === "Video" ? null : "Video")}>
          <IconPlay />
        </button>
        <button className="dock-app dock-app--grid" aria-label="All apps (demo)" onClick={() => setApp(app === "Apps" ? null : "Apps")}>
          <IconGrid />
        </button>
        {app && (
          <div className="dock-popover glass-overlay" role="dialog" aria-label={`${app} (demo)`}>
            <strong>{app}</strong>
            <p>Not connected in this demo. The trip planner is the interactive part of this screen.</p>
            <button className="text-btn" onClick={() => setApp(null)}>
              Close
            </button>
          </div>
        )}
      </div>

      <div className="dock__media" aria-label="Now playing (demo — no audio)">
        <div className={`dock-art ${t.art}`} aria-hidden />
        <div className="dock-track">
          <span className="dock-track__title">{t.title}</span>
          <span className="dock-track__artist">{t.artist}</span>
        </div>
        <button className="dock-media-btn" aria-label="Previous track" onClick={() => setTrack((track + TRACKS.length - 1) % TRACKS.length)}>
          <IconPrev />
        </button>
        <button className="dock-media-btn dock-media-btn--play" aria-label={playing ? "Pause (demo)" : "Play (demo)"} aria-pressed={playing} onClick={() => setPlaying((p) => !p)}>
          {playing ? <IconPause /> : <IconPlay />}
        </button>
        <button className="dock-media-btn" aria-label="Next track" onClick={() => setTrack((track + 1) % TRACKS.length)}>
          <IconNext />
        </button>
      </div>
      <button className="dock-icon dock-nav" aria-label="Recenter map on trip" onClick={onRecenter}>
        <IconNavArrow />
      </button>
    </footer>
  );
}
