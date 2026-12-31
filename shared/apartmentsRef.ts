/**
 * A short reference for a community on the renter's page (queue item 27, from the outside review of Dec 30 2026:
 * nine cards in a row all titled "Apartments in Addison"). While names are hidden a renter needs a way to tell two
 * cards apart and to say which one they mean: "Addison · North · #A1274".
 *
 * The number is worked out from the community's handle, the random token the page already uses for it. It is NOT
 * the community's name, its address, its row number, or its id in any public source, and none of those can be
 * worked out from it. It never changes, so a renter can text it a week later and an agent can type it into the
 * office search to find the place.
 */

/** 24 letters: no I or O, so nobody mixes them up with 1 and 0. */
const REF_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";

/** "#A1274": a letter and four digits from the handle alone. */
export function refCode(handle: string): string {
  // FNV-1a over the handle's characters, then one more mix so close handles do not give close numbers.
  let hash = 0x811c9dc5;
  for (let index = 0; index < handle.length; index += 1) {
    hash ^= handle.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  hash = (hash ^ (hash >>> 15)) >>> 0;
  hash = Math.imul(hash, 0x2c1b3c6d) >>> 0;
  hash = (hash ^ (hash >>> 12)) >>> 0;
  const letter = REF_LETTERS[hash % REF_LETTERS.length];
  const digits = String(Math.floor(hash / REF_LETTERS.length) % 10_000).padStart(4, "0");
  return `#${letter}${digits}`;
}

/** The middle of each market's main city (DFW has two: the nearer one is used). */
const MARKET_CENTERS: Record<string, ReadonlyArray<{ lat: number; lng: number }>> = {
  "san-antonio": [{ lat: 29.4246, lng: -98.4951 }],
  austin: [{ lat: 30.2672, lng: -97.7431 }],
  "new-braunfels": [{ lat: 29.703, lng: -98.1245 }],
  dfw: [{ lat: 32.7767, lng: -96.797 }, { lat: 32.7555, lng: -97.3308 }],
  houston: [{ lat: 29.7604, lng: -95.3698 }],
};

export type SideOfTown = "Central" | "North" | "South" | "East" | "West" | "Northwest" | "Northeast" | "Southwest" | "Southeast";

/**
 * Which side of town a community is on, as one word. It says far less than the general-area circle a renter
 * already gets (a side of a whole city), so it gives no spot away. Null when there is no position or the market is
 * not one of ours.
 */
export function sideOfTown(market: string, lat: number | null, lng: number | null): SideOfTown | null {
  const centers = MARKET_CENTERS[market];
  if (!centers || lat === null || lng === null || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  // Degrees of longitude are shorter than degrees of latitude this far north: evened out before comparing.
  const scale = Math.cos((lat * Math.PI) / 180);
  const offsets = centers.map((center) => ({ up: lat - center.lat, right: (lng - center.lng) * scale }));
  const { up, right } = offsets.sort((a, b) => Math.hypot(a.up, a.right) - Math.hypot(b.up, b.right))[0];
  const far = Math.hypot(up, right);
  if (far < 0.04) return "Central"; // under about 3 miles from the middle
  // Eight even slices of the compass.
  const turn = (Math.atan2(up, right) * 180) / Math.PI; // 0 = east, 90 = north
  const slice = Math.round((((turn % 360) + 360) % 360) / 45) % 8;
  return (["East", "Northeast", "North", "Northwest", "West", "Southwest", "South", "Southeast"] as const)[slice];
}
