// SPDX-License-Identifier: AGPL-3.0-only

// The browser's other tabs (plan 2.1 and D41; issue #13, T1). The session is
// the browser's, so a sign-in, a company choice and a logout in one tab
// reach its other tabs at once: the tab tells them on a BroadcastChannel,
// once its call has succeeded. That is no server call, and the news holds
// no data: a tab that hears it reads the session from the server itself
// (session.tsx). One channel serves the tab both ways, so a tab never hears
// its own news.

/** What a tab tells the others. */
export type TabNews = "signed-in" | "company" | "signed-out";

/** The channel's name, which every tab of the site opens. */
export const TAB_CHANNEL = "nortfox:session";

const NEWS: readonly string[] = ["signed-in", "company", "signed-out"] satisfies readonly TabNews[];

/** The tab's end of the channel: it tells the other tabs, and hears them until it closes. */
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
