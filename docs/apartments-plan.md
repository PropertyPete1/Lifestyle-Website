# Apartments: build plan

Branch: `feat/apartments`. Started Dec 21, 2026. Nothing here is deployed.
Deploying needs Peter's yes (Manus is used for deploy only).

## What Peter asked for (his decisions, Dec 21 2026)

- An apartment search for Lifestyle Design Realty built on the Builder Deals
  bones: same map, colors and cards, apartments instead of new homes.
- Two sides. Renters see apartments and photos and can inquire. Locators see
  everything, including what each community pays. Renters never see
  commissions.
- Every locator gets a personal apartment link, shown top right like the agent
  link on Builder Deals, to post on their socials. An inquiry that comes in
  through a locator's link lands with that locator.
- The LDR Leasing Tools (guest card, lease confirmation, apartment invoice,
  lease listing invoice; Steven's file, `docs/assets/apartments/` copy to be
  added) live on the locator side, phone first: big buttons, a few taps, send.
  Opened from an apartment they arrive prefilled with the community, the
  leasing contact, the commission and the locator's own name, email and phone.
- Client type-ahead from Follow Up Boss in those tools: type "Ja", pick Jane
  Doe, her name, email and phone fill in. A locator's search shows only their
  own clients. Team leads (Trey) see everyone's.
- A lead form builder: each agent makes their own lead form and link inside
  the site.
- Search with a map, client records, lists a locator can send to a client.
- A filter that stands out for renters who need second-chance options (low
  income, broken lease, eviction).
- Every photo of each community on the site and in the list an agent sends.
- Goes on `/links` only once real apartments are in it and Peter has looked.
- Free movers offer (two hours, communities paying 100% or more) is a selling
  point to surface on qualifying communities.

## Data: what is and is not allowed

- NOT from Smart Apartment Data. Their Terms of Service bar automated
  scraping without written consent, bar copying for anything but personal
  use, and bar access by anyone building a competing product, with a
  per-violation charge. No pull, no walkthrough of the logged-in app, no reuse
  of their wording, design or photos. Peter was told Dec 21 2026.
- Communities and photos: each community's own public website, the same way
  Builder Deals reads builder sites. Seed list of communities still to be
  sourced (ask Trey for his list; open map data is a fallback for names and
  addresses).
- Commissions: entered and edited in the app by Trey and the locators. Every
  commission carries who set it and when. Nothing is quoted from an
  unconfirmed number.

- Dec 21 2026, 6:40 PM: Peter said to copy Smart's commissions to get
  started, with Trey updating them on our site by hand every day after.
  Not done, for the reason above. The start comes from Trey instead: he has
  already called the complexes, so his numbers are the source. He needs a
  bulk-load screen (paste rows or upload a sheet: community, percent, flat
  bonus, notes) plus fast one-tap daily edits from his phone.

