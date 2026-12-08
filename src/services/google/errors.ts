/**
 * Google Maps Platform errors, classified into a concrete blocker with the fix.
 * Shared by the server (classification) and the browser (display). No secrets in here.
 */

export type GoogleApi = "places" | "routes" | "maps-js";

export type BlockerCode =
  | "missing_server_key"
  | "missing_browser_key"
  | "invalid_key"
  | "api_not_enabled"
  | "billing_disabled"
  | "key_api_restricted"
  | "key_referrer_restricted"
  | "key_ip_restricted"
  | "quota_exceeded"
  | "permission_denied"
  | "not_found"
  | "bad_request"
  | "network"
  | "unknown";

export type GoogleBlocker = {
  api: GoogleApi;
  code: BlockerCode;
  /** One line: what is wrong. */
  message: string;
  /** One line: how to fix it. */
  fix: string;
  /** Raw Google status / reason, for the developer (never contains the key). */
  detail?: string;
  /** Console link Google returned (e.g. the API activation page), if any. */
  link?: string;
  httpStatus?: number;
};

export const API_LABEL: Record<GoogleApi, string> = {
  places: "Places API (New)",
  routes: "Routes API",
  "maps-js": "Maps JavaScript API",
};

export class GoogleApiError extends Error {
  constructor(public readonly blocker: GoogleBlocker) {
    super(`${blocker.message} ${blocker.fix}`);
  }
}

export function missingServerKey(api: GoogleApi): GoogleBlocker {
  return {
    api,
    code: "missing_server_key",
    message: `${API_LABEL[api]} is not configured: GOOGLE_MAPS_SERVER_KEY is not set on the server.`,
    fix: "Add GOOGLE_MAPS_SERVER_KEY to .env.local (see docs/google-maps-setup.md) and restart the server.",
  };
}

type GoogleErrorBody = {
  error?: {
    code?: number;
    message?: string;
    status?: string;
    details?: { "@type"?: string; reason?: string; metadata?: Record<string, string>; links?: { url?: string }[] }[];
  };
};

