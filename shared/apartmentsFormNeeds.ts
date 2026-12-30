/**
 * The second-chance boxes on the renter's request form (queue item 26, from the outside review of Dec 30 2026).
 *
 * The form opens with the boxes a renter picked as search filters already ticked, so they are not asked twice.
 * These are sensitive answers (an eviction, a felony, a bankruptcy), so the form must never tick one again on its
 * own: once a renter unticks a box in a form, it stays unticked in every form they open for the rest of the visit,
 * whatever the search filters still say. Only their own tick in a form brings it back. The search filter itself is
 * left as it is. Kept in memory for the visit only; nothing is stored in the browser.
 */

/** What the form's boxes start as: the filter's pick, minus anything they unticked in a form earlier in the visit. */
export function formNeeds<K extends string>(picked: Readonly<Record<K, boolean>>, unticked: readonly K[]): Record<K, boolean> {
  const out = {} as Record<K, boolean>;
  for (const key of Object.keys(picked) as K[]) out[key] = Boolean(picked[key]) && !unticked.includes(key);
  return out;
}

/** The list of boxes they have unticked in a form, after one more tick or untick of theirs. */
export function afterFormTick<K extends string>(unticked: readonly K[], key: K, checked: boolean): K[] {
  const rest = unticked.filter((item) => item !== key);
  return checked ? rest : [...rest, key];
}
