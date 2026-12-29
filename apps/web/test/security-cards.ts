// SPDX-License-Identifier: AGPL-3.0-only

// What the tests of Säkerhet's cards share (issue #148, S1 to S6): the
// made-up server of one person (personal-rows.ts), which also takes a new
// password and a new two-step choice, and makes a new authenticator secret
// and a new recovery code, another one each time, as the real one does; each
// card by its heading; and the way out of Hantera NortFox ID and back.
// The people, the passwords and the secrets are made up.

import type { Me, Operations, Session } from "@nortfox/client";
import { expect, vi } from "vitest";
import { page } from "vitest/browser";
import { SESSION } from "./fake-client.ts";
import { personServer } from "./personal-rows.ts";
import { renderApp } from "./render-app.tsx";

export const NEW_PASSWORD = "a-made-up-new-password";

/** The keys of the made-up server's authenticator secrets, in the order that it makes them, and the first one as the card shows it. */
export const KEYS = ["MADEUPKEYMADEUPKEYMADEUPKEYMADEU", "ANOTHERMADEUPKEYANOTHERMADEUPKEY"] as const;
export const GROUPED_KEY = "MADE UPKE YMAD EUPK EYMA DEUP KEYM ADEU";
/** The address of a secret, as enrolTotp answers it. */
export const uriOf = (key: string) => `otpauth://totp/NortFox:elin.sten%40example.org?secret=${key}&issuer=NortFox`;

/** The made-up server's recovery codes, in the order that it makes them and in the groups that it gives them in. */
export const CODES = ["MADE-UPCO-DEOF-ELIN-MADE-UPCO-DE", "NEXT-CODE-OFEL-INNE-XTCO-DEOF-EL"] as const;

/** The made-up server of the person of `session`, with `more` in getMe's answer. It takes any password and any code: a test gives the refusals. */
export function securityServer(session: Session = SESSION, more: Partial<Me> = {}) {
  const server = personServer(session, more);
  const changePassword = vi.fn<Operations["changePassword"]>(() => Promise.resolve());
  const updateTwoStep = vi.fn<Operations["updateTwoStep"]>(({ twoStep }) => {
    server.becomes({ ...server.me(), twoStep });
    return Promise.resolve();
  });
  let secrets = 0;
  const enrolTotp = vi.fn<Operations["enrolTotp"]>(() => {
    const key = KEYS[secrets % KEYS.length] ?? "";
    secrets += 1;
    return Promise.resolve({ otpauthUri: uriOf(key) });
  });
  const confirmTotp = vi.fn<Operations["confirmTotp"]>(() => Promise.resolve());
  let codes = 0;
  const createRecoveryCode = vi.fn<Operations["createRecoveryCode"]>(() => {
    const code = CODES[codes % CODES.length] ?? "";
    codes += 1;
    return Promise.resolve({ code });
  });
  return {
    ...server,
    changePassword,
    updateTwoStep,
    enrolTotp,
    confirmTotp,
    createRecoveryCode,
    client: (others: Partial<Operations> = {}) => server.client({ changePassword, updateTwoStep, enrolTotp, confirmTotp, createRecoveryCode, ...others }),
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

/** Leaves Hantera NortFox ID by the link at the top of its page, which leads a person with no company to the company picker. The client needs BESIDE_THE_PROFILE. */
export async function leavesProfile() {
  await page.getByRole("link", { name: "Tillbaka till Välj företag", exact: true }).click();
  await expect.element(page.getByRole("heading", { level: 1, name: "Välj företag", exact: true })).toBeVisible();
  expect(card("Byt lösenord").elements()).toEqual([]);
}

/** Comes back to Säkerhet from there, in the same load of the page. */
export async function comesBack() {
  await page.getByRole("link", { name: "Hantera NortFox ID", exact: true }).click();
  await page.getByRole("link", { name: "Säkerhet", exact: true }).click();
  await expect.element(card("Byt lösenord")).toBeVisible();
}
