// SPDX-License-Identifier: AGPL-3.0-only

// The calls of a BankID order that verifies one change of the person's
// NortFox ID (issue #148, The verification, item 5), for the order that
// use-order.ts keeps. The start gives the operation and exactly the change,
// the body of its write without the verification, and the person approves
// that change alone in the app. Each start has a key of its own, also the
// one that takes the place of an order that nobody has scanned: an answer
// that holds a secret is given once. A collect takes no key. A start waits
// for the one that runs (bankid/start-alone.ts).
//
// Nothing here ends an order: the call for that, and the first login's
// password step, are not this one's. Slice 2f's last part gives `cancel` its
// call, and an order for this device its path back in `start`.

import type { Operations } from "@nortfox/client";
import { CallFailed, call, failureOf, type Failure } from "../../api/call.ts";
import { startAlone } from "../../bankid/start-alone.ts";
import type { OrderUse } from "../../bankid/use-order.ts";

/** What an order verifies: an operation, and the change that its write makes. */
export type OrderedChange = Pick<Parameters<Operations["startBankIdVerification"]>[0], "operation" | "change">;

/** The place that a refusal of the start points at, as the change's own refusal names it: /firstName for /change/firstName. */
const inChange = (pointer: string): string => pointer.replace(/^\/change(?=\/)/u, "");

/** A failure of the start, whose fields are named as the change's own refusal names them, so that who shows the one shows the other. */
function ofChange(failure: Failure): Failure {
  if (failure.kind !== "refused") {
    return failure;
  }
  const { pointer, errors, ...problem } = failure.problem;
  return {
    ...failure,
    problem: {
      ...problem,
      ...(pointer === undefined ? {} : { pointer: inChange(pointer) }),
      ...(errors === undefined ? {} : { errors: errors.map((error) => ({ ...error, pointer: inChange(error.pointer) })) }),
    },
  };
}

/** An order that verifies the change; `complete` sends the change with the order's id, and never rejects. */
export function verificationOrder(client: Operations, { operation, change }: OrderedChange, complete: (orderId: string) => Promise<void>): OrderUse {
  return {
    purpose: "verification",
    start: (kind, wanted) =>
      startAlone(client, () => call(({ signal }) => client.startBankIdVerification({ operation, change, kind }, { signal, idempotencyKey: crypto.randomUUID() })), wanted).catch((error: unknown) => {
        throw new CallFailed(ofChange(failureOf(error)));
      }),
    collect: (orderId, body) => call((options) => client.collectBankIdVerification({ orderId, ...body }, options)),
    cancel: () => Promise.resolve(),
    confirm: () => Promise.resolve(),
    complete,
  };
}
