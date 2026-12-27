# 2. The ledger law lives in PostgreSQL

Status: accepted, 2026-11-01. Amended 2026-11-02: vouchers and the period lock follow the established system's behaviour, and the migrations are not an owner path. Amended 2026-11-09, in slice 2c: no permission gets past these rules. Amended 2026-12-27, in slice 2e: a service account as the actor of a write.

## Context

The rules of Bokföringslagen are the core of an accounting system. If only the server checks them, a bug, a script or a direct database login can break them.

NortFox copies the voucher behaviour of the established Swedish accounting system, so that its users feel at home ([plan, section 2](../plan.md#how-behaviour-is-decided)). There, a voucher is booked at once and gets its number. Until its period is locked, it can still be changed, corrected with a reversing voucher, or deleted. The lock makes it final.

In the law's sense, an entry becomes final, bokförd, when its period is locked; until then it is preliminary and may be changed or deleted (BFNAR 2013:2 kapitel 2). So the company must lock each period in time, within the booking deadlines of BFL 5 kap. 2 § and BFNAR 2013:2 kapitel 3. A lock that leaves out some users or integrations leaves the period open for them.

In this record, a booked voucher is one that has its number, as the screen's Bokför means. A final voucher is one whose date is locked for every actor.

## Decision

PostgreSQL enforces the ledger law itself, with constraints and triggers:

- A voucher is booked when it is created. Its number comes in the same transaction.
- The period lock is the established system's:
  - A lock is a locked-through date. Every date up to and including it is locked.
  - The manual lock has one such date for each user, one for the internal system user, one for integrations, and one for all users. The internal system user's row is for the automatic bookings that other modules make from business events, as the established screen says. Which bookings those are is not documented. 3b's issue settles it, from the help pages or from a lock test that the owner allows. Until then, the working default below holds.
  - The automatic lock comes on top and applies to everyone. It is on or off, with one of the established system's intervals: 50 days after the end of the month, 50 days after the end of the quarter, or 60 days after the end of the fiscal year. The established system names one more case, for sole traders, at the date of the income tax return. NortFox adds it once its rule is confirmed.
  - The database works out the automatic lock's date, in Swedish time, from the day's date and the interval. No job has to run for it.
  - A date is locked for an actor when it is on or before the latest date that applies to that actor: the actor's own row (the user's, the internal system user's or the integrations' row), the all-users row, or the automatic lock. That the latest of these dates applies is inferred from the established system's help pages, not tested. 3b's issue confirms it, from the help pages or from a lock test that the owner allows. Until then, this rule holds.
  - Which requests count as which actor follows the established system where it says something. There, the integrations row is the lock for the programs that use the API. So API tokens, MCP clients and the compatible API's clients count as integrations, and so does a service account, which has no user ([decision 8](0008-authentication.md)). Such a request keeps the rights that decision 8 gives it. Only the period lock treats it as an integration. A session in the web app and the AI assistant inside NortFox act as their user. A booking that a module makes by itself, with no user or integration asking for it, such as an accrual run, counts as the internal system user's. Where the established system says nothing, this mapping is NortFox's own working default, which the owner may change.
  - A lock date can be changed or cleared. The automatic lock can be turned off, as in the established system.
  - What setting or clearing the all-users date does to the other rows was not checked. On the established screen, the all-users row sits apart from the others. Its clear button reads as removing every locked period, while each other row's reads as removing that row's lock. 3b's issue settles it, from the help pages or from a lock test that the owner allows. Until then, NortFox's own working default holds: each date is set and cleared on its own, and the other rows keep theirs.
- One series per fiscal year can be marked as the closing series. The period lock does not apply to it: its vouchers may be dated inside a locked period, under the manual and the automatic lock, on any date of its own fiscal year.
- While its date is not locked for an actor, a voucher can be, by that actor:
  - **changed:** its description, its date and its row texts can change, and rows can be added. A row's account and amount never change: the row is struck, and a new row takes its place. A struck row stays on the voucher, marked struck, with who struck it and when. It counts in no balance. The voucher's series, number and fiscal year never change, as on the established screen, where Ändra keeps the series and the number. A struck row never loses its mark or its who and when. The established system's help pages also name the voucher's cost centre and project. Those come with the dimensions, so 3f settles them.
  - **corrected** with a reversing voucher;
  - **deleted,** when it is the last voucher of its series in its fiscal year. Its number is given out again. The deleted voucher moves to the record of deleted vouchers, with who deleted it and when. A void range counts as numbers given out (see below), so a voucher just below one is not the last of its series.
- A reversing voucher is a new voucher with its own number, dated in an open period, and linked to the old one both ways. Ändringsverifikation opens it as an unbooked form, filled with the old voucher's rows that are not struck, with debit and credit swapped. Bokför books it, as it books any new voucher.
- A voucher has at most one reversing voucher at a time. The reversing voucher can be deleted like any other voucher, while it is the last of its series and its date is not locked for the actor. Its deletion removes the link both ways, and the old voucher can then get a new reversing voucher, as in the established system.
- A voucher whose date is locked for an actor is never changed or deleted by that actor, only corrected by a new voucher dated in an open period. That actor cannot date a voucher there either. The closing series is the only exception.
- Whether the established system still offers Ändringsverifikation, with its link both ways, on a voucher whose period is locked was not checked. 3d's issue settles it, with the help centre or a lock test that the owner allows. Either way, such a voucher can be corrected by a new voucher dated in an open period.
- A change or a deletion keeps the earlier data:
  - Each deletion is its own entry in the record of deleted vouchers, because a number that is given out again can be deleted again. The record shows what the established system's report of deleted vouchers shows: the number, with how many times that number has been deleted, such as (1) or (2); the date and the description; each row's account, account name and amount, with struck rows marked; and who deleted the voucher and when.
  - The behandlingshistorik keeps each earlier value, with who changed it and when. This is NortFox's own working default, which the owner may change. The established system overwrites a changed row text in place and keeps a stamp of who changed the voucher and when. Whether it also keeps the old text was not checked.
  - The app role cannot change or delete the behandlingshistorik or the record of deleted vouchers.
- Voucher numbers are gap-free per series and fiscal year. The number comes from a counter row, in the same transaction that books the voucher. It never comes from a sequence, because a sequence leaves a gap when a transaction rolls back. Only the last voucher of a series can be deleted, so a deletion leaves no gap.
- A series can skip numbers only through a void range. A void range is a row in its own table: the series, the fiscal year, the first and the last number skipped, and the reason. Only the owner role can insert one, and no role changes or deletes one. The counter can jump forward only over a void range recorded in the same transaction. The behandlingshistorik trigger logs a void range like any other row.
- A void range counts as used numbers of its series. So the voucher just below a void range is never the last of its series and cannot be deleted, and the counter never goes back below the end of a void range. Otherwise a deletion after a restore would give out again numbers that may have been issued before the disaster ([decision 7](0007-self-hosting-and-backups.md)). No voucher has a number inside a void range.
- For every voucher, the rows that are not struck balance: debit equals credit. This is checked at commit.
- A voucher is booked in one fiscal year. As in the established system, the year is chosen at booking: the request names it, or the company's default year is used ([plan, slice 3b](../plan.md#5-build-order)). The year, the series and the number are the voucher's key, and its number comes from that year's counter. A date outside every existing fiscal year is refused, as in the established system.
- The voucher's date must lie inside the chosen year. This is NortFox's own working default. The established system was only seen to refuse a date outside every year. Whether it refuses a date in another existing year, or books the voucher in the year that its date lies in, was not checked. 3d's issue checks it. If the established API books it in the year of its date, the compatible API does the same. Either way, a voucher's date lies inside its own fiscal year.
- A change keeps the date inside the voucher's own fiscal year, also in the closing series. A change that moves the date into another year is refused. Otherwise the voucher would keep a number that the other year's counter never gave out, and its own year's series could get a gap. Whether the established screen lets Ändra move a date into another year was not checked. 3d's issue checks it. Until then, this refusal is NortFox's own working default.
- A fiscal year has no open or closed state of its own. A whole year is locked with the period lock, through its last date.
- Triggers write the behandlingshistorik for every act: booking, changing, striking a row, correcting, deleting, and every change to a lock date, to the automatic lock and to the closing series. The app cannot change or delete it.

`packages/engine` checks the same rules first, to give clear error messages. The database is the authority.

The law lives in the SQL migrations. They are not an owner path ([plan, section 6](../plan.md#owner-paths)), so a change to a ledger rule needs no owner-ok label. The owner's review agent reads such a PR like any other, and the tests guard the rules. A PR from an outside contributor needs the owner's approval anyway.

## Consequences

- No client, script or bug can break the rules through the role the server uses.
- No permission gets past the rules either. The permissions of slice 2c decide which operations a member may call, and the rules hold for every actor whatever it holds: a member who holds every permission and a system administrator get the same refusals as anyone (`apps/server/src/modules/users/ledger-rules-hold.db.test.ts`).
- The rules live in SQL migrations and are tested in real PostgreSQL, as the app role.
- Some rules exist twice, in the engine and in SQL. One set of test cases runs against both.
- Only a restore records a void range, through the restore tool, as the owner role (see [decision 7](0007-self-hosting-and-backups.md)). The app role cannot record one, so no bug in the server can make a gap that the database accepts.
- Over time, a number can stand for any number of deleted vouchers, in the record of deleted vouchers, and for at most one voucher that is not deleted. All of them stay readable.
- A voucher locked for one actor can still be changed by an actor that the lock leaves out, as in the established system.
- The closing series lets a company lock its periods before the year's closing entries are booked (BFL 5 kap. 3 §).
- The books stay preliminary until their periods are locked for every actor. Locking in time is the company's duty, as it is in the established system.
- A write as an integration names what it came through, the API token, the MCP client (slice 2c) or the client of the compatible API (slice 2e), beside the person. A service account has no person: its own id is the actor, and the write names its client, with a via kind of its own, `service-account`. So the behandlingshistorik tells what the program did for a person who logged in from what it did as itself. The database refuses an integration's write that names nothing it came through, and a user's that names something, and the behandlingshistorik keeps it on every row ([db/README.md](../../db/README.md#the-behandlingshistorik)).
