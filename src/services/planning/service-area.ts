/**
 * The demo plans trips in San Diego County only (offline catalogue, and live Google searches are
 * restricted to the county). A request for another city gets a plain answer instead of a San Diego
 * itinerary dressed up as that city, or a vague "couldn't find anything".
 */
const ELSEWHERE: [RegExp, string][] = [
  ["chicago", "Chicago"],
  ["los angeles|\\bl\\.?a\\.?(?= trip| weekend)", "Los Angeles"],
  ["new york|nyc|manhattan|brooklyn", "New York"],
  ["san francisco", "San Francisco"],
  ["las vegas|vegas", "Las Vegas"],
  ["seattle", "Seattle"],
  ["boston", "Boston"],
  ["miami", "Miami"],
  ["austin", "Austin"],
  ["denver", "Denver"],
  ["portland", "Portland"],
  ["phoenix", "Phoenix"],
  ["houston", "Houston"],
  ["dallas", "Dallas"],
  ["washington,? d\\.?c\\.?|washington dc", "Washington, DC"],
  ["philadelphia", "Philadelphia"],
  ["atlanta", "Atlanta"],
  ["nashville", "Nashville"],
  ["new orleans", "New Orleans"],
  ["orlando", "Orlando"],
  ["honolulu|hawaii|maui", "Hawaii"],
  ["palm springs", "Palm Springs"],
  ["santa barbara", "Santa Barbara"],
  ["santa monica|malibu|hollywood|pasadena", "Los Angeles"],
  ["anaheim|disneyland", "Anaheim"],
  ["tijuana", "Tijuana"],
  ["london", "London"],
  ["paris", "Paris"],
  ["tokyo", "Tokyo"],
].map(([p, name]) => [new RegExp(`\\b(?:${p})\\b(?![- ]style)`, "i"), name]);

/** The other city a request is about, or undefined for San Diego (or no city named). */
export function destinationOutsideArea(text: string): string | undefined {
  if (/\bsan diego\b/i.test(text) && !/\bfrom san diego\b/i.test(text)) return undefined;
  return ELSEWHERE.find(([re]) => re.test(text))?.[1];
}

export const outsideAreaMessage = (city: string) =>
  `This demo plans trips in San Diego only, so it can't plan ${city}. Try a San Diego request, such as “Balboa Park, a museum and lunch”.`;
