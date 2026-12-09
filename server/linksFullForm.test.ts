import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(join(__dirname, "..", rel), "utf-8");

/**
 * Dec 9, 2026 (Peter: "back to the number and email link fillouts ... add an apartment search to the options"):
 * /links asks name, phone, email (required) and the interest pick. The Nov 3 text-me version is gone.
 */
describe("/links: the full fill-out", () => {
  it("the links capture is the full form with email required and apartment search as a pick", () => {
    const links = read("client/src/pages/Links.tsx");
    expect(links).toContain('submitLabel="Get Started"');
    expect(links).toMatch(/compact\s+emailRequired/);
    expect(links).not.toMatch(/^\s*textMe\s*$/m);
    expect(links).toContain('options: ["Buying", "Selling", "Apartment search", "Leasing out my property", "Joining the team"]');
    expect(links).not.toContain("we'll text you");
  });

  it("emailRequired makes the email box and the interest pick mandatory", () => {
    const form = read("client/src/components/LeadForm.tsx");
    expect(form).toContain("required={emailRequired || undefined}");
    expect(form).toContain("if (emailRequired && !textMe && !isUsableEmail(email)) {");
    expect(form).toContain("if (emailRequired && qualifying.some((q) => !answers[q.key])) {");
    // every other LeadForm on the site is unchanged
    for (const page of ["CityFinder", "Contact", "Valuation", "Sell", "Lease", "Team"]) expect(read(`client/src/pages/${page}.tsx`)).not.toContain("emailRequired");
  });
});
