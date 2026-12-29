/**
 * Looks at the screens added with the license check and the monthly email, in a test browser with made-up
 * answers (no server, no database, nothing sent, no state records asked): the account page while a license
 * waits and when it is not active, the owner's "Needs your OK" list and email switch, and the unsubscribe page.
 * Run: npx vite --port 5199 &  then  npx tsx scripts/apartments-license-preview.mts <out dir>
 */
import { chromium } from "playwright";
import { agentPageProblems } from "../shared/apartmentsAgentPage";
import superjson from "superjson";

const out = process.argv[2] ?? ".";
const base = process.env.PREVIEW_URL ?? "http://localhost:5199";
const plan = { name: "Lifestyle Design Locators", priceLabel: "$19.99", every: "month", trialDays: 7, state: "Texas", termsText: "Terms." };
const blank = { brokerageName: "", brokerageLicense: "", brokerName: "", brokerPhone: "", brokerEmail: "", addressLine: "", cityLine: "" };
const LINES = {
  active: "License 712345 is active with the Texas Real Estate Commission.",
  review: "We are confirming license 712345 by hand. You will be able to start your free trial as soon as it is confirmed.",
  inactive: "Texas records show license 712345 is not active. Your trial or the pay numbers open again once it is.",
};
const account = (state: keyof typeof LINES, open: boolean, monthlyEmail: boolean) => ({
  name: "Jo Rivers", firstName: "Jo", email: "jo.rivers.with.a.long.address@hillcountryhomes.example", phoneDisplay: "(512) 555-0142", licenseNumber: "712345", broker: blank, brokerProblems: [], billing: { legalName: "", taxId: "", payBy: "", payNote: "" }, billingProblems: ["Pick how your brokerage is paid."], status: open ? "active" : "none",
  access: open ? { open: true, reason: "active", line: "Your subscription is on: $19.99 a month.", daysLeft: null } : { open: false, reason: "not_subscribed", line: "Subscribe for $19.99 a month to open your office.", daysLeft: null },
  plan: { priceLabel: "$19.99", every: "month", trialDays: 7 }, trialAvailable: !open, license: { state, verified: state === "active", line: LINES[state] }, monthlyEmail,
  crm: { kind: "none", connected: false, last4: null }, memberSince: new Date().toISOString(),
  page: { open: false, problems: agentPageProblems({ officeOpen: open, licenseVerified: state === "active", brokerageComplete: false }), url: null, embedCode: null },
});
const waiting = [
  { id: 1, name: "Jo Rivers", email: "jo@example.com", phoneDisplay: "(512) 555-0142", licenseNumber: "712345", state: "review", note: "The name is close to the one on the license, but not the same. On the license: JOANNA MARIE RIVERS. Status: Active. Expires 2028-01-31.", holderName: "JOANNA MARIE RIVERS", expiresOn: "2028-01-31", checkedAt: null, signedUpAt: new Date().toISOString(), subscription: "none" },
  { id: 2, name: "Maximiliano Fernandez-Villanueva de la Torre", email: "maximiliano.fernandez.villanueva@averylongbrokeragename-realty.example", phoneDisplay: "(210) 555-0188", licenseNumber: "698001", state: "inactive", note: "On the license: MAXIMILIANO FERNANDEZ VILLANUEVA. Status: Expired less than 6 months. Expires 2026-11-30.", holderName: "MAXIMILIANO FERNANDEZ VILLANUEVA", expiresOn: "2026-11-30", checkedAt: null, signedUpAt: new Date().toISOString(), subscription: "active" },
  { id: 3, name: "Sam Stone", email: "sam@example.com", phoneDisplay: "(512) 555-0171", licenseNumber: "655120", state: "review", note: "The state's records could not be reached when they signed up.", holderName: null, expiresOn: null, checkedAt: null, signedUpAt: new Date().toISOString(), subscription: "none" },
];

