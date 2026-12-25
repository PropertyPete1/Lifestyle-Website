# Daily commission sheet read (built Dec 25 2026, not deployed, off by default)

This replaces the Dec 21 proposal (a Claude scheduled task posting the sheet to the site with an
import key). That path cannot work: the cloud task cannot reach lifestyledesignrealty.com. The site
now reads the sheet itself.

## What it does

Every morning from 5:30 AM Central the site downloads the **Commissions** tab of Peter's sheet
("Apartment Commissions - LDR", id `1RkNbuU_7Hp6kLsnTouQGS-u-8UvsR8dBOqyMbhDoIkk`, tab number
`869042478`) and loads it, so what Peter types in the sheet shows in the agent office the same day.

- It is a plain download of a sheet shared "Anyone with the link can view" (checked Dec 25 through
  the Drive connector: link viewing is on, Peter is the only named person). No sign-in, no key, no
  paid service. Address: `https://docs.google.com/spreadsheets/d/<id>/export?format=csv&gid=<tab>`.
- It only reads. Nothing is ever written to the sheet ("Date confirmed" on his rows is never touched).
- One tab only, asked for by its number, so a missing tab is an error and never another tab. The
  first row must carry the Commissions tab's own column names (Metro, Complex, Pays locators?,
  Commission %, Complex ID); anything else, a sign-in page, or a first row naming another company's
  data is refused before a row is read. The "SA • Lease Pay" tab is never asked for.
- It talks only to docs.google.com and Google's download host, over https, follows redirects by hand,
  sends no cookie, and stops at 8 MB.
- It rides on the existing `apartments` scheduler job. No new job.

## Three rules that keep a daily read from doing harm

1. **The newest word wins.** Pay an agent typed or reported in the office ("Report this pay") stays
   until that complex's row changes in the sheet. The site remembers what the sheet said about each
   complex at the last look (`apartment_communities.sheet_pay_seen`, migration 0042): an unchanged
   row never undoes an agent's entry; a changed row is the newest word and is loaded. On the very
   first look, a complex whose newest pay was typed or reported in the app keeps it.
2. **A brake.** Before anything is written the whole load is worked out. It changes NOTHING and
   waits for Peter when it would take the pay off more than 10% of the paying complexes (and more
   than 5), change the pay at more than half of them at once (and more than 25), when the sheet came
   back with under half the rows it had at the last good load, or when most rows cannot be read.
3. **Off until Peter turns it on** at `/apartments/admin` ("Commission sheet"), and he can turn it
   off again.

## What a row does (unchanged loader, `server/apartmentsBulk.ts`)

- Matches on Complex ID first, then name and city. The 93 newer San Antonio rows have no Complex ID
  and match by name and city.
- "Pays locators? No" takes the pay off. A pay cell emptied in the sheet takes the pay off; a cell
  that could not be read never does.
- "160%" and "1.6" both read as 160%. Words in the bonus cell go to the notes; "$N locator bonus"
  stays the bonus.
- Escort %, the eight Yes/No columns, contact, website, phone and Lat / Lng are read.
- Every pay change is a history line with "sheet" as the source.
- A new complex with an address comes in live (as on Dec 23); without an address it is a draft.
- Thousands of rows nobody has filled in cost no write.

## Peter's screen (`/apartments/admin`, "Commission sheet")

- On / off, and the last look in one sentence ("Read 5298 rows: pay set or changed at 3, 2 new").
- **Check the sheet (changes nothing)**: downloads it and says what would change.
- **Load it now**: the same look, loaded right away.
- A held read shows why under "Needs your OK" with "The sheet is right. Load it anyway".
- Up to five rows to fix in the sheet (a row that could not be read, a new complex with no city).
- Only counts and row notes are shown or stored. No percent or dollar figure.

When a read is held, fails four times in a day, or the sheet has not loaded for three days, Peter
(matched on peter@lifestyledesignrealty.com) sees one line at the top of his agent office that opens
the owner's page. Nobody else sees it. Nothing is emailed or texted.

A failed download is tried again an hour later, four times a day at most.

## Files

- Rules: `shared/apartmentsSheetSync.ts`
- Download and one look: `server/apartmentsSheetSync.ts`; database and settings: `server/apartmentsSheetSyncLive.ts`
- Loader: `server/apartmentsBulk.ts` (`buildBulkWrites` works a load out with no database; `keepAppPay`, `dryRun`)
- Routes: `apartments.admin.sheetSync`, `setSheetSync`, `checkSheet`, `loadSheet` (site admins only)
- Settings: `apartments.sheetSync` ("on" / anything else is off), `apartments.sheetSync.state`
- Tests: `server/apartmentsSheetSync.test.ts` (40; a made-up fetcher, no call to Google)
- Walkthrough: `scripts/apartments-sheet-preview.mts`

## After the deploy (Peter, about two minutes)

1. Open `/apartments/admin`, find "Commission sheet", press **Check the sheet (changes nothing)**.
   It should say how many rows it would read. If it says Google would not hand over the sheet, the
   sheet's sharing is no longer "Anyone with the link can view".
2. If the numbers look right, press **Turn it on**. That is all.

## Not verified

- No real download was made: the build workspace cannot reach Google. The address form and the
  redirect to Google's download host are Google's usual ones; the first "Check the sheet" press
  proves it. Whether the host can reach docs.google.com is not known (it reaches other outside sites).
- The first real look on the live site. The live rows were loaded on Dec 23 through the paste box with
  two fixes made in the page; the server now does both itself, so the first look should change
  little. If it is held, read the reasons before pressing "load it anyway".
- The database side (the `sheet_pay_seen` column, one update per changed complex in one transaction)
  has not run against a real MySQL; the plan it writes is tested without a database.

## Calls made for Peter to overrule

- The sheet must stay link-viewable. Anyone who has the link can read what each complex pays. The
  only way to read a private sheet is a Google connection for the site, which was not built.
- A new complex with an address goes live at once, as on Dec 23.
- A row changed in the sheet beats an agent's report even when the report is from the same day.
- The older keyed door (`POST /api/apartments/commissions`) is still there and follows the same
  "newest word wins" rule; nothing uses it now.
