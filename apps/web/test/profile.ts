// SPDX-License-Identifier: AGPL-3.0-only

// What the tests of Hantera NortFox ID, the pages of /me, share (issue
// #148): the texts that those pages show, the first file's and their own
// (@nortfox/i18n/me), and a made-up client of the person on them. A test
// gives the calls that its page makes beyond getSession, getMe and
// getOperatorLinks, which every section makes, and getLoginMethods, which
// Personuppgifter, Säkerhet and the link page make: getOperatorLinks answers
// that the install has set no address, and getLoginMethods that it has no way
// to sign in but the password. Any other call fails the test. The pages load
// in a file of their own, and this module imports that file, so it is there
// before the first test, and no test's wait holds the load.

import type { Operations, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { withMeTexts } from "@nortfox/i18n/me";
import { TAB_CHANNEL, type TabNews } from "../src/app/tabs.ts";
import "../src/me/routes.tsx";
import { MY_APPEARANCE, NO_LINKS, NO_METHODS, SESSION, companiesPage, fakeClient, meIn } from "./fake-client.ts";

/** The texts of the pages of /me, by the language. */
export const ME_TEXTS = { sv: withMeTexts(translator("sv", sv)), en: withMeTexts(translator("en", en)) } as const;

/** A client of the person of `session` on the pages of /me: getSession, getMe, getOperatorLinks with nothing set, getLoginMethods with no BankID and no provider, and what the test gives. */
export function profileClient(session: Session = SESSION, more: Partial<Operations> = {}): Operations {
  return fakeClient({
    getSession: () => Promise.resolve(session),
    getMe: () => Promise.resolve(meIn(session, [])),
    getOperatorLinks: () => Promise.resolve(NO_LINKS),
    getLoginMethods: () => Promise.resolve(NO_METHODS),
    ...more,
  });
}

/** Another tab of the browser tells this one that the session has changed: the page reads the session, as the test's client then answers it. */
export function anotherTabTells(news: TabNews): void {
  const other = new BroadcastChannel(TAB_CHANNEL);
  other.postMessage({ news });
  other.close();
}

/** What the frame and the company picker's page read, for a test that comes from one of them or goes to it. */
export const BESIDE_THE_PROFILE: Partial<Operations> = {
  getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
  listCompanies: () => Promise.resolve(companiesPage([])),
  listRecentCompanies: () => Promise.resolve({ companies: [] }),
};
