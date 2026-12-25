// SPDX-License-Identifier: AGPL-3.0-only

// The browser's other tabs (plan 2.1 and D41; issue #13, T1). The session is
// the browser's, so a sign-in, a company choice and a logout in one tab
// reach its other tabs at once: the tab tells them on a BroadcastChannel,
// once its call has succeeded. So does an end of the session that the read
// after a leave finds, once: the leave may have ended it (D31). And so does
// a 401 of the person's own logout: the session had ended, as when the
// answer of a logout that the server took was lost and "Försök igen" met
// the end that it made (person-actions.tsx). No other
// 401 tells a tab. A tab that hears of an end passes it on only while a
// leave of its own waits for that read, and then once, and no tab logs out
// by itself, so two tabs never
// echo each other. The news is no server call, and holds no data: a tab
// that hears it reads the session from the server itself (session.tsx).
// One channel serves the tab both ways, so a tab never hears its own news.
// The session's idle time is the browser's too, so a tab also tells when
// each of its calls left that the server counts for it and answered with
// success (plan 2.9, D53). The idle warning (idle.tsx) tells and hears these
// times on an end of its own, and they make no tab read anything.

/** What a tab tells the others. */
export type TabNews = "signed-in" | "company" | "signed-out";

/** The channel's name, which every tab of the site opens. */
export const TAB_CHANNEL = "nortfox:session";

const NEWS: readonly string[] = ["signed-in", "company", "signed-out"] satisfies readonly TabNews[];

/** The tab's end of the channel for its news: it tells the other tabs, and hears them until it closes. */
export interface Tabs {
  readonly tell: (news: TabNews) => void;
  readonly close: () => void;
}

/** Opens the tab's end of the channel. `heard` gets each news of another tab, and nothing else that comes on it. */
export function openTabs(heard: (news: TabNews) => void): Tabs {
  const channel = new BroadcastChannel(TAB_CHANNEL);
  channel.addEventListener("message", (event: MessageEvent<unknown>) => {
    const { data } = event;
    if (typeof data === "object" && data !== null && "news" in data && typeof data.news === "string" && NEWS.includes(data.news)) {
      heard(data.news as TabNews);
    }
  });
  return {
    tell: (news) => {
      channel.postMessage({ news });
    },
    close: () => {
      channel.close();
    },
  };
}

/** The tab's end of the channel for the times of the calls that count: it tells the other tabs one, and hears theirs until it closes. */
export interface CallTimes {
  readonly tell: (left: number) => void;
  readonly close: () => void;
}

/** Opens the tab's end of the channel for the times of the calls that count, each on Date.now()'s clock, which the browser's tabs share. */
export function openCallTimes(heard: (left: number) => void): CallTimes {
  const channel = new BroadcastChannel(TAB_CHANNEL);
  channel.addEventListener("message", (event: MessageEvent<unknown>) => {
    const { data } = event;
    if (typeof data === "object" && data !== null && "called" in data && typeof data.called === "number" && Number.isFinite(data.called)) {
      heard(data.called);
    }
  });
  return {
    tell: (left) => {
      channel.postMessage({ called: left });
    },
    close: () => {
      channel.close();
    },
  };
}