/** Turn a Google REST error response into a blocker. Works for Places (New) and Routes. */
export function classifyGoogleError(api: GoogleApi, httpStatus: number, body: unknown): GoogleBlocker {
  const err = (body as GoogleErrorBody | undefined)?.error;
  const info = err?.details?.find((d) => d.reason) ?? undefined;
  const reason = info?.reason ?? "";
  const status = err?.status ?? "";
  const msg = err?.message ?? "";
  const link = info?.metadata?.activationUrl ?? err?.details?.flatMap((d) => d.links ?? []).find((l) => l.url)?.url;
  const project = info?.metadata?.consumer?.replace(/^projects\//, "project ");
  const label = API_LABEL[api];
  const detail = [status, reason, msg].filter(Boolean).join(" · ").slice(0, 400);
  const base = { api, detail, link, httpStatus };

  if (reason === "API_KEY_INVALID" || /API key not valid/i.test(msg))
    return { ...base, code: "invalid_key", message: "Google rejected the server key as invalid.", fix: "Copy the key again from Google Cloud → APIs & Services → Credentials into GOOGLE_MAPS_SERVER_KEY, then restart." };
  if (reason === "SERVICE_DISABLED" || /has not been used in project|is disabled/i.test(msg))
    return { ...base, code: "api_not_enabled", message: `${label} is not enabled for ${project ?? "the key's Google Cloud project"}.`, fix: `Enable ${label} in APIs & Services → Library${link ? " (link below)" : ""}, wait a few minutes, then retry.` };
  if (reason === "BILLING_DISABLED" || /billing/i.test(msg))
    return { ...base, code: "billing_disabled", message: `Billing is not enabled for ${project ?? "the key's Google Cloud project"}.`, fix: "Attach an active billing account to the project in Google Cloud → Billing. Google requires it even within the free monthly caps." };
  if (reason === "API_KEY_SERVICE_BLOCKED" || /are blocked/i.test(msg))
    return { ...base, code: "key_api_restricted", message: `The server key's API restrictions don't allow ${label}.`, fix: `In Credentials → the server key → API restrictions, add ${label}.` };
  if (reason === "API_KEY_HTTP_REFERRER_BLOCKED" || /referer/i.test(msg))
    return { ...base, code: "key_referrer_restricted", message: "The server key has a website (HTTP referrer) restriction, so server requests are refused.", fix: "Use a separate server key with no application restriction (local development) or an IP-address restriction." };
  if (reason === "API_KEY_IP_ADDRESS_BLOCKED" || /IP address/i.test(msg))
    return { ...base, code: "key_ip_restricted", message: "This server's IP address is not allowed by the server key.", fix: "Add this server's public IP to the key's IP-address restriction, or remove the restriction for local development." };
  if (httpStatus === 429 || status === "RESOURCE_EXHAUSTED" || reason === "RATE_LIMIT_EXCEEDED")
    return { ...base, code: "quota_exceeded", message: `${label} quota or rate limit reached.`, fix: "Raise the quota in APIs & Services → Quotas, or wait and retry." };
  if (httpStatus === 403 || status === "PERMISSION_DENIED")
    return { ...base, code: "permission_denied", message: `Google refused the ${label} request (permission denied).`, fix: "Check that the API is enabled, billing is active and the key's restrictions allow it." };
  if (httpStatus === 404 || status === "NOT_FOUND")
    return { ...base, code: "not_found", message: "Google has no record for this place (the Place ID may be obsolete).", fix: "Search for the place again to get a current Place ID." };
  if (httpStatus === 400 || status === "INVALID_ARGUMENT")
    return { ...base, code: "bad_request", message: `${label} rejected the request as invalid.`, fix: "This is an app bug; the detail line has Google's explanation." };
  return { ...base, code: "unknown", message: `${label} returned an unexpected error (${httpStatus}).`, fix: "Retry; if it persists, see the detail line." };
}

export function networkBlocker(api: GoogleApi, e: unknown): GoogleBlocker {
  return {
    api,
    code: "network",
    message: `The server couldn't reach ${API_LABEL[api]}.`,
    fix: "Check this machine's internet connection or proxy, then retry.",
    detail: String((e as Error)?.message ?? e).slice(0, 200),
  };
}

/** Maps JavaScript API errors are reported to the console by name, e.g. "RefererNotAllowedMapError". */
export function mapsJsBlocker(errorName: string | null): GoogleBlocker {
  const api: GoogleApi = "maps-js";
  const base = { api, detail: errorName ?? "gm_authFailure" };
  switch (errorName) {
    case "InvalidKeyMapError":
    case "InvalidKey":
      return { ...base, code: "invalid_key", message: "Google rejected the browser key as invalid.", fix: "Copy the browser key again into NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY and rebuild/restart." };
    case "ApiNotActivatedMapError":
      return { ...base, code: "api_not_enabled", message: "Maps JavaScript API is not enabled for the browser key's project.", fix: "Enable Maps JavaScript API in APIs & Services → Library." };
    case "BillingNotEnabledMapError":
      return { ...base, code: "billing_disabled", message: "Billing is not enabled for the browser key's project.", fix: "Attach an active billing account in Google Cloud → Billing." };
    case "RefererNotAllowedMapError":
      return {
        ...base,
        code: "key_referrer_restricted",
        message: `This page's address (${typeof location !== "undefined" ? location.origin : "this site"}) is not in the browser key's website restrictions.`,
        fix: `Add ${typeof location !== "undefined" ? location.origin : "the site"}/* under Credentials → the browser key → Website restrictions.`,
      };
    case "ApiTargetBlockedMapError":
      return { ...base, code: "key_api_restricted", message: "The browser key's API restrictions don't allow Maps JavaScript API.", fix: "Add Maps JavaScript API to the browser key's API restrictions." };
    case "MissingKeyMapError":
      return { ...base, code: "missing_browser_key", message: "No browser key was sent to Google.", fix: "Set NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY and rebuild/restart." };
    case "script":
      return { ...base, code: "network", message: "The Maps JavaScript API script couldn't be loaded.", fix: "Check the network connection (and any ad/script blocker), then reload." };
    default:
      return { ...base, code: "unknown", message: "Google Maps refused to load in this browser (authentication failure).", fix: "Open the browser console for the exact Maps JavaScript API error name; check the key, its restrictions and billing." };
  }
}
