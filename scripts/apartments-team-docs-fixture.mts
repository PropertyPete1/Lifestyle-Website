/**
 * Writes the team's four leasing documents, as plain text, for a fixed set of made-up inputs
 * (server/fixtures/apartmentsTeamDocs.json). The file was written on Dec 24, 2026 from the code as it stood
 * BEFORE the documents learned to print an outside agent's brokerage; server/apartmentsDocBrokerage.test.ts
 * compares today's output with it, so the team's documents cannot change by a character without that test
 * failing. Run it again only when Steven changes his wording on purpose:  npx tsx scripts/apartments-team-docs-fixture.mts
 */
import { writeFileSync } from "node:fs";
import { teamDocCases } from "../server/fixtures/apartmentsTeamDocCases";

writeFileSync(new URL("../server/fixtures/apartmentsTeamDocs.json", import.meta.url), `${JSON.stringify(teamDocCases(), null, 2)}\n`);
console.log("written");
