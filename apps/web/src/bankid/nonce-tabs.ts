// SPDX-License-Identifier: AGPL-3.0-only

// How the nonce of a BankID order for this device reaches the order (issue
// #153, section 9, "This device", items 3 and 4). Once the person is done the
// BankID app opens the return URL, with the nonce in its fragment: in the tab
// that started the order, or in a new one. The page that it opens reads the
// nonce from its address and gives it here (nonce-return.tsx), and the page
// that keeps an order hears it (use-order.ts), and says that it has it.
//
// Both go on a BroadcastChannel of BankID's own, beside the one of the
// session's news (app/tabs.ts), which holds no data. A message reaches every
// other end in the browser, those of the same tab too, so a nonce comes to an
// order in the tab that the app opened and to one in another tab in one way.
// The channel keeps nothing, and only the pages of this site hear it. A
// nonce is taken by every order that waits for one of its purpose: at most
// one of them lives at the server, which cancels a browser's order when it
// starts another, so a tab whose order has been cancelled keeps the nonce
// from no other.
//
// A tab that the browser holds still, as a phone does with one that nobody
// sees, answers when it runs again. The page that gave the nonce does not
// wait for it longer than a second, and the order has its nonce then too.
//
// A hidden tab that does run gets the channel's messages at once, but its own
// waits end late, by up to a minute. So the tab that shows that the sign-in
// goes on in another one (other-tab.tsx) reminds that one each second, and an
// order whose wait for its next question is over asks then. The reminder
// holds no nonce, so it gives none to an order that is not its own.
//
// The login page reads this at each address, so it is in the web app's first
// file, and the order's own file imports it from there.

import { openEnd } from "../app/tabs.ts";

/** What a BankID order is for: a nonce comes only to an order of its own purpose. */
export type NoncePurpose = "login" | "verification";

/** The channel's name, which every tab of the site opens. */
export const NONCE_CHANNEL = "nortfox:bankid";

/** How long a tab waits for another one to say that it has taken a nonce. */
const ANSWER_WITHIN_MS = 1_000;

/** How often a tab reminds the one that has its nonce. */
const REMINDS_EVERY_MS = 1_000;

/** The page's wait for that answer. A test replaces it. */
export const answerWait: { start: (end: () => void, ms: number) => number; stop: (wait: number) => void } = {
  start: (end, ms) => window.setTimeout(end, ms),
  stop: (wait) => {
    window.clearTimeout(wait);
  },
};

/** Whether a value has the form of the server's nonce. */
function isNonce(value: unknown): value is string {
  return typeof value === "string" && /^nfn_[\w-]{43}$/u.test(value);
}

/** The nonce in the fragment of a return URL, or none when it is anything else, such as the skip link's #content. */
export function nonceIn(hash: string): string | undefined {
  const nonce = /^#nonce=(.+)$/su.exec(hash)?.[1];
  return isNonce(nonce) ? nonce : undefined;
}

/** Gives a nonce to the order of its purpose, in whichever tab: whether a page has said within a second that it took it. */
export function giveNonce(purpose: NoncePurpose, nonce: string): Promise<boolean> {
  return new Promise((resolve) => {
    const end = (isTaken: boolean) => {
      answerWait.stop(wait);
      close();
      resolve(isTaken);
    };
    const { tell, close } = openEnd(NONCE_CHANNEL, (message) => {
      if ("taken" in message && message.taken === nonce) {
        end(true);
      }
    });
    const wait = answerWait.start(() => {
      end(false);
    }, ANSWER_WITHIN_MS);
    tell({ purpose, nonce });
  });
}

/** Hears the nonces of a purpose, from this tab and the others, and says that each is taken, and hears the reminders of a tab that waits for this one, until the function that it gives back is called. */
export function hearNonce(purpose: NoncePurpose, take: (nonce: string) => void, reminded: () => void): () => void {
  const { tell, close } = openEnd(NONCE_CHANNEL, (message) => {
    if (!("purpose" in message) || message.purpose !== purpose) {
      return;
    }
    if ("nonce" in message && isNonce(message.nonce)) {
      take(message.nonce);
      tell({ taken: message.nonce });
    } else if ("waits" in message) {
      reminded();
    }
  });
  return close;
}

/** Reminds the orders of a purpose, in whichever tab, that the person waits for them here, each second until the function that it gives back is called. */
export function remindOrders(purpose: NoncePurpose): () => void {
  const { tell, close } = openEnd(NONCE_CHANNEL, () => undefined);
  const reminder = window.setInterval(() => {
    tell({ purpose, waits: true });
  }, REMINDS_EVERY_MS);
  return () => {
    window.clearInterval(reminder);
    close();
  };
}
