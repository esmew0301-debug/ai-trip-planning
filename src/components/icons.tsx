import type { PlaceCategory } from "@/types/place";

type P = React.SVGProps<SVGSVGElement> & { size?: number | string };
const base = (size: number | string = "1em") => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
});

export const IconHome = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M3 11.2 12 4l9 7.2" />
    <path d="M5.5 9.5V20h13V9.5" fill="currentColor" stroke="none" />
    <path d="M10 20v-5h4v5" stroke="var(--icon-bg, #d9dbe0)" />
  </svg>
);
export const IconBeach = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M4 10a8 8 0 0 1 15.5-2.6L4 10Z" fill="currentColor" stroke="none" />
    <path d="M11.5 8.6 14 17" />
    <path d="M3 19c1.5-1.2 3-1.2 4.5 0s3 1.2 4.5 0 3-1.2 4.5 0 3 1.2 4.5 0" />
  </svg>
);
export const IconSunset = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M5 16a7 7 0 0 1 14 0Z" fill="currentColor" stroke="none" />
    <path d="M2 19.5h20M12 3v3M4.2 7.2l2 2M19.8 7.2l-2 2" />
  </svg>
);
export const IconScenic = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="m2 19 6.5-10 4 6 2.5-3.5L22 19Z" fill="currentColor" stroke="none" />
    <circle cx="17" cy="6" r="2" fill="currentColor" stroke="none" />
  </svg>
);
export const IconCoffee = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M4 8h12v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5Z" fill="currentColor" stroke="none" />
    <path d="M16 10h1.5a2.5 2.5 0 0 1 0 5H16" />
    <path d="M7 3.5c0 1.2 1 1.2 1 2.4M11 3.5c0 1.2 1 1.2 1 2.4" strokeWidth={1.6} />
  </svg>
);
export const IconFood = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10" />
    <path d="M17 21V3c-2.2 1.4-3.3 4-3.3 7.2V13H17" fill="currentColor" />
  </svg>
);
export const IconCart = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M3 4h2.5l2.2 10.5h10l2-7.5H6.4" />
    <path d="M7.4 7h12.3l-2 7.5h-10Z" fill="currentColor" stroke="none" />
    <circle cx="9" cy="19" r="1.6" fill="currentColor" />
    <circle cx="17" cy="19" r="1.6" fill="currentColor" />
  </svg>
);
export const IconPark = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M12 3c3 0 5 2.5 5 5.5 0 2.8-2.2 5-5 5s-5-2.2-5-5C7 5.5 9 3 12 3Z" fill="currentColor" stroke="none" />
    <path d="M12 13v8M8 21h8" />
  </svg>
);
export const IconMuseum = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="m3 9 9-5 9 5Z" fill="currentColor" />
    <path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20.5h18" />
  </svg>
);

export function CategoryIcon({ category, size }: { category: PlaceCategory; size?: number | string }) {
  switch (category) {
    case "home":
      return <IconHome size={size} />;
    case "beach":
      return <IconBeach size={size} />;
    case "sunset":
      return <IconSunset size={size} />;
    case "scenic":
      return <IconScenic size={size} />;
    case "coffee":
      return <IconCoffee size={size} />;
    case "italian":
    case "restaurant":
      return <IconFood size={size} />;
    case "shopping":
      return <IconCart size={size} />;
    case "museum":
      return <IconMuseum size={size} />;
    case "airport":
      return <IconPlane size={size} />;
    case "parking":
      return <IconParking size={size} />;
    case "waypoint":
      return <IconScenic size={size} />;
    default:
      return <IconPark size={size} />;
  }
}

export const IconPlane = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M21 15.5v-2l-8-5V4a1.5 1.5 0 0 0-3 0v4.5l-8 5v2l8-2.5V18l-2 1.5V21l3.5-1 3.5 1v-1.5L13 18v-5z" fill="currentColor" stroke="none" />
  </svg>
);

