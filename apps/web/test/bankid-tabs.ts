// SPDX-License-Identifier: AGPL-3.0-only

// The browser's other tabs while a BankID order for this device waits for its
// nonce (src/bankid/nonce-tabs.ts): another tab's end of their channel, and
// the page's wait for an answer on it, held by the test, so that a slow
// machine decides nothing. A test that shows the whole hand-over renders the
// app twice instead: the two are two tabs to each other, since a
// BroadcastChannel brings a message to every other end in the browser.

import { onTestFinished, vi } from "vitest";
import { NONCE_CHANNEL, answerWait } from "../src/bankid/nonce-tabs.ts";

/** Opens another tab's end of the channel, until the test ends: what it hears, and a way to say anything there. */
export function anotherBankIdTab() {
  const channel = new BroadcastChannel(NONCE_CHANNEL);
  const heard: unknown[] = [];
  channel.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
    heard.push(data);
  });
  onTestFinished(() => {
    channel.close();
  });
  return {
    heard,
    say: (data: unknown) => {
      channel.postMessage(data);
    },
  };
}

/** Ends once every message that was said on the channel before has been heard. */
export async function allHeard(): Promise<void> {
  const from = new BroadcastChannel(NONCE_CHANNEL);
  const to = new BroadcastChannel(NONCE_CHANNEL);
  const last = crypto.randomUUID();
  await new Promise<void>((resolve) => {
    to.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
      if (data === last) {
        resolve();
      }
    });
    from.postMessage(last);
  });
  from.close();
  to.close();
}

/** Holds the page's waits for another tab's answer, until vi.restoreAllMocks(): how long each that runs is, and a way to end them all. */
export function holdAnswerWait() {
  const running = new Map<number, { readonly end: () => void; readonly ms: number }>();
  let next = 0;
  vi.spyOn(answerWait, "start").mockImplementation((end, ms) => {
    next += 1;
    running.set(next, { end, ms });
    return next;
  });
  vi.spyOn(answerWait, "stop").mockImplementation((wait) => {
    running.delete(wait);
  });
  return {
    running: () => [...running.values()].map(({ ms }) => ms),
    /** The time is over, and no tab has answered. */
    pass: () => {
      const waits = [...running.values()];
      running.clear();
      for (const { end } of waits) {
        end();
      }
    },
  };
}
