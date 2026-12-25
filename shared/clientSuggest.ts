/**
 * The client name box (Dec 23, 2026, Peter, by voice): as an agent types, the best match shows as a faint
 * suggestion only. Nothing is filled in until they press Enter. With several people of the same name it must
 * never fill the wrong person, so those are told apart by the last four of the phone and Enter waits for a choice.
 *
 * Pure functions: the box on the apartment side and the one on Builder Deals both use these.
 */

export type SuggestPerson = { id: string; name: string; email: string | null; phone: string | null };

const squash = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");

/** The last four digits of a phone, or null when there are fewer than four digits. */
export function lastFour(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 4 ? digits.slice(-4) : null;
}

/** People who share a name with someone else in the list (same letters, any capitals or spacing). */
export function sharedNames(people: readonly SuggestPerson[]): Set<string> {
  const seen = new Map<string, number>();
  for (const person of people) seen.set(squash(person.name), (seen.get(squash(person.name)) ?? 0) + 1);
  return new Set(Array.from(seen.entries()).filter(([, count]) => count > 1).map(([name]) => name));
}

/**
 * The short words that tell one person from another with the same name: "ends 1234", or the email when there is
 * no phone, or "no phone or email". Null when the name is the only one like it.
 */
export function tellApart(person: SuggestPerson, people: readonly SuggestPerson[]): string | null {
  if (!sharedNames(people).has(squash(person.name))) return null;
  const four = lastFour(person.phone);
  if (four) return `ends ${four}`;
  return person.email?.trim() || "no phone or email";
}

/** Splits "jane doe 12" into the name typed and the digits typed after it (up to four), so a same-name person can be chosen by typing. */
export function splitTyped(typed: string): { name: string; digits: string } {
  const match = /^(.*?\S)\s+(\d{1,4})$/.exec(typed.trim());
  return match ? { name: match[1]!, digits: match[2]! } : { name: typed.trim(), digits: "" };
}

export type Suggestion = {
  person: SuggestPerson;
  /** The rest of the name, shown faint right after what was typed. Empty when the whole name is typed. */
  ghost: string;
  /** "ends 1234" and the like, shown faint after the name when someone else has the same name. */
  tag: string | null;
  /** True when Enter must not fill yet: another match has the same name and the typing has not singled one out. */
  needsChoice: boolean;
};

/**
 * The one faint suggestion for what is typed, or null. Only a name that starts with the typed letters can be
 * suggested (the rest of it is what shows faint); other matches stay in the list under the box.
 * `people` is in the order the search returned (most recently active first), and that order breaks ties.
 */
export function suggestFor(typed: string, people: readonly SuggestPerson[], min = 2): Suggestion | null {
  const { name, digits } = splitTyped(typed);
  const wanted = squash(name);
  if (wanted.length < min) return null;
  const starts = people.filter((person) => squash(person.name).startsWith(wanted));
  if (!starts.length) return null;
  const narrowed = digits ? starts.filter((person) => (lastFour(person.phone) ?? "").startsWith(digits)) : starts;
  const person = narrowed[0];
  if (!person) return null;
  const same = narrowed.filter((other) => squash(other.name) === squash(person.name));
  const typedRaw = typed.replace(/^\s+/, "");
  // With digits typed the name part is done; the faint text is then only the tag.
  const ghost = digits ? "" : person.name.trim().replace(/\s+/g, " ").slice(squashedLength(typedRaw));
  return { person, ghost, tag: tellApart(person, people), needsChoice: same.length > 1 };
}

/** How many letters of the tidy name the raw typing covers (runs of spaces count once, a trailing space counts). */
function squashedLength(typedRaw: string): number {
  return typedRaw.replace(/\s+/g, " ").length;
}

export type EnterResult = { kind: "fill"; person: SuggestPerson } | { kind: "choose"; people: SuggestPerson[] } | { kind: "nothing" };

/**
 * What Enter does. A person highlighted in the list (arrow keys) always wins. Otherwise the faint suggestion
 * fills, unless it shares its name with another match: then nothing fills and the agent is shown who to choose from.
 */
export function onEnter(typed: string, people: readonly SuggestPerson[], highlighted: SuggestPerson | null): EnterResult {
  if (highlighted) return { kind: "fill", person: highlighted };
  const suggestion = suggestFor(typed, people);
  if (!suggestion) return { kind: "nothing" };
  if (!suggestion.needsChoice) return { kind: "fill", person: suggestion.person };
  return { kind: "choose", people: people.filter((person) => squash(person.name) === squash(suggestion.person.name)) };
}

/** One line under a person's name in the list: phone and email, with the last four called out when names collide. */
export function personLine(person: SuggestPerson, people: readonly SuggestPerson[]): string {
  const parts = [person.phone, person.email].filter(Boolean).join(" · ") || "No phone or email on file";
  const tag = tellApart(person, people);
  return tag && tag.startsWith("ends ") ? `${tag} · ${parts}` : parts;
}

/**
 * Which people the box may show right now. `answered` is the search's last answer and `term` the words it was
 * asked for. While a newer answer is on its way (`waiting`, or the term is behind the typing) the old answer stays
 * up, cut down to the people whose name still holds what is typed: the faint suggestion does not blink on every
 * letter, and an answer for "ja" never shows under "sam".
 */
export function peopleForTyped(typed: string, term: string, answered: readonly SuggestPerson[] | undefined, waiting: boolean, min = 2): { people: SuggestPerson[]; fresh: boolean } {
  const wanted = squash(splitTyped(typed).name);
  if (wanted.length < min) return { people: [], fresh: false };
  const fresh = squash(term) === wanted && !waiting;
  return { people: (answered ?? []).filter((person) => fresh || squash(person.name).includes(wanted)), fresh };
}
