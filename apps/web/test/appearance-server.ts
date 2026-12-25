// SPDX-License-Identifier: AGPL-3.0-only

// A made-up client whose server keeps one person's appearance values, as
// the real one does: getMyAppearance answers what was saved last, or the
// default when nothing is, updateMyAppearance saves every value and
// resetMyAppearance takes the person's own away. A test reads what was sent
// and with which key, and may answer a save or a reset itself.

import type { AppearanceValues, MyAppearance, Operations } from "@nortfox/client";
import { DEFAULT_APPEARANCE } from "@nortfox/engine";
import { vi } from "vitest";
import { COMPANY, MY_APPEARANCE, SESSION_IN_COMPANY, companiesPage, fakeClient, meIn } from "./fake-client.ts";

interface Key {
  readonly idempotencyKey: string;
}
type Save = (values: AppearanceValues, options: Key) => Promise<MyAppearance>;
type Reset = (options: Key) => Promise<void>;

/** The values of a person who has saved these, and the default for the rest. */
export function ownAppearance(values: Partial<AppearanceValues>): MyAppearance {
  return { source: "own", values: { ...DEFAULT_APPEARANCE, ...values } };
}

/** A client in COMPANY for a person who has saved `saved`; `more` replaces its methods or adds to them. */
export function appearanceServer(saved: MyAppearance = MY_APPEARANCE, more: Partial<Operations> = {}) {
  let now = saved;
  const updateMyAppearance = vi.fn<Save>((values) => {
    now = { source: "own", values };
    return Promise.resolve(now);
  });
  const resetMyAppearance = vi.fn<Reset>(() => {
    now = MY_APPEARANCE;
    return Promise.resolve();
  });
  const client = fakeClient({
    getSession: () => Promise.resolve(SESSION_IN_COMPANY),
    getMe: () => Promise.resolve(meIn(SESSION_IN_COMPANY, [])),
    getMyAppearance: () => Promise.resolve(now),
    updateMyAppearance,
    resetMyAppearance,
    listCompanies: () => Promise.resolve(companiesPage([COMPANY])),
    listRecentCompanies: () => Promise.resolve({ companies: [] }),
    ...more,
  });
  return { client, updateMyAppearance, resetMyAppearance };
}