export const IconLock = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <rect x="5" y="11" width="14" height="10" rx="2" fill="currentColor" stroke="none" />
    <path d="M8 11V7.5a4 4 0 0 1 8 0V11" />
  </svg>
);
export const IconBluetooth = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="m7 7 10 10-5 4V3l5 4L7 17" />
  </svg>
);
export const IconSignal = ({ size, ...p }: P) => (
  <svg {...base(size)} viewBox="0 0 28 24" {...p} strokeWidth={2.4}>
    <path d="M4 20v-2M9 20v-5M14 20v-8M19 20v-11M24 20V5" />
  </svg>
);
export const IconBattery = ({ size, level = 0.6, ...p }: P & { level?: number }) => (
  <svg {...base(size)} viewBox="0 0 30 16" {...p} strokeWidth={1.6}>
    <rect x="1" y="2" width="24" height="12" rx="3.5" />
    <path d="M27.5 6v4" strokeWidth={2} />
    <rect x="3.5" y="4.5" width={19 * level} height="7" rx="1.6" fill="#eb8037" stroke="none" />
  </svg>
);
export const IconChevronUp = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="m6 15 6-6 6 6" />
  </svg>
);
export const IconChevronDown = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="m6 9 6 6 6-6" />
  </svg>
);
export const IconChevronLeft = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="m15 6-6 6 6 6" />
  </svg>
);
export const IconChevronRight = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="m9 6 6 6-6 6" />
  </svg>
);
export const IconDoubleChevron = ({ size, up, ...p }: P & { up?: boolean }) => (
  <svg {...base(size)} viewBox="0 0 32 16" {...p} strokeWidth={1.4} style={{ transform: up ? "rotate(180deg)" : undefined }}>
    <path d="m4 3 12 6 12-6M4 8l12 6 12-6" />
  </svg>
);
export const IconVolume = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4Z" fill="currentColor" />
    <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />
  </svg>
);
export const IconFan = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p} stroke="none" fill="currentColor">
    <path d="M12 10.2c-.6-3.4.2-6.6 2.6-7.1 2.8-.6 4.1 2.6 2.1 4.8-1.2 1.3-2.8 2-4.7 2.3ZM13.8 12c3.4-.6 6.6.2 7.1 2.6.6 2.8-2.6 4.1-4.8 2.1-1.3-1.2-2-2.8-2.3-4.7ZM12 13.8c.6 3.4-.2 6.6-2.6 7.1-2.8.6-4.1-2.6-2.1-4.8 1.2-1.3 2.8-2 4.7-2.3ZM10.2 12c-3.4.6-6.6-.2-7.1-2.6C2.5 6.6 5.7 5.3 7.9 7.3c1.3 1.2 2 2.8 2.3 4.7Z" />
    <circle cx="12" cy="12" r="1.3" fill="#000" />
  </svg>
);
export const IconPhone = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p} stroke="none" fill="currentColor">
    <path d="M6.6 3.5c.6-.3 1.3-.1 1.6.5l1.6 3.2c.3.6.1 1.2-.3 1.6l-1.4 1.2c.9 2 2.6 3.7 4.6 4.6l1.2-1.4c.4-.5 1.1-.6 1.6-.3l3.2 1.6c.6.3.8 1 .5 1.6l-.9 1.8c-.5 1-1.6 1.5-2.7 1.3C9.6 18.2 5.8 14.4 4.8 8.4c-.2-1.1.3-2.2 1.3-2.7Z" />
  </svg>
);
export const IconMusic = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p} strokeWidth={2.4}>
    <path d="M6 9.2c4-1.4 8.4-1.1 12 .9M7 12.8c3.4-1 6.8-.8 9.8.8M8 16.2c2.6-.7 5.2-.5 7.4.6" />
  </svg>
);
export const IconPlay = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p} stroke="none" fill="currentColor">
    <path d="M8 5.5v13a.8.8 0 0 0 1.2.7l10.4-6.5a.8.8 0 0 0 0-1.4L9.2 4.8A.8.8 0 0 0 8 5.5Z" />
  </svg>
);
export const IconPause = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p} stroke="none" fill="currentColor">
    <rect x="6.5" y="5" width="4" height="14" rx="1" />
    <rect x="13.5" y="5" width="4" height="14" rx="1" />
  </svg>
);
export const IconPrev = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p} strokeWidth={2.2}>
    <path d="M6 5v14" />
    <path d="M18 5.5v13L9 12Z" fill="currentColor" stroke="none" />
  </svg>
);
export const IconNext = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p} strokeWidth={2.2}>
    <path d="M18 5v14" />
    <path d="M6 5.5v13l9-6.5Z" fill="currentColor" stroke="none" />
  </svg>
);
export const IconGrid = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p} stroke="none" fill="currentColor">
    {[6, 12, 18].flatMap((x) => [6, 12, 18].map((y) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.7" />))}
  </svg>
);
export const IconNavArrow = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p} strokeWidth={1.6}>
    <path d="M21 3 3 10.5l7.6 2.9L13.5 21Z" />
  </svg>
);
export const IconCar = ({ size, ...p }: P) => (
  <svg {...base(size)} viewBox="0 0 36 24" {...p} stroke="none" fill="currentColor">
    <path d="M6 12.5 9.6 6.4C10.3 5.2 11.6 4.5 13 4.5h9.8c1.3 0 2.5.6 3.3 1.6l4.3 5.4 2.6.8c1.2.4 2 1.5 2 2.8V18c0 .8-.7 1.5-1.5 1.5H32a3.5 3.5 0 0 1-7 0H11.5a3.5 3.5 0 0 1-7 0H3c-.8 0-1.5-.7-1.5-1.5v-3.1c0-1.3.9-2.2 2-2.4Z" />
    <path d="m10.5 11.5 2.3-4h5.7v4ZM20.5 11.5v-4h2.2c.7 0 1.3.3 1.7.8l2.6 3.2Z" fill="#0b0d10" />
  </svg>
);
export const IconSearch = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m16 16 4.5 4.5" />
  </svg>
);
export const IconMenu = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p} strokeWidth={2.4}>
    <path d="M4 6h16M4 12h16M4 18h16" />
  </svg>
);
export const IconClose = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);
export const IconPlus = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);
export const IconTrash = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13" />
  </svg>
);
export const IconSwap = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M4 8h13l-3-3M20 16H7l3 3" />
  </svg>
);
export const IconArrowUp = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M12 19V5M6 11l6-6 6 6" />
  </svg>
);
export const IconArrowDown = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M12 5v14M6 13l6 6 6-6" />
  </svg>
);
export const IconGrip = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p} stroke="none" fill="currentColor">
    {[9, 15].flatMap((x) => [6, 12, 18].map((y) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.5" />))}
  </svg>
);
export const IconParking = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <circle cx="12" cy="12" r="9" fill="currentColor" stroke="none" />
    <path d="M10 16.5V7.5h3a2.6 2.6 0 0 1 0 5.2h-3" stroke="var(--icon-cut, #1b1e24)" strokeWidth={2.2} />
  </svg>
);
export const IconCall = IconPhone;
export const IconMessage = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p} stroke="none" fill="currentColor">
    <path d="M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H10l-5 4v-4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z" />
  </svg>
);
export const IconUndo = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </svg>
);
export const IconWarning = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M12 8v5M12 16.5v.5" strokeWidth={2.6} />
  </svg>
);
export const IconTurn = ({ size, modifier, type, ...p }: P & { modifier?: string; type?: string }) => {
  // Big arrow for the turn card, shaped by maneuver modifier.
  const m = modifier ?? "straight";
  let d = "M12 21V4M6 10l6-6 6 6";
  if (type === "arrive") d = "M12 21V9M12 9a3 3 0 1 0 0-.01";
  else if (m.includes("uturn")) d = "M8 21V10a4 4 0 0 1 8 0v4M12 11l4 4 4-4";
  else if (m.includes("slight right") || type === "off ramp" || (type === "fork" && m.includes("right"))) d = "M8 21V12c0-3 2-5 5-6.5l4-1.5M12 3h5.5v5.5";
  else if (m.includes("slight left") || (type === "fork" && m.includes("left"))) d = "M16 21V12c0-3-2-5-5-6.5L7 4M12 3H6.5v5.5";
  else if (m.includes("right")) d = "M7 21V11a4 4 0 0 1 4-4h9M15 2l5 5-5 5";
  else if (m.includes("left")) d = "M17 21V11a4 4 0 0 0-4-4H4M9 2 4 7l5 5";
  return (
    <svg {...base(size)} {...p} strokeWidth={2.4}>
      <path d={d} />
    </svg>
  );
};

