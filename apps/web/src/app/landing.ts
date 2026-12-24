// SPDX-License-Identifier: AGPL-3.0-only

// Where a page outside the app sends the person next, and the notice that
// page shows there (docs/design/screens/login.md, sections 3, 7 and 9):
// after "Koppla ihop med befintligt NortFox ID", the company picker with
// "Du är nu med i {företag}."; after a reset or a recovery, the login page
// with its notice; after a new NortFox ID's secret, the login page alone.
// The router keeps it in memory (router.tsx), never in history state or in
// storage, and takes the person there as soon as the session's routes hold
// the page: the picker once the session has the sign-in, the login page
// once it has ended, also when the server ended it, so a 401 or a read of
// the session brings it. A page that reads the session next, as "Koppla
// ihop" does after its sign-in, says so: the router then waits for that
// read, so the picker of a session that the sign-in replaced never shows.
// When the read finds no session, the login page shows the notice in the
// picker's place: what the page did is done, and the person signs in again.

import type { Message } from "@nortfox/i18n";

/** The next page and its notice. */
export interface Landing {
  readonly path: "/login" | "/companies";
  readonly notice?: Message | undefined;
  /** The page reads the session next: the router moves only once the session has changed since the landing was given. */
  readonly afterRead?: boolean | undefined;
}

/** Gives the router the next page and its notice. */
export type Land = (landing: Landing) => void;
