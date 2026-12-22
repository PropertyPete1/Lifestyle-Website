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
