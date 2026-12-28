// SPDX-License-Identifier: AGPL-3.0-only

// What the tests of Säkerhet's cards share (issue #148, S1 to S6): the
// made-up server of one person (personal-rows.ts), which also takes a new
// password and a new two-step choice, as the real one does; and each card by
// its heading. The people and the passwords are made up.

import type { Me, Operations, Session } from "@nortfox/client";
import { expect, vi } from "vitest";
import { page } from "vitest/browser";
import { SESSION } from "./fake-client.ts";
import { personServer } from "./personal-rows.ts";
import { renderApp } from "./render-app.tsx";

export const NEW_PASSWORD = "a-made-up-new-password";

/** The made-up server of the person of `session`, with `more` in getMe's answer. It takes any password: a test gives the refusals. */
export function securityServer(session: Session = SESSION, more: Partial<Me> = {}) {
  const server = personServer(session, more);
  const changePassword = vi.fn<Operations["changePassword"]>(() => Promise.resolve());
  const updateTwoStep = vi.fn<Operations["updateTwoStep"]>(({ twoStep }) => {
    server.becomes({ ...server.me(), twoStep });
    return Promise.resolve();
  });
  return {
    ...server,
    changePassword,
    updateTwoStep,
    client: (others: Partial<Operations> = {}) => server.client({ changePassword, updateTwoStep, ...others }),
  };
}

/** A card of Säkerhet, by its heading. */
export const card = (name: string) => page.getByRole("region", { name, exact: true });

/** Shows Säkerhet, once its cards are there. */
export async function showSecurity(client: Operations) {
  const app = await renderApp(client, "/me/security");
  await expect.element(card("Byt lösenord")).toBeVisible();
  return app;
}