// ———————————————————————————— reason tags (why a stop was picked): same 24px outline style

export const IconPaw = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p} stroke="none" fill="currentColor">
    <ellipse cx="7" cy="9" rx="2" ry="2.6" />
    <ellipse cx="17" cy="9" rx="2" ry="2.6" />
    <ellipse cx="10.2" cy="5" rx="1.9" ry="2.5" />
    <ellipse cx="13.8" cy="5" rx="1.9" ry="2.5" />
    <path d="M12 11.5c-2.6 0-5.5 3.6-5.5 6 0 1.6 1.2 2.5 2.6 2.5 1.2 0 1.9-.6 2.9-.6s1.7.6 2.9.6c1.4 0 2.6-.9 2.6-2.5 0-2.4-2.9-6-5.5-6Z" />
  </svg>
);
export const IconAccessible = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <circle cx="11" cy="4" r="1.6" fill="currentColor" stroke="none" />
    <path d="M11 7v6h5l2.5 6" />
    <path d="M7.5 10.5a5.5 5.5 0 1 0 7.8 6.8" />
  </svg>
);
export const IconWalk = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <circle cx="13" cy="4" r="1.6" fill="currentColor" stroke="none" />
    <path d="m9 21 2.5-6 2.5 2v4M11.5 15 12.5 8l-4 2v3M12.5 8l2 3.5H18" />
  </svg>
);
export const IconPeople = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <circle cx="9" cy="7.5" r="3" />
    <path d="M3.5 20v-1.5A4.5 4.5 0 0 1 8 14h2a4.5 4.5 0 0 1 4.5 4.5V20" />
    <circle cx="17" cy="9" r="2.2" />
    <path d="M16.5 14h.8a3.7 3.7 0 0 1 3.7 3.7V20" />
  </svg>
);
export const IconWallet = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H17v3" />
    <rect x="4" y="8" width="16" height="11" rx="2.5" />
    <path d="M16 13.5h.5" strokeWidth={3} />
  </svg>
);
export const IconMountain = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="m3 19 6.5-11 4 6.5 2-3L21 19Z" />
  </svg>
);
export const IconLeaf = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M5 19c0-8.5 5-13.5 15-14-.5 10-5.5 15-14 15" />
    <path d="M5 19c3-4 6-6.5 9.5-8.5" />
  </svg>
);
export const IconSeat = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M7 4v8h10M7 12v8M17 12v8M7 16h10" />
  </svg>
);
export const IconClock = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </svg>
);
export const IconStar = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="m12 3.8 2.5 5.1 5.6.8-4 4 .9 5.5-5-2.6-5 2.6.9-5.5-4-4 5.6-.8Z" />
  </svg>
);
export const IconCheck = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </svg>
);
