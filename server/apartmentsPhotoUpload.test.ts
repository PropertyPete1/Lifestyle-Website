import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import sharp from "sharp";
import { HAND_PHOTO_LIMIT, HAND_PHOTO_MAX_BYTES, addPhotoByHand, bytesFromUpload, handPhotoKey, pictureType, tidyCaption, type HandPhotoDeps } from "./apartmentsPhotoUpload";
import { preparePhoto } from "./apartmentsSiteImport";

// Made-up pictures drawn here. Nothing is stored anywhere and no site is read.
const picture = (width: number, height: number, format: "jpeg" | "png" | "webp" = "jpeg") => sharp({ create: { width, height, channels: 3, background: { r: 120, g: 150, b: 90 } } })[format]().toBuffer();

function world(start: { keys?: string[]; shown?: number; lastOrder?: number } = {}) {
  const stored: Array<{ key: string; bytes: number }> = [];
  const rows: Array<Parameters<HandPhotoDeps["insert"]>[0]> = [];
  const state = { keys: [...(start.keys ?? [])], shown: start.shown ?? 0, lastOrder: start.lastOrder ?? -1, storeFails: false };
  const deps: HandPhotoDeps = {
    existing: async () => ({ keys: state.keys, shown: state.shown, lastOrder: state.lastOrder }),
    prepare: preparePhoto,
    store: async (key, data) => { if (state.storeFails) throw new Error("down"); stored.push({ key, bytes: data.length }); return { key }; },
    insert: async (row) => { rows.push(row); state.keys.push(row.storageKey); state.shown += 1; state.lastOrder = row.sortOrder; return rows.length; },
  };
  return { deps, stored, rows, state };
}

