/**
 * Locator lead forms (Dec 21, 2026, Peter: "I like the new lead form thingy…
 * Make sure we get it all"). A locator builds a form with their own
 * questions and shares its link; whoever fills it in is their lead.
 *
 * Name, mobile, email and the consent line are always on the form and are
 * not part of `fields`: a locator adds questions, never removes those.
 * Everything here is pure so the builder, the public page and the server
 * agree on what a valid form and a valid answer are.
 */

export const LEAD_FORM_KINDS = ["text", "choice", "yesno", "date", "budget"] as const;
export type LeadFormKind = (typeof LEAD_FORM_KINDS)[number];

export const LEAD_FORM_KIND_LABELS: Record<LeadFormKind, string> = {
  text: "Short answer",
  choice: "Pick one",
  yesno: "Yes or no",
  date: "Date",
  budget: "Dollar amount",
};

export type LeadFormField = { id: string; label: string; kind: LeadFormKind; required: boolean; options: string[] };

export const LEAD_FORM_MAX_FIELDS = 12;
export const LEAD_FORM_MAX_OPTIONS = 8;
export const LEAD_FORM_LABEL_MAX = 120;
export const LEAD_FORM_OPTION_MAX = 60;
export const LEAD_FORM_ANSWER_MAX = 500;

/** A sensible form to start from, so a locator can share a link in a minute. */
export const STARTER_FIELDS: LeadFormField[] = [
  { id: "q1", label: "When do you need to move in?", kind: "date", required: true, options: [] },
  { id: "q2", label: "What is your monthly budget?", kind: "budget", required: true, options: [] },
  { id: "q3", label: "How many bedrooms?", kind: "choice", required: true, options: ["Studio", "1", "2", "3+"] },
  { id: "q4", label: "What part of town?", kind: "text", required: false, options: [] },
  { id: "q5", label: "Any pets?", kind: "yesno", required: false, options: [] },
];

const tidy = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

/**
 * Checks and normalizes a form's questions as a locator typed them. Ids are
 * kept when valid and unique (so answers already collected still line up)
 * and handed out otherwise.
 */
export function cleanFields(input: unknown): { ok: true; fields: LeadFormField[] } | { ok: false; error: string } {
  if (!Array.isArray(input)) return { ok: false, error: "The questions could not be read." };
  if (input.length > LEAD_FORM_MAX_FIELDS) return { ok: false, error: `A form holds ${LEAD_FORM_MAX_FIELDS} questions at most.` };
  const taken = new Set<string>();
  for (const raw of input) {
    const id = (raw as Record<string, unknown> | null)?.id;
    if (typeof id === "string" && /^q[0-9]{1,3}$/.test(id)) taken.add(id);
  }
  const used = new Set<string>();
  const fields: LeadFormField[] = [];
  for (let index = 0; index < input.length; index += 1) {
    const item = (input[index] ?? {}) as Record<string, unknown>;
    const label = tidy(item.label, LEAD_FORM_LABEL_MAX);
    if (label.length < 2) return { ok: false, error: `Question ${index + 1} needs its wording.` };
    const kind = LEAD_FORM_KINDS.includes(item.kind as LeadFormKind) ? (item.kind as LeadFormKind) : null;
    if (!kind) return { ok: false, error: `Question ${index + 1} needs a type.` };
    const options = kind === "choice" && Array.isArray(item.options) ? Array.from(new Set(item.options.map((option) => tidy(option, LEAD_FORM_OPTION_MAX)).filter(Boolean))) : [];
    if (kind === "choice" && options.length < 2) return { ok: false, error: `"${label}" needs at least two choices.` };
    if (options.length > LEAD_FORM_MAX_OPTIONS) return { ok: false, error: `"${label}" holds ${LEAD_FORM_MAX_OPTIONS} choices at most.` };
    let id = typeof item.id === "string" && /^q[0-9]{1,3}$/.test(item.id) && !used.has(item.id) ? item.id : "";
    if (!id) {
      let n = 1;
      while (used.has(`q${n}`) || taken.has(`q${n}`)) n += 1;
      id = `q${n}`;
    }
    used.add(id);
    fields.push({ id, label, kind, required: item.required === true, options });
  }
  return { ok: true, fields };
}

