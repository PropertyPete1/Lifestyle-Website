/**
 * Looks at /apartments/agents in a test browser with made-up answers (no server, no database, no text sent).
 * Run: npx vite --port 5199 &  then  npx tsx scripts/apartments-agents-preview.mts <out dir>
 */
import { chromium } from "playwright";
import superjson from "superjson";
import { blankBrokerBilling, brokerBillingProblems, brokerBillingRefusals, brokerProfileProblems, cleanBrokerBilling, type BrokerBilling } from "../shared/apartmentsSubscription";
import { agentPageProblems } from "../shared/apartmentsAgentPage";

const out = process.argv[2] ?? ".";
const base = process.env.PREVIEW_URL ?? "http://localhost:5199";
const plan = { name: "Lifestyle Design Locators", priceLabel: "$19.99", every: "month", trialDays: 7, state: "Texas", termsText: "I hold an active Texas real estate license and I am signing up for my own use. I agree that Lifestyle Design Realty may check my license number against the Texas Real Estate Commission's public records, may text a sign-in code to the mobile number I entered, and may email me about once a month about this tool. I can unsubscribe from that email at any time. Message and data rates may apply." };
const blank = { brokerageName: "", brokerageLicense: "", brokerName: "", brokerPhone: "", brokerEmail: "", addressLine: "", cityLine: "" };
const account = (broker = blank, billing: BrokerBilling = blankBrokerBilling) => ({
  billing, billingProblems: brokerBillingProblems(billing),
  name: "Jo Rivers", firstName: "Jo", email: "jo@example.com", phoneDisplay: "(512) 555-0142", licenseNumber: "712345", broker, brokerProblems: [], status: "none",
  access: { open: false, reason: "not_subscribed", line: "Subscribe for $19.99 a month to open your office.", daysLeft: null }, plan: { priceLabel: "$19.99", every: "month", trialDays: 7 }, trialAvailable: true,
  license: { state: "active", verified: true, line: "License 712345 is active with the Texas Real Estate Commission." }, monthlyEmail: true,
  crm: { kind: "none", connected: false, last4: null }, memberSince: new Date().toISOString(),
  // Their own search link: the real rule says what is still needed. Not subscribed here, so it stays closed.
  page: { open: false, problems: agentPageProblems({ officeOpen: false, licenseVerified: true, brokerageComplete: brokerProfileProblems(broker).length === 0 }), url: null, embedCode: null },
});