describe("a photo added by hand", () => {
  it("keeps a whole picture, as our own copy, after the ones already there", async () => {
    const w = world({ shown: 3, lastOrder: 7 });
    const file = await picture(2400, 1600);
    const result = await addPhotoByHand(w.deps, { communityId: 12, data: `data:image/jpeg;base64,${file.toString("base64")}`, caption: "  Front   entrance ", kind: "exterior" });
    // Made no wider than 2000, never cropped: the shape stays 3 by 2.
    expect(result).toEqual({ ok: true, id: 1, width: 2000, height: 1333 });
    expect(w.rows).toEqual([{ communityId: 12, storageKey: handPhotoKey(12, file), caption: "Front entrance", kind: "exterior", sortOrder: 8, width: 2000, height: 1333 }]);
    expect(w.stored).toHaveLength(1);
    expect(w.stored[0].key).toMatch(/^apartments\/photos\/12\/hand-[0-9a-f]{24}\.webp$/);
  });

  it("takes JPG, PNG and WebP, told by the file itself", async () => {
    for (const format of ["jpeg", "png", "webp"] as const) {
      const file = await picture(1200, 800, format);
      expect(pictureType(file)).toBe(format);
      expect((await addPhotoByHand(world().deps, { communityId: 1, data: file.toString("base64") })).ok).toBe(true);
    }
  });

  it("refuses what is not a photo, whatever it is called", async () => {
    const w = world();
    const cases = [
      Buffer.from("<html><script>alert(1)</script></html>".repeat(20)).toString("base64"),
      Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>${" ".repeat(40)}`).toString("base64"),
      `data:image/jpeg;base64,${Buffer.from("GIF89a" + "x".repeat(64)).toString("base64")}`,
      Buffer.from("%PDF-1.7 " + "x".repeat(64)).toString("base64"),
      "not base64 at all !!!",
      "",
    ];
    for (const data of cases) expect(await addPhotoByHand(w.deps, { communityId: 1, data })).toMatchObject({ ok: false, problem: "not_a_picture" });
    // The right first bytes and nothing behind them: stopped when the picture is opened.
    const fake = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 7)]);
    expect(await addPhotoByHand(w.deps, { communityId: 1, data: fake.toString("base64") })).toMatchObject({ ok: false, problem: "too_small" });
    expect(w.stored).toEqual([]);
    expect(w.rows).toEqual([]);
  });

  it("refuses a small picture, a strip, and one that is too heavy", async () => {
    const w = world();
    for (const [width, height] of [[640, 480], [2400, 500], [800, 2400]]) expect(await addPhotoByHand(w.deps, { communityId: 1, data: (await picture(width, height)).toString("base64") })).toMatchObject({ ok: false, problem: "too_small" });
    const heavy = "A".repeat(Math.ceil(HAND_PHOTO_MAX_BYTES / 3) * 4 + 1000);
    expect(await addPhotoByHand(w.deps, { communityId: 1, data: heavy })).toMatchObject({ ok: false, problem: "too_big" });
    expect(w.stored).toEqual([]);
  });

  it("does not add the same photo twice, even one that was hidden, and stops at the limit", async () => {
    const w = world();
    const data = (await picture(1600, 1000)).toString("base64");
    expect((await addPhotoByHand(w.deps, { communityId: 5, data })).ok).toBe(true);
    w.state.shown = 0; // hidden since
    expect(await addPhotoByHand(w.deps, { communityId: 5, data })).toMatchObject({ ok: false, problem: "already_there" });
    // The same picture on another community is that community's own photo.
    expect((await addPhotoByHand(w.deps, { communityId: 6, data })).ok).toBe(true);
    const full = world({ shown: HAND_PHOTO_LIMIT });
    expect(await addPhotoByHand(full.deps, { communityId: 5, data })).toMatchObject({ ok: false, problem: "full" });
    expect(full.stored).toEqual([]);
  });

  it("saves no row when our copy could not be stored", async () => {
    const w = world();
    w.state.storeFails = true;
    expect(await addPhotoByHand(w.deps, { communityId: 5, data: (await picture(1600, 1000)).toString("base64") })).toMatchObject({ ok: false, problem: "not_saved" });
    expect(w.rows).toEqual([]);
  });

  it("keeps a caption to one plain line and an unknown kind as other", async () => {
    expect(tidyCaption("  Pool\n<b>deck</b>  ")).toBe("Pool b deck /b");
    expect(tidyCaption("ok")).toBeNull();
    expect(tidyCaption(null)).toBeNull();
    expect(tidyCaption("x".repeat(400))).toHaveLength(190);
    const w = world();
    await addPhotoByHand(w.deps, { communityId: 1, data: (await picture(1200, 800)).toString("base64"), kind: "floorplan" });
    expect(w.rows[0].kind).toBe("other");
    expect(bytesFromUpload("data:image/png;base64,QUJD")?.toString()).toBe("ABC");
    expect(bytesFromUpload("QUJD\nQUJD")?.toString()).toBe("ABCABC");
  });
});

describe("who may add or hide a photo", () => {
  const router = readFileSync("server/apartmentsRouter.ts", "utf8");
  const part = (name: string) => { const at = router.indexOf(`    ${name}: publicProcedure`); expect(at).toBeGreaterThan(0); return router.slice(at, at + 1800); };

  it("only someone signed in on the team, for every photo route", () => {
    for (const name of ["communityPhotos", "addPhoto", "showPhoto"]) expect(part(name)).toMatch(/await requireLocator\(ctx\.req\)/);
  });

  it("is not offered to an outside agent, and a hidden photo is hidden, not deleted", () => {
    const office = readFileSync("server/apartmentsSubscriberOfficeRouter.ts", "utf8");
    expect(office).not.toMatch(/addPhoto|showPhoto|communityPhotos/);
    expect(part("showPhoto")).toMatch(/\.set\(\{ active: input\.shown \}\)/);
    expect(part("showPhoto")).not.toMatch(/\.delete\(/);
  });

  it("gives a renter nothing new: the photo route still serves only a shown photo of a community renters may see", () => {
    const routes = readFileSync("server/apartmentsRoutes.ts", "utf8");
    expect(routes).toMatch(/eq\(apartmentPhotos\.active, true\)/);
    expect(routes).toMatch(/shownToRenters\(community\)/);
  });
});
