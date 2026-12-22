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
