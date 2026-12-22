import { describe, expect, it } from "vitest";
import { LEAD_FORM_MAX_FIELDS, STARTER_FIELDS, answerLine, cleanFields, embedPath, embedSnippet, formPath, isFormToken, labeledAnswers, parseAnswers, parseFields, showAnswer, validateAnswers, type LeadFormField } from "../shared/apartmentsForms";
import { buildInquiryNote } from "./apartmentsService";

const fields: LeadFormField[] = [
  { id: "q1", label: "When do you need to move in?", kind: "date", required: true, options: [] },
  { id: "q2", label: "Monthly budget", kind: "budget", required: true, options: [] },
  { id: "q3", label: "How many bedrooms?", kind: "choice", required: true, options: ["Studio", "1", "2", "3+"] },
  { id: "q4", label: "What part of town?", kind: "text", required: false, options: [] },
  { id: "q5", label: "Any pets?", kind: "yesno", required: false, options: [] },
];

describe("a locator's questions", () => {
  it("keeps a valid form as it is, starter form included", () => {
    expect(cleanFields(fields)).toEqual({ ok: true, fields });
    expect(cleanFields(STARTER_FIELDS)).toEqual({ ok: true, fields: STARTER_FIELDS });
    expect(cleanFields([])).toEqual({ ok: true, fields: [] });
  });

  it("tidies wording and choices, and hands out ids that do not collide", () => {
    const cleaned = cleanFields([
      { id: "q2", label: "  Budget   per month ", kind: "budget", required: true },
      { id: "", label: "Floor", kind: "choice", options: [" Ground ", "Top", "Top", ""], required: "yes" },
      { id: "q2", label: "Anything else?", kind: "text" },
      { id: "drop table", label: "Pets?", kind: "yesno", options: ["ignored"] },
    ]);
    expect(cleaned).toEqual({ ok: true, fields: [
      { id: "q2", label: "Budget per month", kind: "budget", required: true, options: [] },
      { id: "q1", label: "Floor", kind: "choice", required: false, options: ["Ground", "Top"] },
      { id: "q3", label: "Anything else?", kind: "text", required: false, options: [] },
      { id: "q4", label: "Pets?", kind: "yesno", required: false, options: [] },
    ] });
  });

  it("says what is wrong in words a locator can act on", () => {
    expect(cleanFields("nope")).toEqual({ ok: false, error: "The questions could not be read." });
    expect(cleanFields([{ label: "", kind: "text" }])).toEqual({ ok: false, error: "Question 1 needs its wording." });
    expect(cleanFields([{ label: "Pets?", kind: "essay" }])).toEqual({ ok: false, error: "Question 1 needs a type." });
    expect(cleanFields([{ label: "Floor", kind: "choice", options: ["Top"] }])).toEqual({ ok: false, error: '"Floor" needs at least two choices.' });
    expect(cleanFields([{ label: "Floor", kind: "choice", options: Array.from({ length: 9 }, (_, i) => `Choice ${i}`) }])).toEqual({ ok: false, error: '"Floor" holds 8 choices at most.' });
    expect(cleanFields(Array.from({ length: LEAD_FORM_MAX_FIELDS + 1 }, () => ({ label: "Why?", kind: "text" })))).toEqual({ ok: false, error: "A form holds 12 questions at most." });
  });

  it("reads stored questions and treats anything broken as an empty form", () => {
    expect(parseFields(JSON.stringify(fields))).toEqual(fields);
    expect(parseFields("not json")).toEqual([]);
    expect(parseFields(JSON.stringify([{ label: "", kind: "text" }]))).toEqual([]);
    expect(parseFields(null)).toEqual([]);
  });
});

