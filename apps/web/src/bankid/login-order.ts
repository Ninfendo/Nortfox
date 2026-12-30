// SPDX-License-Identifier: AGPL-3.0-only

// The calls of a BankID sign-in (issue #153, section 9), for the order that
// use-order.ts keeps. A collect that says that the order is complete has set
// the session's cookie, and so has a right password at the first login's
// password step: both tell the idle warning so (api/call.ts), and only they.
// The page then reads the session, as after any sign-in. No authorization
// request goes with the start: the consent page, where one waits, offers no
// BankID (login/sign-in-buttons.tsx). An order for this device starts with the
// path that the BankID app comes back to (return-path.ts); one for another
// device has none, and the server would refuse it. A start waits for the one
// that runs, and carries its cookie (start-alone.ts).

import type { Operations } from "@nortfox/client";
import { call } from "../api/call.ts";
import { returnPathOf } from "./return-path.ts";
import { startAlone } from "./start-alone.ts";
import type { OrderKind, OrderUse } from "./use-order.ts";

/** What a start sends. */
type StartBody = Parameters<Operations["startBankIdLogin"]>[0];

/** What the start of an order of the kind sends from the page at `path`. */
function startBody(kind: OrderKind, path: string): StartBody {
  const returnPath = kind === "this-device" ? returnPathOf(path) : undefined;
  return returnPath === undefined ? { kind } : { kind, returnPath };
}

/** A sign-in with BankID on the page at `path`, its path with its query; `signedIn` reads the session that it gave, as useSession's does. */
export function loginOrder(client: Operations, signedIn: () => Promise<void>, path: string): OrderUse {
  return {
    purpose: "login",
    start: (kind, wanted) => startAlone(client, () => call((options) => client.startBankIdLogin(startBody(kind, path), options)), wanted),
    collect: (orderId, body) => call((options) => client.collectBankIdLogin({ orderId, ...body }, options), { signsIn: ({ status }) => status === "complete" }),
    cancel: (orderId) => call((options) => client.cancelBankIdLogin({ orderId }, options)),
    confirm: (orderId, password) => call((options) => client.confirmBankIdLogin({ orderId, password }, options), { signsIn: () => true }),
    complete: signedIn,
  };
}