- Dec 21 2026, 6:51 PM, Peter: "The whole point of this is so you have every
  apartment complex that pays commission." Rule that follows: a community is
  shown (to renters and in a locator's default search) only once its pay is on
  file. Communities without pay stay drafts. The list of who pays comes from
  Trey's own calls.
- Dec 21 2026, 6:46-6:50 PM, Peter: copy every feature Smart has. Features
  yes, built in our own code and our own look. Not done: going back into the
  logged-in app, reusing its design or its data.

- Dec 21 2026, 6:58-7:07 PM, Peter: a second Claude chat ("Commission
  spreadsheet from Smart Apartment Data") is making a Google Sheet of
  apartment complexes and emailing it to Trey. Peter's words there: "email it
  to Trey it should be automatically updated, and we can see it automatically
  once he updates it. Edit gets updated automatically on the site." As of
  7:03 PM that chat had checked Smart's terms and was listing complexes from
  OpenStreetMap for SA, Austin, DFW and Houston, not from Smart. So the sheet
  is the place Trey types pay, and the site reads it.
  Site side (to build): a keyed import door, POST /api/apartments/commissions
  with the sheet as CSV text, same parser as the paste box
  (parseBulkCommissions), same pattern as /api/deals/import (only the key's
  SHA-256 stored). A daily Claude scheduled task reads the sheet through the
  Drive connector and posts it. The sheet stays private; no paid API. Read
  the sheet's real header row once it exists and add any missing column
  names to HEADER_ALIASES rather than asking anyone to rename columns.

- Dec 21 2026, 7:08 PM, Trey by text, relayed by Peter ("he recommends
  having all apartments on it anyways"): "I would honestly keep them all
  available, a common thing I see on Reddit about these other locator places
  is that they don't have 'access to all complexes'. I don't want that optic.
  If anything make it rank from highest to lowest rated via google ratings."
  THIS REPLACES the 6:51 PM rule. Renters see every live complex, paying or
  not. Pay stays locator-only; the locator's default list is still sorted by
  pay and flags "no pay on file" so they can steer the client.
  Google ratings: not built yet. Needs Google's Places data (a Google key,
  a cost per lookup, and Google's rules on showing and storing ratings).
  Check the current price and rules before adding rating columns; until then
  renters' default order is photos first, then name.

- Dec 21 2026, 7:13 PM, Peter: "the ones that are paying are the only ones
  where the client can get her incentives, which is free movers or free
  cleaning, but we just remember this for once we get everything built
  because you're really not gonna figure out who's paying or not until you
  get the commissions from Trey spreadsheet." So: client incentives (free
  movers, free cleaning) only at complexes that pay. Build it after Trey's
  commissions are loaded. Already in code: freeMovers flag at 100% and up,
  locator-only. ANSWERED 7:20 PM ("Same things"): free cleaning uses the
  same cutoff as free movers, 100% and up. Still OPEN: is an
  "incentive available" badge shown to renters (it tells them which
  complexes pay) or only said by the locator?

- Dec 21 2026, 7:17 PM: the other chat emailed Trey. Checked at 7:21 PM:
  from peter@lifestyledesignrealty.com to treyguessrealtor@gmail.com and
  treyguess@guessrealtygroup.com, subject "Apartment commissions sheet for
  you to fill in". Sheet "Apartment Commissions - LDR", Drive id
  1RkNbuU_7Hp6kLsnTouQGS-u-8UvsR8dBOqyMbhDoIkk, owner Peter, Trey editor on
  his Gmail, private. Tab "Commissions", row 1 headers, about 4,905
  complexes from OpenStreetMap (show "© OpenStreetMap contributors" where
  the list is used; check the ODbL terms before launch). Columns: Metro,
  Complex, Pays locators? (Yes/No/Call back), Commission %, Flat fee $,
  Bonus / special, Contact name, Contact phone / email, Date confirmed,
  Confirmed by, Notes, Address, City, ZIP, Office phone, Website, Map,
  Complex ID. Commission % is a fraction there (1 = 100%).
  TO DO in the parser: read these exact headers (Metro, Pays locators,
  Flat fee $, Bonus / special, Contact phone / email, Date confirmed,
  Confirmed by, Complex ID), match on Complex ID first, store "pays
  locators" and "date confirmed", flag pay confirmed over 30 days ago.
  Not in the sheet: second-chance columns (broken lease, eviction, low
  credit, income-restricted). Told Peter.
  The other chat also wrote a prompt for this build. Where it differs from
  what Peter and Trey said later, the later word wins: it says show only
  complexes marked Yes; Trey at 7:08 PM said show them all.

- Dec 21 2026, 7:21 PM, Peter said "Sure" to adding second-chance columns
  to Trey's sheet (the rest of that message was cut off: "Sure maximum is",
  asked what it was). He connected the Google Sheets connector. Done 7:33 PM:
  four yellow Yes/No columns after Notes on the Commissions tab (Broken
  lease OK?, Past eviction OK?, Low credit OK?, Income-restricted?), a line
  about them on the How to use tab, checked: filter, Map links, Complex IDs
  and the progress counts all intact. The site's parser reads them. The Map
  column's link holds each complex's coordinates (…query=lat,lng): the
  daily sheet task should send them as lat / lng columns.
- Dec 21 2026, 7:27 PM, Peter asked again for a look inside Smart "as
  reference", not to copy. Answer: still not going in (their terms name
  automated agents). Offered instead: he screenshots the two or three
  screens he likes and sends them; used only to understand what goes in
  each box and in what order, built in our look. His example, the move-in
  special shown in a box on the card ("10 weeks free"), is already on every
  card.

## Feature checklist (locator tools as a category)

From Peter's own description plus what locator software publicly advertises:

- Search by floor plan, size, rent and amenities, on a map. (step 3)
- Send a client a list; get told which ones they liked. (step 4: add a
  "love it" button on the sent list and notify the locator)
- Sort and filter by what pays the most. (step 4)
- Pay shown on the locator's card, with who confirmed it and when. (step 4)
- Check the lease and the commission before invoicing. (step 5: lease
  confirmation feeds the invoice, amount worked out from the confirmed rent)
- Locator notes on each community: how fast it pays, how the office treats
  clients. Team-only. (step 4)
- Each locator's own link, and a search they can embed on their own site.
  (step 4, step 6)
- Lead form builder. (step 6)
- "Near me" on a phone. (step 3)
- Guest card, lease confirmation, two invoices, with the FUB client
  type-ahead. (step 5)
- Second-chance filter. (step 3)
- Free movers flag at 100% and up. (step 4)

- Six second-chance options (eviction, broken lease, felony, misdemeanor,
  foreclosure, bankruptcy) plus low credit and income-restricted. (done,
  Dec 21 evening)
- Two pay numbers per community: send and escort, plus bonus. (done,
  Dec 21 evening)

## Dec 21 2026, 7:27-7:40 PM: Peter's screenshots of Smart

- 7:27 PM, Peter asked me to look at Smart "as reference... We're not going
  to copy them". I did not go into Smart (their terms name automated
  agents). I offered that he send his own screenshots, used only to
  understand what goes where.