describe("a renter's answers", () => {
  const good = { q1: "2027-01-15", q2: "$1,800", q3: "2", q4: "  Stone Oak ", q5: "Yes" };

  it("accepts a complete form and stores clean values", () => {
    expect(validateAnswers(fields, good)).toEqual({ ok: true, answers: { q1: "2027-01-15", q2: "1800", q3: "2", q4: "Stone Oak", q5: "Yes" } });
  });

  it("lets optional questions stay blank and drops anything the form does not ask", () => {
    expect(validateAnswers(fields, { q1: "2027-01-15", q2: "1800", q3: "Studio", q9: "sneaky", needs: "x" })).toEqual({ ok: true, answers: { q1: "2027-01-15", q2: "1800", q3: "Studio" } });
  });

  it("stops on the first problem and names the question", () => {
    expect(validateAnswers(fields, { ...good, q1: "" })).toEqual({ ok: false, error: "Please answer: When do you need to move in?", fieldId: "q1" });
    expect(validateAnswers(fields, { ...good, q1: "2027-02-30" })).toEqual({ ok: false, error: "Pick a date for: When do you need to move in?", fieldId: "q1" });
    expect(validateAnswers(fields, { ...good, q2: "a lot" })).toEqual({ ok: false, error: "Enter a dollar amount for: Monthly budget", fieldId: "q2" });
    expect(validateAnswers(fields, { ...good, q3: "5" })).toEqual({ ok: false, error: "Pick one of the choices for: How many bedrooms?", fieldId: "q3" });
    expect(validateAnswers(fields, { ...good, q5: "Maybe" })).toEqual({ ok: false, error: "Answer yes or no: Any pets?", fieldId: "q5" });
    expect(validateAnswers(fields, null)).toMatchObject({ ok: false, fieldId: "q1" });
    expect(validateAnswers(fields, { ...good, q1: 20270115 as unknown as string })).toMatchObject({ ok: false, fieldId: "q1" });
  });

  it("cuts a very long answer rather than refusing it", () => {
    const result = validateAnswers([fields[3]], { q4: "x".repeat(900) });
    expect(result.ok && result.answers.q4.length).toBe(500);
  });
});

describe("answers as the locator reads them", () => {
  it("shows money and dates the plain way", () => {
    expect(showAnswer({ kind: "budget" }, "1800")).toBe("$1,800");
    expect(showAnswer({ kind: "date" }, "2027-01-15")).toBe("Jan 15, 2027");
    expect(showAnswer({ kind: "text" }, "Stone Oak")).toBe("Stone Oak");
  });

  it("lists them in the form's order and skips blanks and the second-chance list", () => {
    const stored = parseAnswers(JSON.stringify({ q3: "2", q1: "2027-01-15", q2: "1800", q4: " ", needs: ["eviction"] }));
    expect(labeledAnswers(fields, stored)).toEqual([
      { label: "When do you need to move in?", answer: "Jan 15, 2027" },
      { label: "Monthly budget", answer: "$1,800" },
      { label: "How many bedrooms?", answer: "2" },
    ]);
    expect(parseAnswers("[1,2]")).toEqual({});
    expect(parseAnswers("oops")).toEqual({});
    expect(parseAnswers(null)).toEqual({});
  });

  it("writes them into the Follow Up Boss note under the form's title", () => {
    expect(answerLine({ label: "Any pets?", answer: "Yes" })).toBe("Any pets? Yes");
    expect(answerLine({ label: "Monthly budget", answer: "$1,800" })).toBe("Monthly budget: $1,800");
    const note = buildInquiryNote({ communityName: null, moveInDate: null, budget: null, beds: null, areas: null, message: null, secondChance: [], locatorName: "Trey Guess", via: "lead-form", formTitle: "Find your next apartment", formAnswers: labeledAnswers(fields, { q1: "2027-01-15", q2: "1800", q3: "2" }) });
    expect(note).toBe(["Apartment inquiry (Locator's lead form: Trey Guess)", "Form: Find your next apartment", "When do you need to move in? Jan 15, 2027", "Monthly budget: $1,800", "How many bedrooms? 2"].join("\n"));
    expect(note).not.toMatch(/commission|%/i);
  });
});

describe("links", () => {
  it("builds the form link and knows a form token", () => {
    const token = "ab".repeat(24);
    expect(formPath(token)).toBe(`/apartments/f/${token}`);
    expect(isFormToken(token)).toBe(true);
    expect(isFormToken("ab".repeat(23))).toBe(false);
    expect(isFormToken(`${"ab".repeat(23)}zz`)).toBe(false);
  });

  it("builds the search a locator pastes into their own website", () => {
    expect(embedPath("trey-guess")).toBe("/apartments?a=trey-guess&embed=1");
    expect(embedSnippet("https://lifestyledesignrealty.com/", "trey-guess")).toBe('<iframe src="https://lifestyledesignrealty.com/apartments?a=trey-guess&embed=1" title="Apartment search" loading="lazy" style="width:100%;height:900px;border:0;" allow="geolocation"></iframe>');
  });
});
