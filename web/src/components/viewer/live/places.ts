// The reading place per document (ops spec 2026-12-21 "Live-Editor"): the position of the line at the top and how far it is
// scrolled past — a position, not pixels: drawn diagrams and images still change their height after the surface comes back. Kept
// for the page's life, bounded (the oldest go first). The iOS page also reports every place to the app (`onPlace`), whose web view
// is made anew for each file, and hands the app's place back in before the surface mounts.
export type Place = { pos: number; past: number };

const places = new Map<string, Place>();
const PLACES_MAX = 200;
let listener: ((key: string, place: Place) => void) | null = null;

export function keepPlace(key: string, place: Place, report = true): void {
  places.delete(key);
  places.set(key, place);
  if (places.size > PLACES_MAX) places.delete(places.keys().next().value as string);
  if (report) listener?.(key, place);
}
export const placeOf = (key: string): Place | null => places.get(key) ?? null;
/** One listener for every kept place (the iOS page). */
export const onPlace = (fn: ((key: string, place: Place) => void) | null) => { listener = fn; };
