import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LEASING_EMAILS_KEPT, leasingEmailToWrite, noteLeasingEmail, readLeasingEmails } from "../shared/apartmentsLeasingEmail";

/* Made-up addresses only. Nothing is read from a site and nothing is sent. */
describe("when the site reader may write a community's leasing email", () => {
  it("fills a blank one with the one plain address its page gave", () => {
    expect(leasingEmailToWrite(null, undefined, "Leasing@TheOaks.example")).toBe("leasing@theoaks.example");
    expect(leasingEmailToWrite("", undefined, "leasing@theoaks.example")).toBe("leasing@theoaks.example");
    expect(leasingEmailToWrite("   ", undefined, "leasing@theoaks.example")).toBe("leasing@theoaks.example");
  });

  it("never replaces an address a person typed, in the office or in the sheet", () => {
    expect(leasingEmailToWrite("dana@theoaks.example", undefined, "leasing@theoaks.example")).toBeNull();
    // Even when the reader wrote one earlier and a person has since changed it.
    expect(leasingEmailToWrite("dana@theoaks.example", "leasing@theoaks.example", "office@theoaks.example")).toBeNull();
  });

  it("follows a community that changes its address, only while the one on file is still the reader's own", () => {
    expect(leasingEmailToWrite("leasing@theoaks.example", "leasing@theoaks.example", "office@theoaks.example")).toBe("office@theoaks.example");
    expect(leasingEmailToWrite("Leasing@TheOaks.example", "leasing@theoaks.example", "office@theoaks.example")).toBe("office@theoaks.example");
  });

  it("a page that gives none, or gives something that is not one plain address, changes nothing and clears nothing", () => {
    for (const found of [null, undefined, "", "a@b.example, c@d.example", "Dana <dana@theoaks.example>", "leasing@theoaks.example\nBcc: x@y.example"]) {
      expect(leasingEmailToWrite(null, undefined, found)).toBeNull();
      expect(leasingEmailToWrite("leasing@theoaks.example", "leasing@theoaks.example", found)).toBeNull();
    }
    // The same address again is no write.
    expect(leasingEmailToWrite("leasing@theoaks.example", "leasing@theoaks.example", "leasing@theoaks.example")).toBeNull();
  });

  it("remembers what it wrote per community, reads a broken note as empty, and keeps the note small", () => {
    expect(noteLeasingEmail({}, 12, "leasing@theoaks.example")).toEqual({ 12: "leasing@theoaks.example" });
    expect(readLeasingEmails(JSON.stringify({ 12: "Leasing@TheOaks.example", x: "a@b.example", 13: "not an address", 14: 5 }))).toEqual({ 12: "leasing@theoaks.example" });
    for (const broken of [null, undefined, "", "nope", "[]", "5"]) expect(readLeasingEmails(broken)).toEqual({});
    let note = {};
    for (let id = 1; id <= LEASING_EMAILS_KEPT + 5; id += 1) note = noteLeasingEmail(note, id, `office${id}@place.example`);
    expect(Object.keys(note)).toHaveLength(LEASING_EMAILS_KEPT);
    expect("1" in note).toBe(false);
    expect(String(LEASING_EMAILS_KEPT + 5) in note).toBe(true);
  });

  it("the reader's hook fills only through that rule, touches no other contact field and no pay, and sends nothing", () => {
    const code = readFileSync(new URL("./apartmentsSiteImport.ts", import.meta.url), "utf8");
    const hook = code.slice(code.indexOf("async function fillLeasingEmail"), code.indexOf("async function hasPhotos"));
    expect(hook).toContain("leasingEmailToWrite(current, read[String(communityId)], found)");
    expect(hook.match(/\.set\(\{[^}]*\}\)/g)).toEqual([".set({ leasingContactEmail: write })"]);
    expect(hook).not.toMatch(/leasingContactName|leasingContactPhone|commission|fetch\(|sendMail|nodemailer/i);
  });
});
