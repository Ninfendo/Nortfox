// SPDX-License-Identifier: AGPL-3.0-only

// The appearance of the person who is signed in in a page's browser, saved
// and taken away through the client, as another tab of theirs would (slice
// 2d, part 5). A spec changes a person's values this way when the change is
// not what it checks, and gives them back, since the values are the
// person's in every company and every later spec. The page's session must
// work in a company, and the page takes the values at its next load.

import { randomUUID } from "node:crypto";
import type { AppearanceValues, Operations } from "@nortfox/client";
import type { Page } from "@playwright/test";
import { sessionOf } from "./people.ts";
import { Jar, SESSION_COOKIE } from "./stack.ts";

/** The client of the page's session. */
async function clientOf(page: Page): Promise<Operations> {
  return new Jar({ [SESSION_COOKIE]: await sessionOf(page) }).client();
}

/** The values that the server holds for the page's person, and whether they are their own. */
export async function savedAppearance(page: Page) {
  return (await clientOf(page)).getMyAppearance();
}

/** Saves `changes` over the values that the page's person has. */
export async function saveAppearance(page: Page, changes: Partial<AppearanceValues>): Promise<void> {
  const client = await clientOf(page);
  const { values } = await client.getMyAppearance();
  await client.updateMyAppearance({ ...values, ...changes }, { idempotencyKey: randomUUID() });
}

/** Takes the page's person's own values away, so they have none, as before they chose any. */
export async function resetAppearance(page: Page): Promise<void> {
  await (await clientOf(page)).resetMyAppearance({ idempotencyKey: randomUUID() });
}
