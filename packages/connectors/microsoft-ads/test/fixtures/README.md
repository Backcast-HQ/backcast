# Microsoft Advertising fixtures

These responses are **built by hand from Microsoft's API reference** (Customer Management,
Campaign Management and Reporting, v13 REST), not recorded from a live account: no Microsoft
Advertising account or developer token was available when the connector was written. Every id,
name and number is made up (`Demo Brand Search`, account `130000001`, customer `920000002`, user
`910000001`).

They follow the documented shapes: Customer Management answers `{ "User": ... }`,
`{ "Accounts": [...] }` and `{ "Account": ... }` with 64-bit ids as JSON strings; Submit answers
`{ "ReportRequestId" }`; Poll answers `{ "ReportRequestStatus": { "Status", "ReportDownloadUrl" } }`;
and the report is a ZIP holding a CSV whose header row is the requested column names, every field
quoted, as Microsoft's report file schema shows. `recordings.json` holds each report as CSV lines;
`replay.ts` serves the three report steps from them, keeping the rows inside the window asked for
and answering a window with none with no download link, as Microsoft does. One campaign has no
name (a deleted one), one spend has a thousands separator, and one search term holds a comma and
quotes.

Unverified against a live account: whether REST sends 64-bit ids as strings or numbers (both are
read), whether the CSV starts with a byte order mark (it's stripped if so), and how REST encodes the
`ConversionGoalTypes` flags.

**Before release, replace these with stripped recordings from a real account** (tokens, ids and
names removed), and check the connector still passes.

The `Campaigns/QueryByAccountId` and `AdGroups/QueryByCampaignId` exchanges (ADR 0053's
`settings_snapshot`) are made up from the Campaign Management reference. A real recording must
confirm that the REST service answers `DailyBudget` as a JSON number in the account's currency,
`BudgetType` as `DailyBudgetStandard` or `DailyBudgetAccelerated`, `CampaignType` as one name
(`PerformanceMax`), and an ad group's `BiddingScheme` with its `Type` (`InheritFromParent` when
it uses the campaign's).
