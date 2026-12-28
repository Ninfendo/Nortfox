// SPDX-License-Identifier: AGPL-3.0-only

// The browser's other tabs (plan 2.1 and D41; issue #13, T1). The session is
// the browser's, so a sign-in, a company choice and a logout in one tab
// reach its other tabs at once: the tab tells them on a BroadcastChannel,
// once its call has succeeded. So does an end of the session that the read
// after a leave finds, once: the leave may have ended it (D31). And so does
// a 401 of the person's own logout: the session had ended, as when the
// answer of a logout that the server took was lost and "Försök igen" met
// the end that it made (person-actions.tsx). But when a page has signed a
// person in itself since that logout started, its 401 is of the session
// that the sign-in replaced (api/call.ts), and tells no tab. No other 401
// tells a tab. A tab that hears of an end passes it on only while a leave
// of its own waits for that read, and then once, and a tab logs out by
// itself only at the end of its own idle clock (idle.tsx), so two tabs never
// echo each other. The news is no server call, and holds no data: a tab that
// hears it reads the session from the server itself (session.tsx).
// One channel serves the tab both ways, so a tab never hears its own news.
// The session's idle time is the browser's too (plan 2.9, D53). So a tab
// also tells the others the idle time of each read of the session, which a
// change of the rule can have raised or lowered, and of each choice of a
// company; and each step of its calls that the server counts for it: a call
// that left, and how it ended. The idle warning (idle.tsx) tells and hears
// the calls on an end of its own, which hears the tab's own reads and
// choices too. Neither message makes a tab read anything.
// The nonce of a BankID order goes from tab to tab on a channel of its own,
// which does hold data (bankid/nonce-tabs.ts), so openEnd takes a name.

import type { Session } from "@nortfox/client";
import type { CountedCall, CountedListener } from "../api/call.ts";

/** What a tab tells the others. */
export type TabNews = "signed-in" | "company" | "signed-out";

/** The channel's name, which every tab of the site opens. */
export const TAB_CHANNEL = "nortfox:session";

const NEWS: readonly unknown[] = ["signed-in", "company", "signed-out"] satisfies readonly TabNews[];

/** A tab's end of the channel. */
interface End {
  readonly tell: (message: object) => void;
  readonly close: () => void;
}

/** Opens an end of the channel `name`. `heard` gets each message of another end that is an object. */
export function openEnd(name: string, heard: (message: object) => void): End {
  const channel = new BroadcastChannel(name);
  channel.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
    if (typeof data === "object" && data !== null) {
      heard(data);
    }
  });
  return {
    tell: (message) => {
      channel.postMessage(message);
    },
    close: () => {
      channel.close();
    },
  };
}

/** The idle time of a session that a tab has read or chosen, when the message tells one. */
function idleTimeoutOf(message: object): Session["idleTimeout"] | undefined {
  return "idleTimeout" in message && Number.isInteger(message.idleTimeout) ? (message.idleTimeout as Session["idleTimeout"]) : undefined;
}

/** The tab's end of the channel for its session: it tells the other tabs, and hears them until it closes. */
export interface Tabs {
  readonly tell: (news: TabNews) => void;
  readonly tellIdleTimeout: (idleTimeout: Session["idleTimeout"]) => void;
  readonly close: () => void;
}

/** Opens the tab's end of the channel. `heard` gets each news of another tab, `heardIdleTimeout` the idle time of each read and each choice there, and neither anything else that comes on it. */
export function openTabs(heard: (news: TabNews) => void, heardIdleTimeout: (idleTimeout: Session["idleTimeout"]) => void): Tabs {
  const { tell, close } = openEnd(TAB_CHANNEL, (message) => {
    if ("news" in message && NEWS.includes(message.news)) {
      heard(message.news as TabNews);
    }
    const idleTimeout = idleTimeoutOf(message);
    if (idleTimeout !== undefined) {
      heardIdleTimeout(idleTimeout);
    }
  });
  return {
    tell: (news) => {
      tell({ news });
    },
    tellIdleTimeout: (idleTimeout) => {
      tell({ idleTimeout });
    },
    close,
  };
}

/** The tab's end of the channel for the calls that count: it tells the other tabs of each step, and hears theirs until it closes. */
export interface CountedCalls {
  readonly tell: CountedListener;
  readonly close: () => void;
}

/**
 * Opens the tab's end of the channel for the calls that count, each with its
 * time on Date.now()'s clock, which the browser's tabs share. `heardSession`
 * runs when a tab, this one too, has read or chosen a session, which lives.
 */
export function openCountedCalls(heard: CountedListener, heardSession: () => void): CountedCalls {
  return openEnd(TAB_CHANNEL, (message) => {
    if ("at" in message && Number.isFinite(message.at)) {
      heard(message as CountedCall);
    }
    if (idleTimeoutOf(message) !== undefined) {
      heardSession();
    }
  });
}
