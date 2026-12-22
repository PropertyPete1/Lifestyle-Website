# Daily commission sheet sync (proposal, not running)

Written Dec 21 2026. Nothing here is switched on. It needs Peter's yes to
deploy first, because the site has to be live to receive the sheet.

## What it does

Once a day a Claude scheduled task reads Trey's sheet and loads it into the
apartments site, so what Trey types in the sheet shows on the locator page
the next morning without anyone copying anything.

- Sheet: "Apartment Commissions - LDR"
  (id `1EsBaM9Z3t6q_7uPv86Vi2JC7ak9sEiQAK-1EjWDcSCo`, tab "Commissions").
- Door on the site: `POST /api/apartments/commissions` (already built and
  tested). It takes the sheet as CSV with a key in the `Authorization:
  Bearer` header. 2 MB a call, 12 calls an hour, key stored only as a hash.
- No paid Anthropic API: it is a scheduled task on Peter's Claude account,
  the same kind as his other daily tasks.

## Steps of each run

1. Read `Commissions!A1:AA` with the Google Sheets connector (values) and
   the Map column's links (the links hold each complex's latitude and
   longitude as `query=lat,lng`).
2. Build CSV with the sheet's own headers plus `Lat` and `Lng`. Send only
   rows where Trey has filled something in (Pays locators?, a percent, a
   flat fee, a bonus, a contact, a note or any Yes/No column), in batches
   under 2 MB.
3. POST each batch with `{ "csv": ..., "confirmed": true, "makeLive":
   false, "setByName": "Trey's sheet" }`.
4. Read the door's answer (updated, created, cleared, skipped with the
   reason for each skipped row).
5. Tell Peter only when something needs him: rows skipped for a reason he
   or Trey can fix, a percent that could not be read, or the door refusing
   the key. A clean run says nothing (his rule: no routine report emails).

## What the door already does with a row

- Matches on Complex ID first, then name and city.
- "Pays locators? No" clears the pay. A blank pay cell clears pay only for
  sheet loads, never when the cell could not be read.
- "1.25" in a percent cell is read as 125% and flagged.
- Words in the bonus cell go to the notes; a dollar figure stays the bonus.
- Escort % and the eight Yes/No second-chance columns are read.
- Every pay change is written to the history with "sheet" as the source.
- New complexes come in as drafts (`makeLive: false`): renters do not see a
  complex until someone sets it live.

## What Peter has to do, once

1. Say yes to deploying the apartments branch.
2. In the site's admin, make an import key (shown once). It goes into the
   scheduled task's prompt. It is not written into this repo or any note.
3. Say what time of day (suggestion: 5:40 AM Central, before the team
   starts) and yes to creating the task.

## Not covered

- The sheet stays the place Trey types. Pay edited in the app is not
  written back to the sheet, so a number changed in the app and left blank
  in the sheet would be cleared by the next sync. If the team will edit in
  both places, the sync should stop clearing blanks; say which way.
- Whether renters see a complex (draft or live) is not in the sheet.
