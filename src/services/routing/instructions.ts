/** Builds short, display-ready maneuver text from OSRM maneuver fields. */
export function buildInstruction(type: string, modifier: string | undefined, name: string | undefined, exits?: string): string {
  const onto = name ? ` onto ${name}` : "";
  const mod = modifier ? modifier.replace("slight ", "slight ").replace("sharp ", "sharp ") : "";
  switch (type) {
    case "depart":
      return name ? `Head out on ${name}` : "Start the route";
    case "arrive":
      return "Arrive at your stop";
    case "turn":
    case "end of road":
      return mod === "uturn" ? "Make a U-turn" : `Turn ${mod || "ahead"}${onto}`;
    case "new name":
    case "continue":
      return `Continue${mod && mod !== "straight" ? ` ${mod}` : ""}${onto}`;
    case "merge":
      return `Merge${onto}`;
    case "on ramp":
      return `Take the ramp${onto}`;
    case "off ramp":
      return exits ? `Take exit ${exits}${onto}` : `Take the exit${onto}`;
    case "fork":
      return `Keep ${mod.includes("left") ? "left" : "right"}${onto}`;
    case "roundabout":
    case "rotary":
    case "roundabout turn":
      return `At the roundabout, continue${onto}`;
    default:
      return `Continue${onto}`;
  }
}

/** Big headline for the turn card: "Exit 87" in the design, otherwise the road name. */
export function maneuverHeadline(type: string, name: string | undefined, exits?: string): string {
  if (type === "off ramp" && exits) return `Exit ${exits}`;
  if (type === "arrive") return "Destination";
  return name || "Continue";
}
