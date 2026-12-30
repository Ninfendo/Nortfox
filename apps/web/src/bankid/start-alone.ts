// SPDX-License-Identifier: AGPL-3.0-only

// Two starts of a page never run at once, whatever their orders are for: a
// sign-in (login-order.ts) or a change of the person's NortFox ID
// (me/verification/verification-order.ts). The person may close the view
// and open it again while its first start still runs.
//
// The login cookie binds a sign-in's order to the browser, and a browser
// that has none gets one with the start's answer. Two starts that both left
// without it would get one each, and the answer that came last would take
// the other order's cookie away, so no call could find that order again. And
// each start cancels the order before it at the server, so two that ran
// beside each other could reach it in the wrong order, and the one that the
// view shows would be the cancelled one. So a start waits for the one that
// runs, and carries its cookie.

import type { BankIdOrder, Operations } from "@nortfox/client";
import { CallFailed } from "../api/call.ts";

/** The start of each client's that runs now, as a promise that ends with it, however it ends. */
const running = new WeakMap<Operations, Promise<void>>();

/** Has `send` start an order once no other start of the page runs, if the view still wants it then. */
export async function startAlone(client: Operations, send: () => Promise<BankIdOrder>, wanted: () => boolean): Promise<BankIdOrder> {
  for (let other = running.get(client); other !== undefined; other = running.get(client)) {
    await other;
    if (!wanted()) {
      // Nobody hears it: the view has gone, or has another order.
      throw new CallFailed({ kind: "server-failed" });
    }
  }
  const start = send();
  const ended = () => {
    running.delete(client);
  };
  running.set(client, start.then(ended, ended));
  return start;
}
