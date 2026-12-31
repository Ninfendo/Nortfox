// SPDX-License-Identifier: AGPL-3.0-only

// The server's half of a change that BankID verifies, made up (issue #148,
// The verification, item 5): the two operations of its order, for the made-up
// client (fake-client.ts), beside those of a sign-in (bankid.ts), with the
// same made-up ids and codes. By itself each start gives a new order and each
// collect says that it waits, with another QR code. The call that cancels an
// order is not here: the pages of /me never make it, so a test fails when
// they do. Beside it is what the person sees of the choice in the
// verification dialog, by the words that they read, and the way to it from
// the row Namn.

import type { BankIdOrder, BankIdVerificationStatus, Operations } from "@nortfox/client";
import { expect } from "vitest";
import { page, userEvent } from "vitest/browser";
import { APART_MS } from "../src/me/shared/second-press.ts";
import { orderId, qrCode } from "./bankid.ts";
import { SESSION, refusal } from "./fake-client.ts";
import { field, open, password } from "./personal-rows.ts";

/** What a start sends. */
type StartBody = Parameters<Operations["startBankIdVerification"]>[0];

export interface VerificationServer {
  /** The two operations, for the test's client. */
  readonly operations: Pick<Operations, "startBankIdVerification" | "collectBankIdVerification">;
  /** Each start, with what it sent and its idempotency key. */
  readonly starts: { readonly body: StartBody; readonly key: string }[];
  /** Each collect, with the number of its order, what it sent beside the id, and the names of its options. */
  readonly collects: { readonly number: number; readonly body: object; readonly options: readonly string[] }[];
  /** Each call in order, such as "start 1" and "collect 1". */
  readonly calls: string[];
  /** Answers the start of the order `number`, with the order that a start gives by itself. */
  start: (order: BankIdOrder, number: number) => Promise<BankIdOrder>;
  /** Answers a collect of the order `number`, with the answer that a collect gives by itself. */
  collect: (pending: BankIdVerificationStatus, number: number) => Promise<BankIdVerificationStatus>;
}

/** A made-up server whose orders wait for the person's app. */
export function verificationServer(): VerificationServer {
  const server: VerificationServer = {
    starts: [],
    collects: [],
    calls: [],
    start: (order) => Promise.resolve(order),
    collect: (pending) => Promise.resolve(pending),
    operations: {
      startBankIdVerification: (body, { idempotencyKey }) => {
        const number = server.starts.push({ body, key: idempotencyKey });
        server.calls.push(`start ${String(number)}`);
        return server.start({ orderId: orderId(number), kind: body.kind, qrData: qrCode(number, 0) }, number);
      },
      collectBankIdVerification: ({ orderId: id, ...body }, options = {}) => {
        const number = Number(id.slice(orderId(0).length - 1));
        server.collects.push({ number, body, options: Object.keys(options) });
        server.calls.push(`collect ${String(number)}`);
        const count = server.collects.filter((one) => one.number === number).length;
        return server.collect({ status: "pending", hintCode: "outstandingTransaction", qrData: qrCode(number, count) }, number);
      },
    },
  };
  return server;
}

/** The person has signed in the app: each collect from now on says that its order is complete. */
export function signs(server: VerificationServer): void {
  server.collect = () => Promise.resolve({ status: "complete" });
}

/** The person of SESSION in a session from a BankID login. */
export const BANKID_SESSION = { ...SESSION, method: "bankid" } as const;

/** The text of a session from a BankID login, in a dialog that has none of its own. */
export const EITHER = "För att en ändring av dina uppgifter på ditt NortFox ID ska genomföras krävs det att du verifierar din inloggning med antingen e-legitimation eller lösenord.";
/** The one text of an order that failed. */
export const ORDER_FAILED = "BankID-verifieringen avbröts eller misslyckades. Försök igen eller använd lösenord.";
/** What the dialog's status says from the first code on. */
export const WAITS_FOR_BANKID = "Väntar på BankID.";

/** A refusal that says that the order is unknown, used or another change's: at /orderId of a collect, at /verification of the change. */
export const notVerified = (pointer: "/orderId" | "/verification") => refusal(422, "verification-failed", "Made-up detail of verification-failed.", { pointer });

const button = (name: string) => page.getByRole("dialog").getByRole("button", { name, exact: true });

/** What the dialog shows of the choice. */
export const choice = {
  /** Chooses BankID. */
  bankId: () => button("Verifiera med BankID"),
  /** Goes back to the password. */
  password: () => button("Använd lösenord i stället"),
  /** The line that names the dialog's primary button. */
  chosen: (primary = "Verifiera") => page.getByRole("dialog").getByText(`Du verifierar med BankID när du väljer ${primary}.`, { exact: true }),
  /** The QR code. */
  code: () => page.getByRole("dialog").getByRole("img", { name: "QR-kod för BankID", exact: true }),
  /** What the QR code draws now, which is another path for another text. */
  drawn: () => choice.code().element().querySelector("path")?.getAttribute("d"),
  /** What the dialog's status says. */
  said: () => page.getByRole("dialog").getByRole("status").element().textContent,
  /** What the dialog says at its top of an order that failed, or of a change that was not made. */
  alert: () => page.getByRole("dialog").getByRole("alert"),
};

/** The primary button of the dialog that is open. */
export const primary = (name = "Verifiera") => button(name);

/** Lets the time pass in which a press at the same place is the second half of a double one (me/shared/second-press.ts). */
export const secondPressPassed = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, APART_MS);
  });

/** What the row Namn saves once `asksForName` has typed. */
export const NEW_NAME = { firstName: "Elina", lastName: "Sten Kilvant" } as const;

/** Opens the dialog of the row Namn with another first name, on Personuppgifter. */
export async function asksForName(): Promise<void> {
  await open("Ändra namn");
  await userEvent.fill(field("Förnamn"), NEW_NAME.firstName);
  await userEvent.keyboard("{Enter}");
  await expect.element(password()).toHaveFocus();
}

/** Chooses BankID in the dialog that is open. */
export async function choosesBankId(): Promise<void> {
  await userEvent.click(choice.bankId());
  await expect.element(choice.password()).toHaveFocus();
}

/** Chooses BankID and starts its order in the dialog that is open, and waits for the first code. */
export async function startsOrder(name = "Verifiera"): Promise<void> {
  await choosesBankId();
  await userEvent.click(primary(name));
  await expect.element(choice.code()).toBeVisible();
}