/** Reads stored questions; anything unreadable is an empty form rather than an error. */
export function parseFields(json: string | null | undefined): LeadFormField[] {
  if (!json) return [];
  try {
    const cleaned = cleanFields(JSON.parse(json));
    return cleaned.ok ? cleaned.fields : [];
  } catch {
    return [];
  }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const isRealDate = (value: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return date.getUTCFullYear() === Number(m[1]) && date.getUTCMonth() === Number(m[2]) - 1 && date.getUTCDate() === Number(m[3]);
};

/**
 * Checks a renter's answers against the form. Unknown keys are dropped, so a
 * submission can never store an answer to a question the form does not ask.
 */
export function validateAnswers(fields: LeadFormField[], answers: Record<string, unknown> | null | undefined): { ok: true; answers: Record<string, string> } | { ok: false; error: string; fieldId: string } {
  const out: Record<string, string> = {};
  for (const field of fields) {
    const raw = answers?.[field.id];
    const value = typeof raw === "string" ? raw.trim().slice(0, LEAD_FORM_ANSWER_MAX) : "";
    if (!value) {
      if (field.required) return { ok: false, error: `Please answer: ${field.label}`, fieldId: field.id };
      continue;
    }
    if (field.kind === "choice" && !field.options.includes(value)) return { ok: false, error: `Pick one of the choices for: ${field.label}`, fieldId: field.id };
    if (field.kind === "yesno" && value !== "Yes" && value !== "No") return { ok: false, error: `Answer yes or no: ${field.label}`, fieldId: field.id };
    if (field.kind === "date" && !isRealDate(value)) return { ok: false, error: `Pick a date for: ${field.label}`, fieldId: field.id };
    if (field.kind === "budget") {
      const amount = Number(value.replace(/[$,\s]/g, ""));
      if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) return { ok: false, error: `Enter a dollar amount for: ${field.label}`, fieldId: field.id };
      out[field.id] = String(Math.round(amount));
      continue;
    }
    out[field.id] = value;
  }
  return { ok: true, answers: out };
}

/** How one answer reads to the locator: "$1,800", "Jan 15, 2027", or the text itself. */
export function showAnswer(field: Pick<LeadFormField, "kind">, value: string): string {
  if (field.kind === "budget") {
    const n = Number(value);
    return Number.isFinite(n) ? `$${n.toLocaleString("en-US")}` : value;
  }
  if (field.kind === "date") {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    return m ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}` : value;
  }
  return value;
}

/** The answers in the form's order, with each question's wording, for the Leads tab and the Follow Up Boss note. */
export function labeledAnswers(fields: LeadFormField[], answers: Record<string, unknown> | null | undefined): Array<{ label: string; answer: string }> {
  return fields.flatMap((field) => {
    const value = answers?.[field.id];
    return typeof value === "string" && value.trim() ? [{ label: field.label, answer: showAnswer(field, value.trim()) }] : [];
  });
}

/** "When do you need to move in? Jan 15, 2027" or "Pets: Yes": one line of the note. */
export function answerLine(entry: { label: string; answer: string }): string {
  return /[?:.!]$/.test(entry.label.trim()) ? `${entry.label.trim()} ${entry.answer}` : `${entry.label.trim()}: ${entry.answer}`;
}

/** Reads the answers column of an inquiry (a JSON object; `needs` is the second-chance list kept beside the answers). */
export function parseAnswers(json: string | null | undefined): Record<string, unknown> {
  if (!json) return {};
  try {
    const value: unknown = JSON.parse(json);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export const formPath = (token: string) => `/apartments/f/${token}`;
export const isFormToken = (value: string) => /^[a-f0-9]{48}$/.test(value);

/** The locator's search for their own website: their apartment page without our header and footer. */
export const embedPath = (slug: string) => `/apartments?a=${encodeURIComponent(slug)}&embed=1`;
export function embedSnippet(origin: string, slug: string): string {
  const src = `${origin.replace(/\/+$/, "")}${embedPath(slug)}`;
  return `<iframe src="${src}" title="Apartment search" loading="lazy" style="width:100%;height:900px;border:0;" allow="geolocation"></iframe>`;
}
