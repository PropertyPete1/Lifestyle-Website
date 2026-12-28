# Apartments: the finish (queue item 9)

Written Dec 25 2026 by the daily run. One place for everything between "all built" and "live":
what is already checked, what only the main chat can do, the one deploy, and every check that
needs the real site. Each line under "After the deploy" came from a "NOT checked" note in
`docs/apartments-build-queue.md`; nothing here is new work.

## Done in the build workspace (Dec 25 2026, branch `feat/apartments` at the commit that added this file)

- Type check clean. Build clean.
- Full test suite: everything passes except the three known unrelated failures
  (dealsSync.offerAutopublish date fixture, dealsPhotosPipeline OCR worker lifecycle, partnerPitch
  live key). One more Builder Deals test (the photo-queue "drains the queue" timing test) fails in
  most full runs on the two-core build machine and passes every time alone; apartment work did not
  touch its file.
- All seven test-browser walkthroughs pass at 1440, 1024 and 390 wide with made-up answers: no
  page errors, nothing wider than the screen. Run each with `npx vite --port 5199 &` then
  `PLAYWRIGHT_CHROMIUM_PATH=/opt/pw-browsers/chromium-1243/chrome-linux64/chrome npx tsx scripts/<name> <out dir>`:
  `apartments-team-preview.mts` (agent office), `apartments-agents-preview.mts` (outside agent
  sign-up and account), `apartments-office-preview.mts` (outside agent's office and documents),
  `apartments-license-preview.mts` (license states, owner's list, unsubscribe),
  `apartments-broker-notices-preview.mts` (their renter pages), `apartments-robot-preview.mts`
  (Robot tab, owner's robot settings), `apartments-sheet-preview.mts` (commission sheet section).
- `main` merges into the branch with no conflict (main is 5 commits ahead, all `status/site_stats.json`).
- Thirteen migrations wait: `drizzle/0030` to `0042`. All are additive (new tables, new columns, two
  enum lists made longer, unique indexes on new columns).

## Still to do before the deploy (main chat, not the daily run)

1. Screenshots of every screen for ChatGPT's eyes, renter page included (the walkthroughs above
   write them; the renter page uses the older `shoot2.mts` pattern in `docs/apartments-plan.md`).
2. ChatGPT visual check of every screen. Fix what it finds.
3. Peter's yes to deploy.

**Dec 25 2026, about 1:20 PM, main chat:** steps 1 and 2 are done. Every walkthrough plus the renter page was
shot again and looked at screen by screen (by Claude directly; ChatGPT was not used). Fixed and pushed:
the sign-up page now lists what an agent gets (the pay line shows only while the owner's pay switch is on;
`plan` returns `teamPay`); the lease card's go-back link reads "Undo: ..."; on a phone the document header
stacks so a long brokerage name wraps at its words, and the listing invoice columns no longer touch.
A pale active tab in a screenshot is the 200 ms colour fade caught mid-way, not a fault. Not built and not
in the queue: any CRM other than Follow Up Boss for outside agents (waiting on Peter's answer). Step 3 is open.

**Dec 25 2026, 2:14 PM: DEPLOYED.** Peter said yes ("If u recommend", 2:03 PM). main is at
`a3b3d4313415f1a045bf13f2e4f0681e16c67b31` (merge of `feat/apartments`). Manus task "Checkpoint and deploy
Lifestyle-Website at ffd9666" (manus.im/app/kVCzku5NitKpDDG08eO0lk) pulled it, applied 0030 to 0042 with
drizzle-kit migrate (six new tables; apartment_communities 4,996 rows before and after, deal_communities 980),
pnpm check clean, 527 tests in 26 files, build clean, one checkpoint, published. No code, env, billing or
automation change.

Checked on the live site from Peter's browser pane, about 2:20 PM: `/`, `/deals`, `/links`, `/apartments`,
`/apartments/team`, `/apartments/office`, `/apartments/admin` answer 200; `/apartments` shows 3,670
communities, the map paints and photos load; `/apartments/agents` shows the sign-up page with the new list;
`/apartments/team` (Peter's own session) shows all eight tabs and "128 communities with pay on file";
robots.txt still disallows /apartments and the home page has no link to it. Commission sheet,
"Check the sheet (changes nothing)": "It would read 4998 rows: pay set or changed at 1." The switch is
still OFF (Peter's to turn on). NOT done yet: the test lease into Follow Up Boss, the client name box,
anything Stripe, the Books tab (Steven's sign-in), the Robot tab on the live site.

## The one deploy (Manus; never from the daily run)

- Merge `feat/apartments` into `main`, have Manus pull main at that sha.
- `drizzle-kit migrate` (NOT generate). Thirteen migrations, 0030 to 0042.
- One checkpoint, publish. No code, env or hosting change in Manus. Never "Increase limit". Do not
  open the Legend Homes automation prompt in the Manus editor.
- No new setting is needed: every new feature is off, or closed, until Peter acts.
- `client/public/robots.txt` keeps disallowing /apartments. Remove that line only at public launch.
- Nothing links to /apartments, /apartments/agents, /apartments/office or /apartments/admin.

## After the deploy: checks that need the real site

In this order; each is a few minutes. Stop and report if one fails.

### Already-live pages still fine
- [ ] `/apartments` loads, the map paints (the map fix ships in this deploy), cards show.
- [ ] `/apartments/team`: sign in, the grid and dashboard show real rows; "Lifestyle Design Locators · Agent office".
- [ ] Builder Deals looks the same; the photo jobs -d to -g are gone from the scheduler; three remain.

### Commission sheet (item 8)
- [ ] `/apartments/admin`, "Commission sheet", **Check the sheet (changes nothing)**. Expect a row
      count near 5,300. "Google would not hand over the sheet" means sharing changed.
- [ ] If the counts look right, **Turn it on**. Look again the next morning after 5:30.

### Client name box (item 3)
- [ ] Type a real client's first letters on the apartment side and on the Builder Deals agent bar:
      faint suggestion, Enter fills, two same-name people show "ends 1234".

### Lease flow into Follow Up Boss (item 4)
- [ ] Books tab top line names the "Lease Applications" pipeline and no missing stage.
- [ ] ONE test lease with a test client: the deal lands in "Application Approved - Not moved in yet".
      Compare its fields (price, commission, projected close, agent) with how the existing deals fill
      them; change `dealBody` if they differ. Then remove the test deal by hand.
- [ ] The shape of GET /pipelines matched what the code reads (the test lease proves it).

### Outside agents' subscription (item 6) — needs Peter's Stripe account first
- [ ] Peter: make the Stripe account, paste TEST keys at `/apartments/admin`, add the webhook
      address shown there.
- [ ] Sign up at `/apartments/agents` with a real active license: a real code is texted; the license
      line says active. Sign up with a made-up number: refused. (If the host cannot reach
      data.texas.gov every sign-up lands on "Needs your OK".)
- [ ] Start the trial with Stripe's test card: the office opens within a few seconds of coming back.
- [ ] Paste a real Follow Up Boss key under My CRM: a good key connects, a bad one is refused.
- [ ] An outside agent's list, form, guest card, lease confirmation and both invoices show THEIR
      brokerage and nothing of ours. Print one to PDF.
- [ ] Switch to live Stripe keys only after all of the above.

### Monthly email (item 6, P4) — nothing sends until Peter approves the wording
- [ ] Peter reads and approves the two drafts in `docs/apartments-monthly-emails.md`.
- [ ] The five set-up steps in that file in Follow Up Boss, then turn the hand-off on.
- [ ] The "Not verified" list in that file (a tag set through the connection starts the automation,
      the tag list is replaced whole, the 4-a-day limit, who a new contact is assigned to).

### Texting robot (item 7) — practice only; no real text without Peter's own go
- [ ] Turn practice on; a made-up renter's conversation writes and reads back from the database
      (first run of the two robot tables, `shift`, `wipeReal`, the unique `mac_ref`).
- [ ] Make a key for the Mac, run the helper (`node -v` first): it shows the approved practice text.
- [ ] Peter's open hours save and the example line shows three times.

### Other
- [ ] Embed: "Copy search for my website" pasted into a real outside page (can the live host be framed?).
- [ ] The daily website reader still reads its ~107 sites (pace about 11 an hour).

## Needs Peter (and only Peter)

1. Yes to the one deploy.
2. A Stripe account and its two keys, pasted by him.
3. Approve the two monthly emails and do the five Follow Up Boss steps.
4. "Check the sheet", then "Turn it on".
5. His go before the first real text; whether each text waits for his tap at first; whether the
   robot should know his real calendar.
6. His go for the public link, menu entry and /links button.

## Calls made along the way that Peter or Steven may overrule

Each is one setting or a small change; they are listed where they were made in the queue file:
team leads see the Books tab; a lease that fell through cannot be cancelled yet; an outside agent's
IABS link is not required before sending a list; "Due on Receipt" on outside agents' invoices; a
name that does not match its license goes to Peter's list rather than being refused; the robot
takes only Peter's own form leads; a stop confirmation may go at any hour; the commission sheet
has to stay link-viewable; new complexes with an address go live at once.
