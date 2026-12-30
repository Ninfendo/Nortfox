// SPDX-License-Identifier: AGPL-3.0-only

// What each section of Hantera NortFox ID opens over the page or in it, for
// the specs that every page passes through: the layout's, axe's and the
// requests' spec (issue #148, X5, X7 and X8). Each spec has a test for each
// section, so none comes near the 30 seconds that a test has. Kopplade
// konton of Säkerhet has one of its own: each of its openings loads the page
// once more, with a made-up provider.

import { PRIVACY_OPENINGS } from "./deletion.ts";
import { LINKS_OPENINGS } from "./linked-accounts.ts";
import { PERSONAL_OPENINGS, type Opening } from "./personal.ts";
import { SECURITY_OPENINGS } from "./security.ts";

/** The sections that open something, each with what it opens, and the card that needs a provider. */
export const OPENED: readonly { readonly section: string; readonly openings: readonly Opening[] }[] = [
  { section: "Personuppgifter", openings: PERSONAL_OPENINGS },
  { section: "Säkerhet", openings: SECURITY_OPENINGS },
  { section: "Kopplade konton", openings: LINKS_OPENINGS },
  { section: "Data och integritet", openings: PRIVACY_OPENINGS },
];