const problems: string[] = [];
for (const width of [1440, 1024, 390]) {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
  const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  let signedIn = false;
  let broker = blank;
  let billing: BrokerBilling = blankBrokerBilling;
  let crm = { kind: "none", connected: false, last4: null as string | null };
  page.on("pageerror", (error) => problems.push(`${width}: ${error.message}`));
  await page.route("**/api/trpc/**", async (route) => {
    const url = new URL(route.request().url());
    const paths = url.pathname.replace(/^.*\/api\/trpc\//, "").split(",");
    const body = route.request().postData();
    const answers = paths.map((path) => {
      const ok = (data: unknown) => ({ result: { data: superjson.serialize(data) } });
      if (path === "apartments.subscriber.plan") return ok(plan);
      if (path === "apartments.subscriber.me") return ok(signedIn ? { signedIn: true, account: { ...account(broker, billing), crm }, paymentsOpen: width !== 1024, hasBilling: width === 1440 } : { signedIn: false, account: null, paymentsOpen: false, hasBilling: false });
      if (path === "apartments.subscriber.sendCode") return ok(body?.includes("no license") ? { ok: false, message: "x", problems: ["Add your Texas license number (digits only)."], goTo: null } : { ok: true, displayPhone: "(512) 555-0142" });
      if (path === "apartments.subscriber.checkCode") { signedIn = true; return ok({ ok: true, created: true, account: { ...account(broker, billing), crm } }); }
      if (path === "apartments.subscriber.saveBrokerage") { broker = { brokerageName: "Hill Country Homes & Very Long Brokerage Name Realty Group of Central Texas", brokerageLicense: "9001234", brokerName: "Dana Cole", brokerPhone: "512-555-0100", brokerEmail: "dana@hillcountryhomes.example", addressLine: "100 Main St, Suite 4", cityLine: "Austin, TX 78701" }; return ok({ ok: true, broker, brokerProblems: [] }); }
      if (path === "apartments.subscriber.saveBilling") {
        // The real rules decide: a refused line is not kept.
        const typed = (superjson.deserialize(JSON.parse(body ?? "{}")[0] ?? JSON.parse(body ?? "{}")) ?? {}) as BrokerBilling;
        const refused = brokerBillingRefusals(typed);
        if (refused.length) return ok({ ok: false, message: refused[0] });
        billing = cleanBrokerBilling(typed);
        return ok({ ok: true, billing, problems: brokerBillingProblems(billing) });
      }
      if (path === "apartments.subscriber.connectCrm") { if (body?.includes("bad")) return ok({ ok: false, message: "Follow Up Boss did not accept that key. Copy it again from Admin, API and paste the whole thing." }); crm = { kind: "follow_up_boss", connected: true, last4: "wxyz" }; return ok({ ok: true, last4: "wxyz" }); }
      if (path === "apartments.subscriber.disconnectCrm") { crm = { kind: "none", connected: false, last4: null }; return ok({ ok: true }); }
      if (path === "apartments.subscriber.stopMonthlyEmail") return ok({ ok: true });
      if (path === "apartments.subscriber.signOut") { signedIn = false; return ok({ ok: true }); }
      return { error: superjson.serialize({ message: "preview", code: -32004, data: { code: "NOT_FOUND", httpStatus: 404 } }) };
    });
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(url.searchParams.has("batch") ? answers : answers[0]) });
  });
  const overflow = async (label: string) => {
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (wide > 1) problems.push(`${width} ${label}: page is ${wide}px wider than the screen`);
    await page.screenshot({ path: `${out}/agents-${width}-${label}.png`, fullPage: true });
  };
  await page.goto(`${base}/apartments/agents`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-step="details"]');
  await overflow("signup");
  await page.fill("#ag-name", "Jo Rivers"); await page.fill("#ag-email", "jo@example.com"); await page.fill("#ag-phone", "512 555 0142"); await page.fill("#ag-license", "no license");
  await page.check('[data-terms="true"]');
  await page.click('button[type="submit"]');
  await page.waitForSelector("[data-problems]");
  await overflow("signup-problem");
  await page.fill("#ag-license", "712345");
  await page.click('button[type="submit"]');
  await page.waitForSelector('[data-step="code"]');
  await overflow("code");
  await page.fill("#ag-code", "123456");
  await page.click('button[type="submit"]');
  await page.waitForSelector('[data-my-brokerage="true"]');
  await overflow("account-empty");
  const keys = ["brokerageName", "brokerageLicense", "brokerName", "brokerPhone", "brokerEmail", "addressLine", "cityLine"];
  const typed = ["Hill Country Homes & Very Long Brokerage Name Realty Group of Central Texas", "9001234", "Dana Cole", "512-555-0100", "dana@hillcountryhomes.example", "100 Main St, Suite 4", "Austin, TX 78701"];
  for (let i = 0; i < keys.length; i += 1) await page.fill(`#br-${keys[i]}`, typed[i]);
  await page.click('[data-my-brokerage="true"] button[type="submit"]');
  await page.waitForSelector('[data-card-preview="true"]');
  await page.waitForTimeout(300);
  await overflow("account-filled");
  // How my brokerage is paid: an account number and a Social Security number are refused, then a clean save.
  await page.waitForSelector('[data-how-paid="missing"]');
  if (!(await page.locator('[data-how-paid-needed="true"]').count())) problems.push(`${width}: should say the way they are paid is still needed`);
  await page.check('input[name="pay-by"][value="check"]');
  await page.fill("#bp-legal", "Hill Country Homes Realty Group of Central Texas, LLC");
  await page.fill("#bp-tax", "123-45-6789");
  await page.fill("#bp-note", "Routing 111000025 account 000123456789");
  await page.waitForSelector("[data-how-paid] [data-problems]");
  if (await page.locator('[data-remit-preview="true"]').count()) problems.push(`${width}: the Remit To preview shows while a line is refused`);
  await overflow("how-paid-refused");
  await page.click('[data-how-paid] button[type="submit"]');
  await page.waitForTimeout(300);
  if (billing.payBy) problems.push(`${width}: a refused line was saved`);
  await page.fill("#bp-tax", "123456789");
  await page.fill("#bp-note", "Reference the invoice number in the memo.");
  await page.waitForSelector('[data-remit-preview="true"]');
  await page.click('[data-how-paid] button[type="submit"]');
  await page.waitForSelector('[data-how-paid="ready"]');
  const remit = await page.locator('[data-remit-preview="true"]').innerText();
  for (const must of ["Checks payable to Hill Country Homes Realty Group of Central Texas, LLC", "100 Main St, Suite 4, Austin, TX 78701", "EIN 12-3456789", "TX Brokerage License #9001234"]) if (!remit.includes(must)) problems.push(`${width} how paid: missing "${must}"`);
  if (/lifestyle|LDR|zelle|ACH/i.test(remit)) problems.push(`${width} how paid: our brokerage is in their Remit To`);
  await overflow("how-paid-saved");
  await page.fill("#crm-key", "bad-made-up-key-0000000000");
  await page.click('[data-my-crm] button[type="submit"]');
  await page.waitForSelector("[data-my-crm] [data-problems]");
  await overflow("crm-refused");
  await page.fill("#crm-key", "fka_madeUpKeyForTests0000000000wxyz");
  await page.click('[data-my-crm] button[type="submit"]');
  await page.waitForSelector('[data-my-crm="connected"]');
  await overflow("crm-connected");
  await page.click('[data-sign-out="true"]');
  await page.waitForSelector('[data-step="details"]');
  await page.click('[data-mode="signin"]');
  await overflow("signin");
  await browser.close();
}
console.log(problems.length ? `PROBLEMS\n${problems.join("\n")}` : "OK: no page errors, nothing wider than the screen");