const problems: string[] = [];
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
for (const width of [1440, 1024, 390]) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  let me = account("review", false, true);
  let queue = [...waiting];
  let campaignOn = false;
  page.on("pageerror", (error) => problems.push(`${width}: ${error.message}`));
  page.on("dialog", (dialog) => void dialog.accept());
  await page.route("**/api/trpc/**", async (route) => {
    const url = new URL(route.request().url());
    const paths = url.pathname.replace(/^.*\/api\/trpc\//, "").split(",");
    const body = route.request().postData() ?? "";
    const answers = paths.map((path) => {
      const ok = (data: unknown) => ({ result: { data: superjson.serialize(data) } });
      if (path === "apartments.subscriber.plan") return ok(plan);
      if (path === "apartments.subscriber.me") return ok({ signedIn: true, account: me, paymentsOpen: true, hasBilling: me.access.open });
      if (path === "apartments.subscriber.stopMonthlyEmail") { me = { ...me, monthlyEmail: false }; return ok({ ok: true }); }
      if (path === "apartments.subscriber.unsubscribe") return ok({ ok: true, message: "Done. If that address was getting our monthly email, it has stopped for good." });
      if (path === "apartments.admin.billingKeys") return ok({ secretKey: "test ends abcd", webhookSecret: null, open: false, webhookPath: "/api/apartments/billing/webhook" });
      if (path === "apartments.admin.subscriberPay") return ok({ teamPay: true });
      if (path === "apartments.admin.licenseQueue") return ok({ source: "Texas Real Estate Commission, Broker and Sales Agent License Holder Information (data.texas.gov, dataset s7ft-44qi)", waiting: queue });
      if (path === "apartments.admin.decideLicense") { const id = Number(/"id":(\d+)/.exec(body)?.[1]); queue = queue.filter((item) => item.id !== id); return ok({ ok: true, state: /"approve":true/.test(body) ? "approved" : "declined" }); }
      if (path === "apartments.admin.campaign") return ok({ on: campaignOn, connected: true, counts: { signed_up: 2, trial: 4, subscriber: 11, ended: 3, unsubscribed: 1 }, standingTags: { signed_up: "Locator signed up", trial: "Locator trial", subscriber: "Locator subscriber", ended: "Locator ended", unsubscribed: "Locator unsubscribed" }, sendTags: { keep: "Locator email: keep subscribed", winback: "Locator email: win back" }, unsubscribePath: "/apartments/unsubscribe" });
      if (path === "apartments.admin.setCampaign") { campaignOn = !campaignOn; return ok({ on: campaignOn }); }
      return { error: superjson.serialize({ message: "preview", code: -32004, data: { code: "NOT_FOUND", httpStatus: 404 } }) };
    });
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(url.searchParams.has("batch") ? answers : answers[0]) });
  });
  const shot = async (label: string) => {
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (wide > 1) problems.push(`${width} ${label}: page is ${wide}px wider than the screen`);
    await page.screenshot({ path: `${out}/license-${width}-${label}.png`, fullPage: true });
  };
  const expectThat = (ok: boolean, label: string) => { if (!ok) problems.push(`${width}: ${label}`); };

  // The account while the license waits: the line says so and the trial button is off.
  await page.goto(`${base}/apartments/agents`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-license="review"]');
  expectThat(await page.isDisabled("[data-subscribe]"), "the trial button should be off while the license waits");
  await shot("account-waiting");
  // Stop the monthly email from the account page.
  await page.click('[data-stop-email="true"]');
  await page.waitForSelector('[data-monthly-email="off"]');
  // Active: the button is on.
  me = account("active", false, true);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-license="active"]');
  expectThat(!(await page.isDisabled("[data-subscribe]")), "the trial button should be on for an active license");
  await shot("account-active");
  // An open office whose license went inactive: told plainly.
  me = account("inactive", true, true);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-license="inactive"]');
  await shot("account-inactive-open");

  // The owner's page: the list, an approval, the email switch.
  await page.goto(`${base}/apartments/admin`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-license-queue="3"]');
  await page.waitForSelector('[data-campaign="off"]');
  await shot("owner");
  await page.click('[data-license-approve="true"]');
  await page.waitForSelector('[data-license-queue="2"]');
  await page.click('[data-campaign-toggle="true"]');
  await page.waitForSelector('[data-campaign="on"]');
  await shot("owner-after");

  // Unsubscribe: typed address, then the one-tap link.
  await page.goto(`${base}/apartments/unsubscribe`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-apartments-unsubscribe="ask"]');
  await shot("unsubscribe");
  await page.fill("#un-email", "jo@example.com");
  await page.click('button[type="submit"]');
  await page.waitForSelector('[data-apartments-unsubscribe="done"]');
  await shot("unsubscribe-done");
  await page.goto(`${base}/apartments/unsubscribe?t=abcDEF123456_-abcDEF123456_-abcd`, { waitUntil: "networkidle" });
  expectThat((await page.locator("#un-email").count()) === 0, "the one-tap link should not ask for an address");
  await page.click('button[type="submit"]');
  await page.waitForSelector('[data-apartments-unsubscribe="done"]');
  await page.close();
}
await browser.close();
console.log(problems.length ? `PROBLEMS\n${problems.join("\n")}` : "OK: no page errors, nothing wider than the screen");
process.exit(problems.length ? 1 : 0);
