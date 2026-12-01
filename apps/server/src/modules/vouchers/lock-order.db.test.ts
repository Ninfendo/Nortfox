// SPDX-License-Identifier: AGPL-3.0-only

// The lock order (db/README.md). A deletion locks its voucher, then its rows
// by the cascade. A change of a row locks the row, and then its trigger locks
// the voucher. So a caller that changes a row locks its voucher first
// (ledger.ts, LOCK_VOUCHER): a row change and a deletion of the same voucher
// then wait for each other, and never wait in a circle. These tests hold the
// deletion back with a third transaction that books in the same series and
// so holds the counter, which makes the order of the waits certain. The
// second part shows that a transaction that changes more than one of the
// rows a voucher locks never deadlocks with a change of a voucher, in any
// order, once the company's turn keeps them apart, and that it can when it
// also changes a voucher, before or after, or locked such a row with a
// SELECT for update first.

import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { codeOf } from "../../db/refusals.ts";
import { backendPid, begin, failureOf, freshDatabase, untilWaitingForLock, type TestDatabase } from "../../../test/database.ts";
import {
  LOCK_VOUCHER,
  addBooks,
  balanced,
  bookVoucher,
  deletedVouchersOf,
  nextNumberOf,
  rowsOf,
  someUser,
  voucherOf,
  writeRow,
  writeVoucher,
  type Books,
  type Voucher,
} from "../../../test/ledger.ts";

/** PostgreSQL's SQLSTATE for a deadlock that it found and broke. */
const DEADLOCK_DETECTED = "40P01";

const TEXT = "UPDATE ledger.voucher_rows SET transaction_information = 'Fel konto' WHERE voucher_id = $1 AND position = 1";

describe("the lock order between a deletion and a change of a row", () => {
  let db: TestDatabase;
  let watcher: Client;
  const who = someUser();

  beforeAll(async () => {
    db = await freshDatabase();
    watcher = await db.connect("app");
  });

  afterAll(async () => {
    await db.close();
  });

  // Each race ends its own connections, so the file holds few at once (MOST_CONNECTIONS).
  afterEach(async () => {
    await db.endAllBut(watcher);
  });

  /**
   * Books a voucher, the last of series A, then: a booking in A that holds
   * the counter open; a deletion of the voucher, which locks it and waits for
   * the counter; and `change`, started once the deletion waits. When `change`
   * waits too, the booking rolls back. Gives how the deletion and the change
   * ended.
   */
  async function race(change: (client: Client, voucher: Voucher) => Promise<unknown>): Promise<{ books: Books; voucher: Voucher; deletion: unknown; changed: unknown }> {
    const books = await addBooks(watcher);
    const voucher = await bookVoucher(watcher, books.company, { year: books.year.id, series: "A", date: "2090-03-15", rows: balanced(2000n) }, who);
    const [booker, deleter, changer] = await Promise.all([db.connect("app"), db.connect("app"), db.connect("app")]);
    const [deleterPid, changerPid] = [await backendPid(deleter), await backendPid(changer)];
    const settings = { company: books.company, ...who };
    await begin(booker, settings);
    await writeVoucher(booker, books.company, { year: books.year.id, series: "A", date: "2090-03-16", rows: balanced(500n) });
    /** Runs `work` in a transaction of `client`, and gives what it failed with, or undefined. */
    const run = (client: Client, work: () => Promise<unknown>): Promise<unknown> =>
      failureOf(
        (async () => {
          await begin(client, settings);
          try {
            await work();
            await client.query("COMMIT");
          } catch (error) {
            await client.query("ROLLBACK");
            throw error;
          }
        })(),
      );
    const deletion = run(deleter, () => deleter.query("DELETE FROM ledger.vouchers WHERE id = $1", [voucher.id]));
    await untilWaitingForLock(watcher, deleterPid);
    const changed = run(changer, () => change(changer, voucher));
    await untilWaitingForLock(watcher, changerPid);
    await booker.query("ROLLBACK");
    return { books, voucher, deletion: await deletion, changed: await changed };
  }

  it("makes a change of a row that locks its voucher first wait for the deletion, and then find no row: no deadlock", async () => {
    const { books, voucher, deletion, changed } = await race(async (client, target) => {
      const locked = await client.query(LOCK_VOUCHER, [target.id]);
      expect(locked.rowCount).toBe(0);
      expect((await client.query(TEXT, [target.id])).rowCount).toBe(0);
    });
    expect(deletion).toBeUndefined();
    expect(changed).toBeUndefined();
    expect(await voucherOf(watcher, books.company, voucher.id)).toBeUndefined();
    expect((await deletedVouchersOf(watcher, books.company)).map((entry) => entry.id)).toEqual([voucher.id]);
  });

  it("deadlocks a change of a row that locks the row first against the deletion, which is why every caller locks the voucher first", async () => {
    const { books, voucher, deletion, changed } = await race((client, target) => client.query(TEXT, [target.id]));
    // PostgreSQL breaks the circle by rolling one of the two back.
    const codes = [deletion, changed].map((error) => (error as { code?: unknown } | undefined)?.code);
    expect(codes.filter((code) => code === DEADLOCK_DETECTED)).toHaveLength(1);
    expect(codes.filter((code) => code === undefined)).toHaveLength(1);
    const kept = await voucherOf(watcher, books.company, voucher.id);
    if (deletion === undefined) {
      expect(kept).toBeUndefined();
    } else {
      expect((await rowsOf(watcher, books.company, voucher.id))[0]?.transaction_information).toBe("Fel konto");
    }
  });
});

