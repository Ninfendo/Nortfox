// SPDX-License-Identifier: AGPL-3.0-only

// The steps of the test against BankID's test environment (slice 2f, issue
// section 11, item 5; plan 2.18), which apps/server/live/bankid.live.test.ts
// runs against BankID's test environment in its own workflow, and
// modules/auth/bankid/live-steps.test.ts against the stand-in of BankID's
// relying party API in every run. One order for another device, from a
// made-up address of the documentation range, with the login's text for the
// BankID app; a collect after BankID's two seconds, which must be pending
// with a hint code of the pending set; and a cancel. They print nothing of
// the order's tokens. Test support only.

import { setTimeout as delay } from "node:timers/promises";
import { expect } from "vitest";
import type { BankIdProvider } from "../src/modules/auth/bankid/provider.ts";
import { loginText } from "../src/modules/auth/bankid/texts.ts";

/** BankID's hint codes of a pending order (its Collect page, and issue section 9's table). */
export const PENDING_HINT_CODES: readonly string[] = [
  "outstandingTransaction",
  "noClient",
  "started",
  "userSign",
  "processing",
  "userMrtd",
  "userFace",
  "userStepUp",
  "userCallConfirm",
];

/** The made-up address the order starts from: of the documentation range 192.0.2.0/24. */
export const LIVE_START_ADDRESS = "192.0.2.10";

/** How long the steps wait between the start and the collect: BankID's two seconds. */
export const LIVE_WAIT_MS = 2_000;

/** Starts an order through `provider`, collects it as pending with a pending hint code after `wait`, and cancels it. Gives the hint code. */
export async function startCollectCancel(provider: BankIdProvider, wait: (ms: number) => Promise<unknown> = delay): Promise<string> {
  const started = await provider.start({ endUserIp: LIVE_START_ADDRESS, kind: "other-device", userVisibleData: loginText() });
  await wait(LIVE_WAIT_MS);
  const collected = await provider.collect(started.orderRef);
  expect(collected.status).toBe("pending");
  const hintCode = "hintCode" in collected ? collected.hintCode : undefined;
  expect(PENDING_HINT_CODES).toContain(hintCode);
  await provider.cancel(started.orderRef);
  return String(hintCode);
}