- 7:36 PM, Peter sent 20 photos of Smart screens and asked: "if you can
  update the Austin one with all the data and the spreadsheet with all this
  data, let me know and I'll get San Antonio for you".
- Answer given: yes to understanding the layout and building our own
  version of it; no to loading the commissions, specials, names or any
  other numbers from the photos into the sheet or the site. That is Smart's
  data going into a tool built to replace them, the same as a pull. Told
  him not to spend time on San Antonio for that.
- 7:37 PM, Peter: "I just gave you the information from my stuff that I pay
  for and you're refusing to help me out". Answer held. What he and Trey
  type into their own sheet is their call; I do not do it for them from
  Smart. Pointed him at Smart's own embeddable search (their marketing says
  subscribers can embed a search on their own website for leads); if his
  plan includes it, that is the allowed way to show Smart's list on our
  renter page, and I can wire it in.
- Nothing from the photos was entered anywhere. The sheet still shows all
  4,905 complexes as "Not checked yet".

What the photos changed in our build (our own layout and code):

- Second chance is six separate options, not one: eviction, broken lease,
  felony, foreclosure, misdemeanor, bankruptcy. We keep low credit and
  income-restricted too. Renter panel, locator filter, community form,
  inquiry note and sheet columns all carry the eight.
- Pay has two percents: send (locator refers the client) and escort
  (locator goes with them), plus a bonus. New column
  `commission_escort_percent` on communities and history; "Escort %" column
  in Trey's sheet right after "Commission %"; pay sheet has both boxes;
  label reads "100% send / 125% escort".
- Free movers or cleaning: decided by the send percent when it is on file,
  by the escort percent only when there is no send percent. Default chosen
  to be safe (never promise the incentive on escort-only pay by mistake).
  Open question for Peter below.
- Still to build from the photos: a dense table view for locators on a wide
  screen (name, management, special, area, built, beds, rent, send, escort,
  bonus) with select then Send; a fuller community page (policies, deposits,
  fees, office hours, floor plans with units and move-in dates); search that
  starts with "pick a client" or "just looking"; pets filters (count,
  weight, breed limits); "available by" date; "only show communities that
  pay" switch (we have paying / all already).

Trey's sheet, as edited Dec 21 7:33-7:38 PM and read back at 7:39 PM:
Metro, Complex, Pays locators?, Commission %, Escort %, Flat fee $, Bonus /
special, Contact name, Contact phone / email, Date confirmed, Confirmed by,
Notes, Broken lease OK?, Past eviction OK?, Low credit OK?,
Income-restricted?, Felony OK?, Misdemeanor OK?, Foreclosure OK?, Bankruptcy
OK?, Address, City, ZIP, Office phone, Website, Map, Complex ID. Filter
covers all 27 columns; the eight Yes/No columns have dropdowns; progress
counts unchanged (4,905 not checked).

## Step 5 done (Dec 21 2026, evening): leasing tools

Steven's LDR Leasing Tools are now the "Tools" tab on `/apartments/team`,
built for a phone, plus a "Guest card" button on every community card that
opens the guest card with that community filled in.

- Four tools, same fields and same wording as Steven's file: Guest Card,
  Lease Confirmation, Apartment Invoice, Lease Listing Invoice. The wording
  lives in `shared/apartmentsLeasing.ts` (`LDR_LEASING`), one place to edit.
- The locator's name, email and mobile fill in from their team sign-in.
  The client comes from Follow Up Boss by typing two letters (same picker as
  the lists). Picking a community fills its name, leasing contact and email,
  management company, address, and the commission percent and basis from the
  pay on file (escort percent with one tick when it differs).
- Lease confirmation: blank fields print as fill-in lines for the leasing
  office, as in Steven's. "Calc" works out the dollars from the percent; a
  mismatch between percent and dollars is flagged. "Invoice it" carries
  everything into the apartment invoice.