// A change of the rows that a voucher locks FOR SHARE (its fiscal year, its
// series, the company's lock settings and its rows' accounts) first takes the
// company's turn alone, and a change of a voucher takes it with the others
// (db/README.md, the lock order). So a transaction that makes only such
// changes waits for the open changes of vouchers, and the later ones wait for
// it at the turn, before they lock any of those rows: no order of its changes
// waits in a circle with them, two accounts included, as long as it locks
// such a row only by changing it. Its removal of a series or an account that
// rows still name is refused at once, before a foreign key would lock those
// rows. A transaction that also changes a voucher,
// before or after, can deadlock with another change of a voucher.
describe("the lock order between a voucher and a transaction that changes the rows it locks", () => {
  let db: TestDatabase;
  let watcher: Client;
  const who = someUser();
  const SHORTEN = "UPDATE ledger.fiscal_years SET to_date = '2090-11-30' WHERE id = $1";
  const RENAME_SERIES = "UPDATE ledger.voucher_series SET description = 'Manuella' WHERE fiscal_year_id = $1 AND code = 'A'";
  const LOCK = "INSERT INTO ledger.period_locks (company_id, scope, end_date) VALUES ($1, 'all', '2090-06-30')";
  const RENAME_ACCOUNT = "UPDATE ledger.accounts SET description = 'Försäljning' WHERE fiscal_year_id = $1 AND number = 3001";

  beforeAll(async () => {
    db = await freshDatabase();
    watcher = await db.connect("app");
  });

  afterAll(async () => {
    await db.close();
  });

  // Each race ends its own connections, so the file holds few at once (MOST_CONNECTIONS).
  afterEach(async () => {
    await db.endAllBut(watcher);
  });

  type Change = (books: Books) => readonly [sql: string, params: readonly unknown[]];
  const shorten: Change = (books) => [SHORTEN, [books.year.id]];
  const renameSeries: Change = (books) => [RENAME_SERIES, [books.year.id]];
  const lock: Change = (books) => [LOCK, [books.company]];
  const renameAccount: Change = (books) => [RENAME_ACCOUNT, [books.year.id]];

  /** A booking in series A, dated 2090-03-15, inside the lock that `lock` sets. */
  const booking = (client: Client, books: Books): Promise<unknown> =>
    writeVoucher(client, books.company, { year: books.year.id, series: "A", date: "2090-03-15", rows: balanced(500n) });
  /** A new row on account 3001 of a voucher dated 2090-03-15. */
  const newRow = (client: Client, books: Books, voucher: Voucher): Promise<unknown> => writeRow(client, books.company, voucher.id, { account: 3001 });

  /** Runs `work` in the open transaction of `client`, commits it, and gives what it failed with, or undefined. */
  const finish = (client: Client, work: () => Promise<unknown>): Promise<unknown> =>
    failureOf(
      (async () => {
        try {
          await work();
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        }
      })(),
    );

  /**
   * Books a voucher dated 2090-03-15. The setter makes the first change, the
   * voucher's write starts in another transaction and waits, and the setter
   * then makes the second change and commits. Gives how each ended.
   */
  async function race(
    first: Change,
    second: Change,
    write: (client: Client, books: Books, voucher: Voucher) => Promise<unknown>,
  ): Promise<{ books: Books; voucher: Voucher; setter: unknown; written: unknown }> {
    const books = await addBooks(watcher);
    const voucher = await bookVoucher(watcher, books.company, { year: books.year.id, series: "A", date: "2090-03-15", rows: balanced(2000n) }, who);
    const [setter, writer] = await Promise.all([db.connect("app"), db.connect("app")]);
    const writerPid = await backendPid(writer);
    await begin(setter, { company: books.company, ...someUser() });
    const [firstSql, firstParams] = first(books);
    await setter.query(firstSql, [...firstParams]);
    await begin(writer, { company: books.company, ...who });
    const written = finish(writer, () => write(writer, books, voucher));
    await untilWaitingForLock(watcher, writerPid);
    const [secondSql, secondParams] = second(books);
    const set = finish(setter, () => setter.query(secondSql, [...secondParams]));
    return { books, voucher, setter: await set, written: await written };
  }

  it.each([
    ["changes the fiscal year, then the series", shorten, renameSeries],
    ["changes the series, then the fiscal year", renameSeries, shorten],
  ])("never deadlocks a booking with a transaction that %s: the booking waits, then goes in", async (_case, first, second) => {
    const { books, setter, written } = await race(first, second, booking);
    expect([setter, written]).toEqual([undefined, undefined]);
    expect(await nextNumberOf(watcher, books.company, books.year.id, "A")).toBe(3);
  });

  it.each([
    ["sets a lock date, then changes the account", lock, renameAccount],
    ["changes the account, then sets a lock date", renameAccount, lock],
  ])("never deadlocks a new row with a transaction that %s: the row waits, then reads the lock", async (_case, first, second) => {
    const { books, voucher, setter, written } = await race(first, second, newRow);
    expect(setter).toBeUndefined();
    expect((written as { code?: unknown } | undefined)?.code).toBe("NF011");
    expect((await rowsOf(watcher, books.company, voucher.id)).length).toBe(2);
  });

  // A deletion of a voucher locks the voucher as its statement's target, and
  // then waits at the turn. A removal of the voucher's series holds the turn
  // alone, and a foreign key that keeps the series would lock its vouchers
  // FOR KEY SHARE and so wait for the deletion: the two would wait in a
  // circle. So the removal's trigger refuses a series that a voucher names
  // by a plain read, which waits for no row, before the foreign keys run.
  const REMOVE_SERIES = "DELETE FROM ledger.voucher_series WHERE fiscal_year_id = $1 AND code = 'A'";
  const removeSeries: Change = (books) => [REMOVE_SERIES, [books.year.id]];
  const deletion = (client: Client, _books: Books, voucher: Voucher): Promise<unknown> =>
    client.query("DELETE FROM ledger.vouchers WHERE id = $1", [voucher.id]);
  it.each([
    ["changes an account, then removes the voucher's series", renameAccount],
    ["changes the voucher's series, then removes it", renameSeries],
  ])("never deadlocks a deletion of the last voucher of a series with a transaction that %s: the removal is refused at once", async (_case, first) => {
    const { books, voucher, setter, written } = await race(first, removeSeries, deletion);
    expect((setter as { code?: unknown } | undefined)?.code, String(setter)).toBe("23001");
    expect(String(setter)).toMatch(/constraint "vouchers_series" on table "vouchers"/);
    expect(written).toBeUndefined();
    expect(await voucherOf(watcher, books.company, voucher.id)).toBeUndefined();
    expect((await deletedVouchersOf(watcher, books.company)).map((entry) => entry.id)).toEqual([voucher.id]);
  });

  // The same for an account: its trigger counts the rows that name it by a plain read.
  it("never deadlocks a deletion of a voucher with a transaction that changes the series, then removes an account of the voucher: the removal is refused at once", async () => {
    const removeAccount: Change = (books) => ["DELETE FROM ledger.accounts WHERE fiscal_year_id = $1 AND number = 6110", [books.year.id]];
    const { books, voucher, setter, written } = await race(renameSeries, removeAccount, deletion);
    expect((setter as { code?: unknown } | undefined)?.code, String(setter)).toBe(codeOf("account_has_rows"));
    expect(written).toBeUndefined();
    expect(await voucherOf(watcher, books.company, voucher.id)).toBeUndefined();
  });

  // A voucher's rows lock their accounts in the order they are written. A
  // change of an account waits at the company's turn for the whole booking,
  // so it never holds one account while the booking waits for it.
  it.each([
    [6110, 1930],
    [1930, 6110],
  ])("never deadlocks a booking with rows on %i, then %i, with a transaction that changes the second account, then the first", async (first, second) => {
    const books = await addBooks(watcher);
    const [setter, writer] = await Promise.all([db.connect("app"), db.connect("app")]);
    const setterPid = await backendPid(setter);
    const rename = (number: number): Promise<unknown> =>
      setter.query("UPDATE ledger.accounts SET description = 'Nytt namn' WHERE fiscal_year_id = $1 AND number = $2", [books.year.id, number]);
    await begin(writer, { company: books.company, ...who });
    const voucher = await writeVoucher(writer, books.company, { year: books.year.id, series: "A", date: "2090-03-15", rows: [{ account: first, debit: 500n }] });
    await begin(setter, { company: books.company, ...someUser() });
    const set = finish(setter, async () => {
      await rename(second);
      await rename(first);
    });
    await untilWaitingForLock(watcher, setterPid);
    const written = finish(writer, () => writeRow(writer, books.company, voucher.id, { account: second, credit: 500n }));
    expect([await set, await written]).toEqual([undefined, undefined]);
    expect((await rowsOf(watcher, books.company, voucher.id)).map((row) => row.account_number)).toEqual([first, second]);
  });

  // The other way round: a transaction that books first holds the company's
  // turn with the others, and its change of the series then waits for every
  // other open change of a voucher. A booking in the same series waits for
  // the first booking's counter, so the two wait in a circle, and PostgreSQL
  // rolls one of them back. So a caller that makes such a change and changes
  // a voucher in the same transaction tries again on 40P01.
  it("deadlocks a booking with a transaction that books in the same series and then changes the series", async () => {
    const books = await addBooks(watcher);
    const [setter, writer] = await Promise.all([db.connect("app"), db.connect("app")]);
    const writerPid = await backendPid(writer);
    await begin(setter, { company: books.company, ...who });
    await booking(setter, books);
    await begin(writer, { company: books.company, ...who });
    const written = finish(writer, () => booking(writer, books));
    await untilWaitingForLock(watcher, writerPid);
    const set = finish(setter, () => setter.query(RENAME_SERIES, [books.year.id]));
    const codes = [await set, await written].map((error) => (error as { code?: unknown } | undefined)?.code);
    expect(codes.filter((code) => code === DEADLOCK_DETECTED)).toHaveLength(1);
    expect(codes.filter((code) => code === undefined)).toHaveLength(1);
  });

  // A change of a voucher that is there locks the voucher's row before it
  // takes the company's turn: an UPDATE or a DELETE as its statement's
  // target, a new or changed row through its trigger, and the caller's lock
  // of the voucher (LOCK_VOUCHER). So a transaction that holds the turn alone
  // from a change of a year, a series, an account or a lock, and then changes
  // that voucher, waits for the voucher's row, while the other change of the
  // voucher holds the row and waits for it at the turn: the two wait in a
  // circle, and PostgreSQL rolls one of them back. So a caller that makes
  // such a change and then changes a voucher in the same transaction tries
  // again on 40P01.
  const NEW_TEXT = "UPDATE ledger.vouchers SET description = 'Ny text' WHERE id = $1";
  const OTHER_TEXT = "UPDATE ledger.vouchers SET description = 'Annan text' WHERE id = $1";
  const EARLY_LOCK = "INSERT INTO ledger.period_locks (company_id, scope, end_date) VALUES ($1, 'all', '2090-01-31')";
  type Step = (client: Client, books: Books, voucher: Voucher) => Promise<unknown>;
  const lockedFirst =
    (step: Step): Step =>
    async (client, books, voucher) => {
      await client.query(LOCK_VOUCHER, [voucher.id]);
      return step(client, books, voucher);
    };
  const rowText: Step = (client, _books, voucher) => client.query(TEXT, [voucher.id]);
  const twoRows: Step = async (client, books, voucher) => {
    await writeRow(client, books.company, voucher.id, { account: 6110, debit: 100n });
    await writeRow(client, books.company, voucher.id, { account: 1930, credit: 100n });
  };
  it.each<[string, Step, Step, Step]>([
    [
      "sets a lock date, then changes the voucher's text, with a change of the same text",
      (client, books) => client.query(EARLY_LOCK, [books.company]),
      (client, _books, voucher) => client.query(NEW_TEXT, [voucher.id]),
      (client, _books, voucher) => client.query(OTHER_TEXT, [voucher.id]),
    ],
    [
      "changes an account, then a row's text, with a change of the row's text",
      (client, books) => client.query(RENAME_ACCOUNT, [books.year.id]),
      lockedFirst(rowText),
      lockedFirst(rowText),
    ],
    [
      "makes the fiscal year the default, then adds two rows, with two new rows",
      (client, books) => client.query("UPDATE ledger.fiscal_years SET is_default = true WHERE id = $1", [books.year.id]),
      lockedFirst(twoRows),
      lockedFirst(twoRows),
    ],
    [
      "changes the series, then deletes the voucher, with a change of a row's text",
      (client, books) => client.query(RENAME_SERIES, [books.year.id]),
      lockedFirst(rowText),
      (client, _books, voucher) => client.query("DELETE FROM ledger.vouchers WHERE id = $1", [voucher.id]),
    ],
  ])("deadlocks a change of a voucher with a transaction that %s", async (_case, first, write, second) => {
    const books = await addBooks(watcher);
    const voucher = await bookVoucher(watcher, books.company, { year: books.year.id, series: "A", date: "2090-03-15", rows: balanced(2000n) }, who);
    const [setter, writer] = await Promise.all([db.connect("app"), db.connect("app")]);
    const writerPid = await backendPid(writer);
    await begin(setter, { company: books.company, ...someUser() });
    await first(setter, books, voucher);
    await begin(writer, { company: books.company, ...who });
    const written = finish(writer, () => write(writer, books, voucher));
    await untilWaitingForLock(watcher, writerPid);
    const set = finish(setter, () => second(setter, books, voucher));
    const codes = [await set, await written].map((error) => (error as { code?: unknown } | undefined)?.code);
    expect(codes.filter((code) => code === DEADLOCK_DETECTED)).toHaveLength(1);
    expect(codes.filter((code) => code === undefined)).toHaveLength(1);
  });

  // A SELECT that locks a row for update runs no trigger, so it locks the
  // row before its transaction has the company's turn. A booking then takes
  // the turn with the others and waits for that row, and the later change of
  // the row waits for the booking at the turn: the two wait in a circle. So
  // a caller changes such a row with UPDATE ... RETURNING, and never locks it
  // for update with a SELECT first.
  it.each([
    [
      "the series",
      "SELECT 1 FROM ledger.voucher_series WHERE fiscal_year_id = $1 AND code = 'A' FOR UPDATE",
      RENAME_SERIES,
    ],
    [
      "an account of the booking",
      "SELECT 1 FROM ledger.accounts WHERE fiscal_year_id = $1 AND number = 6110 FOR NO KEY UPDATE",
      "UPDATE ledger.accounts SET description = 'Kontorsmaterial' WHERE fiscal_year_id = $1 AND number = 6110",
    ],
  ])("deadlocks a booking with a transaction that locks %s with a SELECT for update, and then changes it", async (_case, select, change) => {
    const books = await addBooks(watcher);
    const [setter, writer] = await Promise.all([db.connect("app"), db.connect("app")]);
    const writerPid = await backendPid(writer);
    await begin(setter, { company: books.company, ...someUser() });
    await setter.query(select, [books.year.id]);
    await begin(writer, { company: books.company, ...who });
    const written = finish(writer, () => booking(writer, books));
    await untilWaitingForLock(watcher, writerPid);
    const set = finish(setter, () => setter.query(change, [books.year.id]));
    const codes = [await set, await written].map((error) => (error as { code?: unknown } | undefined)?.code);
    expect(codes.filter((code) => code === DEADLOCK_DETECTED)).toHaveLength(1);
    expect(codes.filter((code) => code === undefined)).toHaveLength(1);
  });
});
