import { describe, expect, it } from "vitest";
import { lastFour, onEnter, peopleForTyped, personLine, sharedNames, splitTyped, suggestFor, tellApart, type SuggestPerson } from "../shared/clientSuggest";

const person = (id: string, name: string, phone: string | null = null, email: string | null = null): SuggestPerson => ({ id, name, phone, email });
const janeA = person("1", "Jane Doe", "(210) 555-1234", "jane@a.com");
const janeB = person("2", "Jane Doe", "210-555-9876", "jd@b.com");
const janet = person("3", "Janet Smith", "(512) 555-0000");
const sam = person("4", "Sam Lee");

describe("client name box: the faint suggestion", () => {
  it("suggests the rest of the first name that starts with what is typed", () => {
    expect(suggestFor("Jan", [janet, sam])).toMatchObject({ person: janet, ghost: "et Smith", tag: null, needsChoice: false });
    expect(suggestFor("sam", [janet, sam])).toMatchObject({ person: sam, ghost: " Lee" });
    expect(suggestFor("JANET  s", [janet])).toMatchObject({ ghost: "mith" }); // capitals and double spaces do not matter
    expect(suggestFor("Janet Smith", [janet])).toMatchObject({ person: janet, ghost: "" });
  });

  it("suggests nothing for one letter, for no match, or for a match in the middle of a name", () => {
    expect(suggestFor("J", [janet])).toBeNull();
    expect(suggestFor("Zed", [janet, sam])).toBeNull();
    expect(suggestFor("Smith", [janet])).toBeNull(); // stays in the list under the box, never as faint text
    expect(suggestFor("", [janet])).toBeNull();
  });

  it("keeps the search's order when several names start the same way", () => {
    expect(suggestFor("Jan", [janet, janeA])?.person).toBe(janet);
    expect(suggestFor("Jan", [janeA, janet])?.person).toBe(janeA);
  });
});

describe("client name box: people with the same name", () => {
  it("knows which names are shared", () => {
    expect(sharedNames([janeA, janeB, janet])).toEqual(new Set(["jane doe"]));
    expect(sharedNames([person("9", "jane  DOE"), janeA]).size).toBe(1);
  });

  it("tells them apart by the last four of the phone, then the email", () => {
    expect(lastFour("(210) 555-1234")).toBe("1234");
    expect(lastFour("12")).toBeNull();
    expect(tellApart(janeA, [janeA, janeB])).toBe("ends 1234");
    expect(tellApart(janet, [janeA, janeB, janet])).toBeNull();
    expect(tellApart(person("5", "Jane Doe", null, "x@y.com"), [janeA, person("5", "Jane Doe", null, "x@y.com")])).toBe("x@y.com");
    expect(tellApart(person("6", "Jane Doe"), [janeA, person("6", "Jane Doe")])).toBe("no phone or email");
    expect(personLine(janeA, [janeA, janeB])).toBe("ends 1234 · (210) 555-1234 · jane@a.com");
    expect(personLine(janet, [janeA, janet])).toBe("(512) 555-0000");
    expect(personLine(sam, [sam])).toBe("No phone or email on file");
  });

  it("shows the suggestion with its last four but marks that Enter must wait", () => {
    expect(suggestFor("Jane", [janeA, janeB])).toMatchObject({ person: janeA, ghost: " Doe", tag: "ends 1234", needsChoice: true });
  });

  it("never fills on Enter while two people share the name", () => {
    const result = onEnter("Jane Doe", [janeA, janeB, janet], null);
    expect(result.kind).toBe("choose");
    expect(result.kind === "choose" && result.people).toEqual([janeA, janeB]);
  });

  it("fills the right one once the last four are typed after the name", () => {
    expect(splitTyped("jane doe 98")).toEqual({ name: "jane doe", digits: "98" });
    expect(splitTyped("Unit 12 Tenant")).toEqual({ name: "Unit 12 Tenant", digits: "" });
    expect(suggestFor("jane doe 98", [janeA, janeB])).toMatchObject({ person: janeB, ghost: "", tag: "ends 9876", needsChoice: false });
    expect(onEnter("jane doe 9876", [janeA, janeB], null)).toEqual({ kind: "fill", person: janeB });
    expect(onEnter("jane doe 5555", [janeA, janeB], null)).toEqual({ kind: "nothing" }); // digits that fit nobody fill nobody
  });

  it("fills the person highlighted with the arrow keys, whoever the suggestion was", () => {
    expect(onEnter("Jane", [janeA, janeB], janeB)).toEqual({ kind: "fill", person: janeB });
  });
});

describe("client name box: Enter", () => {
  it("fills the suggestion when the name is the only one like it", () => {
    expect(onEnter("Jan", [janet, sam], null)).toEqual({ kind: "fill", person: janet });
  });

  it("does nothing for a new name, so the form around the box gets the Enter", () => {
    expect(onEnter("Brand New", [janet, sam], null)).toEqual({ kind: "nothing" });
    expect(onEnter("J", [janet], null)).toEqual({ kind: "nothing" });
    expect(onEnter("Jane", [], null)).toEqual({ kind: "nothing" });
  });
});

describe("client name box: which people may show", () => {
  it("shows a fresh answer whole", () => {
    expect(peopleForTyped("ja", "ja", [janeA, janet, sam], false)).toEqual({ people: [janeA, janet, sam], fresh: true });
  });

  it("keeps only the people who still fit while a newer answer is on its way", () => {
    expect(peopleForTyped("jane d", "ja", [janeA, janet, sam], false)).toEqual({ people: [janeA], fresh: false });
    expect(peopleForTyped("ja", "ja", [janeA, janet, sam], true)).toEqual({ people: [janeA, janet], fresh: false });
    expect(peopleForTyped("sam", "ja", [janeA, janet], false).people).toEqual([]); // an answer for "ja" never shows under "sam"
  });

  it("ignores digits typed after the name and shows nobody for one letter or no answer", () => {
    expect(peopleForTyped("jane doe 98", "jane doe", [janeA, janeB], false)).toEqual({ people: [janeA, janeB], fresh: true });
    expect(peopleForTyped("j", "j", [janeA], false).people).toEqual([]);
    expect(peopleForTyped("jane", "jane", undefined, true).people).toEqual([]);
  });
});