- Apartment invoice: number is generated per locator (LDR-TG-0001, counting
  up from that locator's last one; a number already used is refused).
  Steven's three stops are kept: Steven notified when it is the first
  invoice to a community, lease confirmation in the FUB deal room, and the
  accuracy tick. Email stays locked until they are done.
- Lease listing invoice: QuickBooks layout as in Steven's; its number is
  typed in (it follows QuickBooks, not our counter).
- Sending: "Email" opens the phone's mail app with the leasing office's
  address, a subject and the document typed into the body. "Save PDF" prints
  just the document (Steven's tool also prints to PDF to email). "Copy text"
  for anything else. No email is sent from our server: that needs Peter's
  say first.
- Every document saves when it is emailed, printed or copied
  (`apartment_leasing_docs`), and reopens from the "Saved" list. A locator
  sees their own; a team lead sees everyone's.
- Not done: sending from the server with the PDF attached (needs Peter's
  yes and a sending address); writing the guest card or invoice back to the
  client's Follow Up Boss record as a note.

## Step 6 done (Dec 21 2026, night): lead forms, website search, table view

- Lead form builder: "Forms" tab on `/apartments/team`. A locator sets a
  title, one line under it, and up to 12 of their own questions (short
  answer, pick one, yes or no, date, dollar amount; each can be "must
  answer"). A new form starts with five common questions. Each form has its
  own link, `/apartments/f/<token>`, with counts of opened and filled in, and
  can be paused and turned back on. A team lead sees everyone's forms and
  can pause any; only the owner edits.
- The form page is built for a phone. Name, mobile, email (optional) and
  the consent tick are always on it. A paused form, a deleted one or a bad
  link shows "This form is closed" with a way on to the apartments.
- A filled-in form lands in `apartment_inquiries` under the form's owner and
  goes to Follow Up Boss assigned to them, tagged "Apartment Search". The
  answers are checked against the form's own questions on the server
  (unknown keys dropped, required ones enforced), shown on the Leads tab
  under the form's title, and written into the Follow Up Boss note.
- Search for the locator's own website: "Copy search for my website" beside
  their link copies an iframe of `/apartments?a=<their name>&embed=1`. In
  that mode our header is hidden. The footer stays on purpose: it carries
  the IABS and Consumer Protection Notice links and the fair housing line.
  Not checked: whether the live host lets the page be framed by another
  site. Test after deploy with a real outside page.
- Table view on wide screens (from the screenshot takeaways, our own
  layout): Cards / Table switch on the Communities tab from laptop width up.
  One row per community with management, special, area, built, beds, rent,
  send, escort, bonus, a tick to pick (feeds the same "Send N to a client"
  bar) and Pay / Guest card buttons. Phones keep the cards.
- Not built: "start with a client or just looking". Picking communities
  first and the client at send time already covers "just looking"; say if
  the client should be picked first.
- Small fixes found by a stricter width check in the walkthroughs: form
  cards ran off a phone screen (fixed), the document header in the leasing
  preview ran 12 px wide (fixed), problems in the form builder now show
  above the Save button instead of a toast that sat on top of it.

## Step 7 done (Dec 21 2026, night): website reader, sync write-up, ratings and map-data checks

### Reading a community's own website

- "Refresh from website" on a saved community's edit sheet. It reads the
  community's own public site (home page plus at most three more: floor
  plans, gallery, specials), takes floor plans (name, beds, baths, size,
  rent, move-in date when stated), the current special in the site's own
  words, and photos. It runs in the background and the sheet shows what it
  found. Pay, contacts and second-chance answers are never touched.
- Manners: our bot is named in the user agent, robots.txt is read first and
  obeyed (a site that says no gets nothing taken; a broken robots file is
  treated as no), one site at a time with a pause between pages, a
  community is not re-read within 6 hours, two visits at most run at once.
- Safety: https only, no logins or odd ports, every host name is resolved
  and refused if it points at a private or loopback address, redirects are
  followed by hand and only inside the same site, pages capped at 2 MB and
  photos at 12 MB.
- Photos: copied into our own storage and only ever served from there. The
  whole picture is kept, never cropped; at least 800 x 450; no strips or
  slivers; logos, icons, maps, floor plan drawings, staff photos and
  thumbnails are left out; exterior first, then amenities, then interiors;
  16 per community.
- Not built the Builder Deals way on purpose: Deals has a hand-written
  adapter and an approved image host list per builder (about 30 builders).
  That does not stretch to thousands of apartment sites, so this is one
  general reader with the safety checks above. It reuses the storage path
  and the photo route; it does not run Deals' logo-hiding step.
- Admin batch (`apartments.admin.refreshWebsites`, 5 at a time, 25 at most):
  only communities marked "Pays locators? Yes" that have a website. Kept to
  communities we have a referral relationship with on purpose.
- Tested on made-up pages only. The workspace cannot reach outside sites,
  so it has never read a real community site. Expect some sites to give
  little (sites built entirely in scripts show nothing to a plain reader).
- A point for Peter, not a lawyer's view: a community's photos belong to
  the community or its photographer. Locators showing a community's own
  marketing photos to send it renters is normal practice, but it is their
  material. The sheet tells locators to use this only for communities we
  work with and to pause one if its office asks. Worth one line in the
  referral paperwork or an OK from the big management companies.

### Daily sheet sync

Written up in `docs/apartments-sheet-sync.md`. Not created. Needs the deploy
yes, an import key made in admin, and a time of day.

### Trey's ask: rank by Google rating (checked Dec 21 2026, not built)

- The rating comes from Google's Places API. Looking a place up by name to
  get its id is free and the id may be kept. The rating itself is in the
  "Place Details Enterprise" price group: 1,000 calls a month free, then
  $20 per 1,000 at the first tier.
- One pass over 4,905 complexes is about $78 ((4,905 - 1,000) x $0.02).
- The blocker is the rules, not the price: Google's Places policy says its
  content must not be pre-fetched, cached or stored, with the place id as
  the exception. Sorting 4,905 complexes by rating means holding all 4,905
  ratings, which is exactly what that forbids. Any rating shown also needs
  Google's logo credit.
- What is allowed: show the live Google rating on the one community a
  renter has open, fetched at that moment (one call per view, inside the
  free 1,000 a month to start).
- Recommendation: do not rank the list by Google rating. Rank by something
  we own (pay for locators already; for renters: has a special, newest
  price check, or a simple locator score Trey's team fills in) and, if Peter
  wants it, show the live Google rating on the open community. Needs a
  Google Maps key with billing and Peter's yes; nothing was built that calls
  a paid API.

### OpenStreetMap data (the 4,905 complexes)

- The names, addresses and map points in Trey's sheet came from
  OpenStreetMap, which is under the Open Database License (ODbL).
- Credit: required wherever the public sees the data. Added to the renter
  page footer: "Apartment locations © OpenStreetMap contributors, available
  under the Open Database License", linked to their copyright page. It also
  shows in the embedded search because the footer stays there.
- Share-alike: applies to the OpenStreetMap part if we publish it changed
  (corrected names, addresses, points). If someone asks, that part has to be
  offered under the same license. Our own columns (pay, contacts, specials,
  second-chance answers) are our data kept beside it and are not published;
  pay never leaves the team. Low risk, but it is a real condition. Not a
  lawyer's view.

## Build order

1. Schema and migration: apartment communities, floor plans, photos,
   commission history, inquiries, locator lead forms. Reuse
   `deal_team_allowlist` for who is a locator and add a team-lead flag.
2. Server router with tests: public catalog (no commission fields, enforced
   by type and by test), locator catalog, commission edit, inquiry to Follow
   Up Boss assigned to the link's locator, FUB people search scoped by
   locator or team lead.
3. `/apartments` page: map and cards, filters (city, beds, price, second
   chance), community detail with all photos, inquire form.
4. Locator view `/apartments/team`: commissions, personal link, clients and
   sent lists.
5. Leasing tools: phone-first guest card and lease confirmation with
   prefill and the FUB type-ahead, then the two invoices.
6. Lead form builder.
7. Importer for public community sites, with the same photo rules as Builder
   Deals (whole building in frame, exterior first).

## Open questions for Peter

- Does Trey keep his commission list anywhere (sheet, notes) to seed from?
- Which markets first: San Antonio and Austin only?
- Who besides Trey is a team lead?
- Free movers or cleaning with two pay numbers: send percent decides (escort
  only when no send percent is on file). Right, or should escort at 100%+
  count too?
- Does his Smart plan include their embeddable search for his own website?
- Deploy the apartments branch (through Manus)? Nothing is live until then.
- Daily sheet sync: yes, and what time? (docs/apartments-sheet-sync.md)
- Google rating: skip ranking by it (their rules forbid storing ratings) and
  show it live on the open community instead?
- Photos from community websites: only for communities we work with. OK?

## Dec 23 2026: renter perk, daily floor plan check, list layout

Peter's decisions today (his words in quotes):

- Renters see the incentive: "on the website on customer end they see free movers or cleaning service
  for all apartments 100% or more plus we show the apartment special in it". This answers the open
  question above (badge shown to renters: yes).
- Say how big it is, in small words: "make sure the movers say small somewhere so we don't piss people
  off that we just do 2 hours worth of movers covered or a cleaning service 2 hours worth and inquire
  to learn more". On the page: badge "Free movers or cleaning", and under it in small type "2 hours of
  movers or a 2-hour cleaning, covered when you lease here through us. Ask to learn more."
- "ill update commissions monthly". The 30-day stale flag on pay already matches that.
- "ur in charge of making a system to make sure what floorplans are available or taken daily".
- "use apartments.com as reference on how to make the customer side". Used for layout only (map beside
  the list, a price per bedroom count on each card, floor plans by bedroom with openings). No wording,
  photo or listing is taken from it; everything shown comes from the community's own site or from us.
- Sheet: Trey's two addresses were removed and link viewing turned off (only Peter has access now).
  A "Ranked" tab sorts the Commissions tab by pay on its own. A "SA • Lease Pay" tab was added by
  another tool; its header says "Source: Smart Apartment Data screenshots". It is not loaded into the
  site and is not read by the sync (the sync reads the Commissions tab only).
- Asked for next (not built, needs a design he agrees to): an "apartment locating robot" that texts
  renters from his cell number, sends lists, answers promptly, and tells him when a community is
  escort-only so he meets the client.

Built today (branch feat/apartments, not deployed):

- `moveInPerk` on what a renter receives: yes or no, by the same rule as the locator's free movers flag
  (send percent 100 or more; escort percent only when no send percent is on file; never on a flat fee
  alone; never where the community is marked as not paying). The pay itself still never leaves the
  server; apartmentsPrivacy.test.ts checks that.
- Each list card now carries a summary of the floor plans without the plans themselves: lowest rent per
  bedroom count (`rentByBeds`), how many plans the site says are open (`openPlans`), and the day they
  were last read (`plansCheckedOn`, Central time).
- The website reader now takes openings: units open, a move-in date, "available now", and none open
  (waitlist, sold out, not available), from schema.org offers and from plain lines. The same plan seen
  on two pages is merged, so the floor plans page fills in what the home page lacked.
- Daily check: scheduler job `apartments-site-check`, every 5 minutes from 3 AM to 9 PM Central, 20 s
  of reading per call (`refreshDueApartmentSites`). Each paying community with a website is read once
  a day, least recently read first; a community is claimed before its site is opened, so overlapping
  calls never read the same site; a failed site waits for the next day. About 150 communities take
  about six hours of calls.
- Renter page: on wide screens the map stays on the left and the list scrolls on the right; on a phone
  the List / Map switch stays. Cards show prices by bedroom count, the special, the perk with its small
  print, open floor plans and the second-chance chips. Two new filters: "Free movers or cleaning" and
  "Has a special". The community view has a summary strip, floor plan tabs by bedroom count with each
  plan's opening, the day the plans were checked, and the Ask button pinned at the bottom.

Not verified:

- The reader has still never read a real community site (this workspace cannot reach outside sites).
  The first real run is after the deploy. Sites that draw their floor plans with scripts will give
  little or nothing.
- The map in the split layout was not seen with a real map (the preview blocks Google Maps).
- One Builder Deals test fails with or without these changes (dealsSync.offerAutopublish: a fixture
  with a December 15 close-by date, which has now passed).

- Dec 23 2026, 1:15 PM: Peter asked for a new link to the sheet. It was copied to a new file (id `1RkNbuU_7Hp6kLsnTouQGS-u-8UvsR8dBOqyMbhDoIkk`, anyone with the link can view, Peter owns it). The old file (`1EsBaM9Z3t6q...`) is renamed "OLD - do not use", link viewing off, only Peter can open it. The sync reads the new file.

## Dec 23 2026, afternoon: launched

- Peter said launch ("get it launched", then "Yeah"). main is at 8034777 (merge of feat/apartments).
  Manus pulled it, applied drizzle/0029_apartments.sql with drizzle-kit migrate (10 apartment_ tables,
  deal_communities kept its 980 rows), 153 focused tests and the build passed, checkpoint saved and
  published. /apartments and /apartments/team answer on lifestyledesignrealty.com.
- Loaded the sheet's Commissions tab once through the locator page's bulk load (Peter's session, 10
  batches of 500, confirmed: false, makeLive: true): 4,996 created, 2 merged, no errors. Renters see
  3,670 communities; 85 carry the free movers or cleaning badge. Names are hidden (reveal "hidden").
- What Peter put in the Commissions tab (150 San Antonio rows with pay, 145 Yes, 5 Call back, "Date
  confirmed" and "Confirmed by" blank) is his entry; the "SA • Lease Pay" tab was not read.
- Fixes made in the page before sending, not in the server: line breaks inside Notes were flattened
  (the server's reader splits rows on line breaks, so a quoted multi-line cell breaks it), and the
  "Bonus / special" cell was split: "$N locator bonus" stays as the bonus, the rest went to Notes as
  "Special: ...". Without that, a cell like "2 months free ... $500 gift card" is read as a $2 bonus.
  Both are server bugs to fix before the next sheet load (parseBulkCommissions).
- Sheet: Lat and Lng columns (AB, AC) were added to the Commissions tab; they read the coordinates out
  of the Map link. Only the 601 original San Antonio rows have coordinates.
- Not done: the daily sheet sync task and its import key (needs Peter's yes); websites for the 93 new
  San Antonio rows (no website means no floor plans, photos or special from the daily check); the
  renters' default order does not yet put badge communities first.
- Not verified: the map on the live page (it fell back to "not available" in the automated browser,
  which may not paint map tiles); the daily site check's first real run.
- Manus shows "monthly hosting spending limit has been reached" on the project. Peter asked on Dec 23
  to be conservative with Manus and to turn off what is not needed. Not audited yet. Known load: seven
  photo-queue scheduler jobs added Oct 24 for the onboarding backlog (a call about every 15 seconds),
  the catalog job every 2 minutes, and now the apartments job every 5 minutes.
- Asked for, not built: $19.99 a month subscription for agents outside the brokerage, with their own
  broker details on the guest card; the texting robot.

## Dec 23 2026, 1:55 PM: Peter's direction for the agent side (said by voice)

- The agent side should feel like an office, not a shopping site: "This is my database. This is my
  office. This is my clients." Name at the top: Lifestyle Design Locators ("that's our domain").
- Agents open on a dashboard and a dense grid ("how the spreadsheet looks"), one row per complex, pay
  in columns, highest pay first. A box on the left of each row to tick; ticked complexes go into a list
  ("shopping cart") that they send to whoever they want. Renters keep the apartments.com-style cards.
- Subscription based for outside agents; "make it look good".
- Connect to CRMs, Follow Up Boss and the other big ones agents use, so their leads are already there
  and nobody types leads in.
- Client name box: as they type, the best match shows as a faint suggestion only ("placeholder
  autofills"). Nothing is filled in until they press Enter. With several people of the same name it
  must never fill the wrong person so that they have to delete it.
- Already built that this builds on: Cards / Table switch with a tick per row feeding "Send N to a
  client", client lists, Follow Up Boss type-ahead (ClientPicker). To do: make the grid the home
  screen with a dashboard above it, the Lifestyle Design Locators title, the faint-suggestion and
  Enter behavior, a per-subscriber CRM connection (each subscriber enters their own key), billing.
- Our own layout and look (ivory and gold). Nothing taken from Smart Apartment Data.

- Dec 23 2026, 1:55 PM (voice): "The builder site should work like this too. That's a good feature." Builder Deals agent side gets the same client name box (faint suggestion, Enter to fill, same-name people told apart) and the tick-rows-then-send list. Whether he also wants the full office grid as the Builder Deals agent home is not confirmed.

- Dec 23 2026, 1:57 PM (voice): movers or cleaning incentive on Builder Deals is on hold. Peter will ask Steven (the broker decides); do nothing on it until he says so. "Get everything built, and let me know, update me. Any recommendations you think. I want it to look modern, like our builder site."

- Dec 23 2026, 1:58 PM (voice), decided: Builder Deals keeps its layout (photo cards, front of the house). No office grid there: "house commissions don't work like apartments... we need to be able to see the front of the house and what we're sending our clients." Builder Deals only gets the two features: the client name box (faint suggestion, Enter to fill) and tick-homes-then-send list. Not built yet as of this note.

- Dec 23 2026, 1:59 PM (voice), approved: the three additions (money board per agent: invoices sent, owed, overdue, paid this month; a "report this pay" button that corrects a complex's pay with a date; move-date reminders to the agent). Also: "Steven should have his own... apartment view, and he can see all the invoices and everything. And everything's nice and organized on Steven's screen." So a broker view for Steven: every agent's invoices and deals in one organized screen. Not built yet.

- Dec 23 2026, 2:01 PM (voice): Follow Up Boss deals, automatic. "As soon as a client signs the lease, it should go automatically in Follow Up Boss's deals section. That lease is pending. And then when the lease confirmation is sent, we should be tracking that the client moved in because lease confirmation sent means client moved in. And then that's when we need to chase the invoice. It should automatically update Follow Up Boss's deal section of where they are." Goal: agents work only in this system and never touch Follow Up Boss; it stays organized on its own. Stages to mirror: lease signed (deal created, pending) -> lease confirmation sent (moved in) -> invoice sent / being chased -> paid. Not built. Needs a look at his Follow Up Boss pipelines and his OK before any pipeline or stage is created there.

- Dec 23 2026, 2:02 PM (voice), Follow Up Boss pipeline: "there already is one. If you don't see it, definitely make one." Could not look: Chrome on his Mac is signed out of Follow Up Boss (it lands on the Zillow login page) and I do not sign in for him. Build it so the site looks through its own Follow Up Boss connection: use the existing lease or apartment pipeline when one is there, and create "Apartment Leases" (pending, moved in, invoice sent, paid) only when none is found. Show which pipeline was picked on Steven's screen so a wrong match is seen.

- Dec 23 2026, 2:06 PM: Looked at Follow Up Boss Deals in Chrome after Peter signed in. The pipeline already exists: "Lease Applications" (deals URL ends /2/deals/6). Other pipelines: Buyers, Sellers, Residential Lease Listings, Referral Fees. Stages in order: (1) Application Approved - Not moved in yet, (2) Lease Complete - Tenant Moved In, (3) Ready To Invoice - All Info Confirmed, (4) Invoice outstanding - Tenant Moved - In, (5) Invoice Paid, (6) Entered in QB. Counts seen: 7 / 0 / 2 / 8 / 56 / 5. DO NOT create a new pipeline. Mapping to build: lease signed -> create deal in stage 1; lease confirmation sent -> stage 2; rent, commission and move-in date all filled -> stage 3; invoice sent to the complex -> stage 4 (money board + Steven screen show owed); payment recorded -> stage 5; stage 6 is a button on Steven screen only. Look stages up by name through the site connection, never hard-code ids. Supersedes the earlier note about creating "Apartment Leases".

- Dec 23 2026, 2:10 PM (typed): Peter: "make sure it's not on our public link until like everything's done, even the subscription is done and the apartment robot's done so I can connect the phone to the computer so we can text from it." Checked the code: nothing links to /apartments (no menu, footer, /links button or sitemap entry; only form options named "Apartment search"). RULE: add no public link, menu entry, /links button, social post or story to /apartments until the agent side, the subscription and the texting robot are all done and Peter says go. robots.txt now disallows /apartments on this branch; REMOVE that line at public launch.
- Dec 23 2026: Live map bug found and fixed in code (not deployed). The shared Map component started the map the instant the script loaded, but with loading=async the map classes arrive about 50 ms later (measured in Chrome on the live page), so every cold load threw and showed "The map is not available right now". Fix: wait for the map and marker classes first (client/src/components/Map.tsx, ensureMapLibraries). Ships in the next deploy.
- Dec 23 2026: ChatGPT check of the live renter page: names real, filter 3,670 -> 85, badge and small print on all 85, no pay or bonus shown, no layout breaks on desktop or phone. Gaps it listed: map down (bug above), no rents (85 of 85), no bedrooms (84 of 85), no photos. Those three fill in once websites are loaded and the daily reader runs.

- Dec 23 2026, 2:20 PM: Websites. ChatGPT found official sites for 100 of the 150 paying complexes (95 high confidence, 47 not found or blocked, 3 withheld). Wrote 89 into the sheet Website column (Commissions!Y, blanks only; 18 rows already had one and were kept; 3 of those differ from ChatGPT: Artisan on the Bluff, Brooksfield, Berkshire at the Rim). 107 of 150 now have a website; 43 still blank. Loaded to the live site through Chrome with ONLY the columns Metro, Complex, City, Website, Complex ID so pay could not change: 89 updated, 18 unchanged, 0 created, 0 pay changes. The daily reader now has real sites to read; it has never run on one, so check its results.
- Dec 23 2026, 2:20 PM: Manus cut-down audit. Manus automations: ACTIVE "Legend Homes San Antonio daily inventory import" (daily 6 AM, feeds Builder Deals, 82 homes today; keep; it emails Peter every day, which he does not want). PAUSED BY ME TODAY: "Weekly iCloud Real Estate Video Pipeline" (Fridays 6 AM; it could not start, scripts missing and iCloud sign-in blocked, so every run was wasted). Already paused before: FUB approved daily automation, Daily IG Reels Auto-Poster, LDR Unified 4am Morning Health Report, Lifestyle Design Realty Daily Growth System. Site scheduler: 22 jobs. Heavy ones: 7 photo-queue lanes (a call about every 17 s, all day), catalog refresh every 2 min, discovery-resume every 5 min, apartments reader every 5 min. Proposed for the next deploy, after checking the photo queue is drained: photo lanes 7 -> 2, catalog refresh 2 -> 10 min. Never click Increase limit.

- Dec 23 2026, 2:30 PM: Peter on the Legend Homes import email: "i dont care just update the builder site dont care about an email to me". Left the automation exactly as it is (still Active, daily 6 AM, prompt unchanged at 7,664 characters, verified after reload). DO NOT edit that prompt in the Manus editor: the box cuts a prompt to about 5,000 characters on any change, which would delete the start of the import instructions. Two test edits were discarded without saving.

- Dec 23 2026, 2:59 PM: Peter: "Why don't we just launch it to Manus all at once at the very end once everything is built so I don't just keep spending Manus credits unless you need to or want to, it's fine. I'm just trying to conserve." DECISION: ONE Manus deploy at the very end, after the agent side, subscription, texting robot, map fix, server fixes and scheduler cut-down are all built and tested here. No deploys in between. Only exception: something broken on a page the public can reach, and ask Peter first. Open point to check and report: whether the 7 photo-queue jobs are idle, since they cost hosting every day until that deploy.

- Dec 23 2026, 3:08 PM: Peter: "do what you recommend to save the best money just as long as everything is done in the end perfectly, and you can use ChatGPT as your eyes to check everything, and you can use Manus too if you want a triple check" and "I want everything maximized and incredibly efficient." And he does not want to remind me to work each day. Set up the scheduled task "Build apartment locator daily" (trig_01Trm7utDiT1wi4FDcutLNed), every day 3:33 AM Central, cloud only, automatic approval, push notification with the report. It works docs/apartments-build-queue.md top to bottom on feat/apartments and never deploys. Visual checks with ChatGPT happen from the main chat at milestones, since the daily run has no browser.

- Dec 23 2026, 3:17 PM: First check of the daily reader on real sites (55 min after the websites were loaded). It works. 10 paying complexes read so far (9 of the 85 badge ones): 6 with rents, 10 with bedrooms, 6 with open-unit counts, 6 specials, photos on 19 of the 85. Sample: Casa Del Sol $629-$1,129, studio to 2 bed, 7 open; Artesia at Medina Valley special "Lease today and receive up to 8 weeks FREE!"; Artisan at Creekside $1,030-$1,390, 0 open. No wrong-looking numbers. Some sites give bedrooms but hide prices. Pace is about 11 sites an hour (one per 5-minute call, since a site uses most of the 20 s budget), so all 107 take about 10 hours: roughly 60 more by 9 PM tonight, the rest after 3 AM. The reader only reads paying complexes. Capacity is about 200 sites a day at this pace; raise the pace before the paying list grows past that.

- Dec 24 2026 (daily run): the three additions Peter approved on Dec 23 at 1:59 PM are all built on feat/apartments, not deployed: money board, "Report this pay", move-date reminders, plus Steven's Books tab. Details and what was not checked are under item 5 in `docs/apartments-build-queue.md`. Two migrations now wait for the one deploy: 0030 (leases) and 0031 (pay report day on the pay history).
