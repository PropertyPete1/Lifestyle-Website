import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { buildTag } from "./fub";

const read = (rel: string) => readFileSync(join(__dirname, "..", rel), "utf-8");

/**
 * Dec 9, 2026 (Peter: "change the website back instead of the will text you ... I want serious people"). Get Started
 * is the full form again: name, phone and email all required, what they want and when, and the consent checkbox.
 * The Nov 3 one-box "drop your number, we'll text you" version is gone. Apartment search is one of the choices.
 */
describe("Get Started: the full form, for serious people", () => {
  const form = read("client/src/components/GetStartedForm.tsx");

  it("asks for name, phone, email, what they want, a timeline and consent", () => {
    expect(form).toContain('data-get-started-full-form="true"');
    for (const kept of ['id="gs-name"', 'id="gs-phone"', 'id="gs-email"', 'id="gs-consent"', "I'm Looking To *", "Timeline *", "<Select"]) expect(form).toContain(kept);
    for (const id of ["gs-name", "gs-phone", "gs-email"]) {
      const at = form.indexOf(`id="${id}"`);
      expect(form.slice(at, form.indexOf("/>", at))).toMatch(/\brequired\b/);
    }
    expect(form).toContain("if (!isUsableEmail(email)) {");
    expect(form).toContain("if (!lookingTo || !timeline) {");
    expect(form).toContain("if (!consent) {");
    expect(form).toContain('sourceTag: "Website - Get Started"');
    expect(form).toContain("answers: { goal: lookingTo, timeline },");
  });

  it("nothing on it promises a text any more", () => {
    for (const gone of ["data-get-started-text-me", "Text me about homes", "Check your texts", "textMe", "we'll just text you"]) expect(form).not.toContain(gone);
    for (const page of ["client/src/pages/Home.tsx", "client/src/pages/GetStarted.tsx"]) {
      expect(read(page)).not.toContain("we'll text you");
      expect(read(page)).toContain("one of our agents will reach out");
      expect(read(page)).toContain("<GetStartedForm />");
      expect(read(page)).toContain("One of our agents will be reaching out."); // Nov 3 (Peter): above the 30-minute badge
    }
  });

  it("apartment search is a choice, and it is tagged in Follow Up Boss", () => {
    expect(form).toContain('"Find an apartment"');
    expect(buildTag("Website - Get Started", "Unknown", { goal: "Find an apartment" })).toContain("Apartment Search");
    expect(buildTag("Website - Links Page", "Unknown", { interest: "Apartment search" })).toContain("Apartment Search");
    // a renter is not a landlord, and a landlord is not a renter
    expect(buildTag("Website - Get Started", "Unknown", { goal: "Find an apartment" })).not.toContain("Landlord");
    expect(buildTag("Website - Get Started", "Unknown", { goal: "Lease out my property" })).toEqual(["Website - Get Started", "Landlord"]);
    expect(buildTag("Website - Links Page", "Unknown", { interest: "Leasing out my property" })).toContain("Landlord");
  });

  it("the call-time picker still follows the form", () => {
    expect(form).toContain("{callLink && <CallTimePicker leadId={callLink.leadId} token={callLink.token} />}");
  });
});
