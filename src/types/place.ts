export type Coordinate = { lng: number; lat: number };

export type PlaceCategory =
  | "home"
  | "beach"
  | "scenic"
  | "sunset"
  | "italian"
  | "restaurant"
  | "coffee"
  | "shopping"
  | "park"
  | "museum"
  | "airport"
  | "parking"
  | "waypoint";

/** Where a fact came from. "demo" values are illustrative and are labelled as such in the UI. */
export type DataStatus = "verified" | "demo" | "unknown" | "google";

/** A place photo. Google photos are served through /api/places/photo (fresh photo name, server key). */
export type PlacePhoto = {
  src: string;
  alt: string;
  width?: number;
  height?: number;
  /** Photo authors (Google, or the Commons author) — shown wherever the photo appears. */
  attributions: { displayName: string; uri?: string }[];
  /** Free license for Wikimedia Commons photos (shown with the credit). */
  license?: { name: string; uri?: string };
  source: "google" | "supplied" | "commons";
};

export type OpeningHours = {
  /** Minutes after midnight. `open24h` short-circuits. Demo-only, never live. */
  open?: number;
  close?: number;
  open24h?: boolean;
  label: string;
};

export type Place = {
  id: string;
  name: string;
  /** Short label for compact surfaces (map, rail tooltip). */
  shortName?: string;
  coordinate: Coordinate;
  address?: string;
  /** Primary category drives the timeline icon. */
  category: PlaceCategory;
  /** Additional matching tags used by the demo planner. */
  tags: string[];
  description?: string;
  /** Short highlight line under the rating, e.g. "TOP 10 in San Diego". */
  highlight?: string;
  quote?: string;
  rating?: number;
  ratingSource?: string;
  hours?: OpeningHours;
  priceNote?: string;
  /** Practical attribute chips, e.g. "Pet Friendly". */
  features?: string[];
  parkingInfo?: string;
  /** Suitability facts exactly as Google Places reports them (undefined = Google doesn't say). */
  googleFacilities?: {
    allowsDogs?: boolean;
    goodForChildren?: boolean;
    menuForChildren?: boolean;
    restroom?: boolean;
    wheelchairEntrance?: boolean;
    wheelchairRestroom?: boolean;
    wheelchairSeating?: boolean;
    wheelchairParking?: boolean;
  };
  /** Suggested visit length in minutes (planner input). */
  visitMinutes: number;
  /** Whether a "food ordering / reservation" style action is meaningful. */
  orderable?: boolean;
  dataStatus: DataStatus;
  /** Coordinates are geocoded by hand from public addresses — accurate to the block, not the entrance. */
  coordinateNote?: string;
  /** Photos. Google places: from Place Photos. Offline preview: only photos the designer supplied. */
  photos?: PlacePhoto[];
  /** Catalogue place in live mode: its offline (Commons) photos, replaced in `photos` by matched Google photos. */
  offlinePhotos?: PlacePhoto[];
  /** "google" = Places API (New) result keyed by a real Place ID; "demo" = offline preview catalogue. */
  source?: "google" | "demo";
  /** Google's own category label, e.g. "Italian Restaurant". */
  typeLabel?: string;
  googleMapsUri?: string;
  websiteUri?: string;
  userRatingCount?: number;
  businessStatus?: string;
  /** Google's weekly opening hours lines, as returned. */
  weekdayHours?: string[];
  priceLevel?: string;
  /** Place Details (rating, hours, summary) have been fetched for this place. */
  detailsLoaded?: boolean;
};
