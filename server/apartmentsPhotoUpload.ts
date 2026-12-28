import { createHash } from "crypto";

/**
 * Photos a locator adds by hand (queue item 12, Dec 28 2026).
 *
 * Some paying communities' own pages cannot be read by a program: the page checks its visitors are
 * people, or asks programs to stay out. Those are never worked around. A person on the team adds the
 * photos here instead: ones the community gave them, or ones they took.
 *
 * The same rules as a photo read from a site: the whole picture is kept and never cropped, at least
 * 800 x 450, no strips or slivers, saved as our own copy and only ever served from our own storage.
 * This file holds the steps; the database, the storage and the picture work are handed in, so the
 * tests need none of them.
 */

export const HAND_PHOTO_MAX_BYTES = 12 * 1024 * 1024;
/** Photos shown for one community, read from its site and added by hand together. */
export const HAND_PHOTO_LIMIT = 40;
export const HAND_PHOTO_KINDS = ["exterior", "amenity", "interior", "other"] as const;
export type HandPhotoKind = (typeof HAND_PHOTO_KINDS)[number];

export type HandPhotoProblem = "not_a_picture" | "too_big" | "too_small" | "already_there" | "full" | "not_saved";
export const HAND_PHOTO_MESSAGES: Record<HandPhotoProblem, string> = {
  not_a_picture: "That file is not a photo. Use a JPG, PNG or WebP picture.",
  too_big: "That photo is over 12 MB. Send a smaller copy.",
  too_small: "That photo is too small or the wrong shape. Use a whole picture at least 800 wide and 450 tall, not a strip or a screenshot of a corner.",
  already_there: "That photo is already on this community.",
  full: `This community already has ${HAND_PHOTO_LIMIT} photos. Hide one first.`,
  not_saved: "The photo could not be saved. Try again in a minute.",
};

/** JPEG, PNG or WebP by the file's own first bytes, never by its name or what the browser called it. */
export function pictureType(bytes: Buffer): "jpeg" | "png" | "webp" | null {
  if (bytes.length < 16) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  return null;
}

/** The bytes of a picture sent from the browser as base64 (with or without a "data:image/...;base64," start). Null when it is not base64. */
export function bytesFromUpload(data: string): Buffer | null {
  const body = data.replace(/^data:[a-z0-9.+/-]{1,60};base64,/i, "").replace(/\s+/g, "");
  if (!body || body.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(body)) return null;
  return Buffer.from(body, "base64");
}

export const handPhotoKey = (communityId: number, bytes: Buffer) => `apartments/photos/${communityId}/hand-${createHash("sha256").update(bytes).digest("hex").slice(0, 24)}.webp`;

/** A caption a renter may read: one plain line, or none. */
export function tidyCaption(raw: string | null | undefined): string | null {
  const text = (raw ?? "").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 190);
  return text.length >= 3 ? text : null;
}

export type HandPhotoDeps = {
  /** Photos this community has now: every stored key (hidden ones too, so a hidden photo is not added twice) and how many are shown. */
  existing: (communityId: number) => Promise<{ keys: string[]; shown: number; lastOrder: number }>;
  /** The whole picture turned upright and saved as WebP; null when it is too small, the wrong shape, or not a picture after all. */
  prepare: (bytes: Buffer) => Promise<{ data: Buffer; width: number; height: number } | null>;
  /** Saves our copy under exactly this key. */
  store: (key: string, data: Buffer) => Promise<{ key: string } | null>;
  insert: (row: { communityId: number; storageKey: string; caption: string | null; kind: HandPhotoKind; sortOrder: number; width: number; height: number }) => Promise<number>;
};

export type HandPhotoResult = { ok: true; id: number; width: number; height: number } | { ok: false; problem: HandPhotoProblem; message: string };

/** Adds one photo to one community. Every check is made on the server, on the bytes themselves. */
export async function addPhotoByHand(deps: HandPhotoDeps, input: { communityId: number; data: string; caption?: string | null; kind?: string | null }): Promise<HandPhotoResult> {
  const no = (problem: HandPhotoProblem): HandPhotoResult => ({ ok: false, problem, message: HAND_PHOTO_MESSAGES[problem] });
  // Base64 is a third longer than the file: refuse an oversized one before turning it into bytes.
  if (input.data.length > Math.ceil(HAND_PHOTO_MAX_BYTES / 3) * 4 + 200) return no("too_big");
  const bytes = bytesFromUpload(input.data);
  if (!bytes || !pictureType(bytes)) return no("not_a_picture");
  if (bytes.length > HAND_PHOTO_MAX_BYTES) return no("too_big");
  const key = handPhotoKey(input.communityId, bytes);
  const have = await deps.existing(input.communityId);
  if (have.keys.includes(key)) return no("already_there");
  if (have.shown >= HAND_PHOTO_LIMIT) return no("full");
  const prepared = await deps.prepare(bytes);
  if (!prepared) return no("too_small");
  const stored = await deps.store(key, prepared.data).catch(() => null);
  if (!stored) return no("not_saved");
  const kind = (HAND_PHOTO_KINDS as readonly string[]).includes(input.kind ?? "") ? (input.kind as HandPhotoKind) : "other";
  const id = await deps.insert({ communityId: input.communityId, storageKey: stored.key, caption: tidyCaption(input.caption), kind, sortOrder: have.lastOrder + 1, width: prepared.width, height: prepared.height });
  return { ok: true, id, width: prepared.width, height: prepared.height };
}
