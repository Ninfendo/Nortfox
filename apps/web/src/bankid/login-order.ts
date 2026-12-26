// SPDX-License-Identifier: AGPL-3.0-only

// The calls of a BankID sign-in (issue #153, section 9), for the order that
// use-order.ts keeps. A collect that says that the order is complete has set
// the session's cookie, and so has a right password at the first login's
// password step: both tell the idle warning so (api/call.ts), and only they.
// The page then reads the session, as after any sign-in. No authorization
// request goes with the start: the consent page, where one waits, offers no
// BankID (login/sign-in-buttons.tsx).

import type { Operations } from "@nortfox/client";
import { call } from "../api/call.ts";
import type { OrderUse } from "./use-order.ts";

/** A sign-in with BankID; `signedIn` reads the session that it gave, as useSession's does. */
export function loginOrder(client: Operations, signedIn: () => Promise<void>): OrderUse {
  return {
    start: (kind) => call((options) => client.startBankIdLogin({ kind }, options)),
    collect: (orderId, body) => call((options) => client.collectBankIdLogin({ orderId, ...body }, options), { signsIn: ({ status }) => status === "complete" }),
    cancel: (orderId) => call((options) => client.cancelBankIdLogin({ orderId }, options)),
    confirm: (orderId, password) => call((options) => client.confirmBankIdLogin({ orderId, password }, options), { signsIn: () => true }),
    complete: signedIn,
  };
}
