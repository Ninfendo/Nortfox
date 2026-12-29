// SPDX-License-Identifier: AGPL-3.0-only

// What the tests of Säkerhet's cards share (issue #148, S1 to S8): the
// made-up server of one person (personal-rows.ts), which also takes a new
// password and a new two-step choice, makes a new authenticator secret and a
// new recovery code, another one each time, as the real one does, and links
// and unlinks the person's accounts at made-up providers; each card by its
// heading; and the way out of Hantera NortFox ID and back. The people, the
// passwords, the secrets, the providers' accounts and the address that a
// link starts at are made up: no test calls a real provider.

import type { LoginMethods, Me, OidcLink, Operations, Session } from "@nortfox/client";
import { expect, onTestFinished, vi } from "vitest";
import { page } from "vitest/browser";
import { SESSION, refusal } from "./fake-client.ts";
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

/** What getLoginMethods answers of an install with a brand's provider whose logo it serves, one whose logo it does not, and one of its own; and with BankID, which has no row. */
export const PROVIDERS: LoginMethods = {
  bankId: true,
  oidcProviders: [
    { id: "google", name: "Google", kind: "google" },
    { id: "microsoft", name: "Microsoft", kind: "microsoft" },
    { id: "bolaget", name: "Bolagets inloggning", kind: "oidc" },
  ],
  logos: ["bankid", "google"],
};

/** A linked account at the provider, as getMe gives it: a provider that the install no longer lists has its id as its name. */
export function linkOf(id: string, accountLabel: string): OidcLink {
  const { name, kind } = PROVIDERS.oidcProviders.find((one) => one.id === id) ?? { name: id, kind: "oidc" };
  return { provider: id, name, kind, accountLabel, linkedAt: "2026-12-01T09:30:00.000Z" };
}

/** The value of one link in the address that the made-up server starts it at. */
export const LINK_STATE = "MADE-UP-STATE-OF-THE-LINK";
export const LINK_LOCATION = `https://provider.example.org/authorize?client_id=made-up&state=${LINK_STATE}`;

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
  const startOidcLink = vi.fn<Operations["startOidcLink"]>(() => Promise.resolve({ location: LINK_LOCATION }));
  /** The person's links but the one of the provider. */
  const others = (provider: string) => (server.me().oidcLinks ?? []).filter((one) => one.provider !== provider);
  const linkOidc = vi.fn<Operations["linkOidc"]>(({ provider }) => {
    server.becomes({ ...server.me(), oidcLinks: [...others(provider), linkOf(provider, "elin.sten@example.com")] });
    return Promise.resolve();
  });
  const unlinkOidc = vi.fn<Operations["unlinkOidc"]>(({ provider }) => {
    const left = others(provider);
    if (left.length === server.me().oidcLinks?.length) {
      return Promise.reject(refusal(422, "oidc-link-not-found", "Made-up detail."));
    }
    server.becomes({ ...server.me(), oidcLinks: left });
    return Promise.resolve();
  });
  return {
    ...server,
    changePassword,
    updateTwoStep,
    enrolTotp,
    confirmTotp,
    createRecoveryCode,
    startOidcLink,
    linkOidc,
    unlinkOidc,
    client: (more: Partial<Operations> = {}) =>
      server.client({ changePassword, updateTwoStep, enrolTotp, confirmTotp, createRecoveryCode, startOidcLink, linkOidc, unlinkOidc, ...more }),
  };
}

/** A card of Säkerhet, by its heading. */
export const card = (name: string) => page.getByRole("region", { name, exact: true });

/**
 * What the page says of the account at a provider from now on, each time
 * that it changes, also for a moment that no wait of a test's would see: the
 * state in the provider's row, or no row, and what every status of the page
 * says, also under an open dialog.
 */
export function watchesRow(name: string): readonly (readonly [row: string, said: string])[] {
  const seen: (readonly [string, string])[] = [];
  const look = () => {
    const row = [...document.querySelectorAll("#content li")].find((one) => one.querySelector("p")?.textContent === name);
    const now = [row?.querySelectorAll("p")[1]?.textContent ?? "no row", [...document.querySelectorAll("[role=status]")].map((one) => one.textContent).join("")] as const;
    if (now.join("|") !== seen.at(-1)?.join("|")) {
      seen.push(now);
    }
  };
  const observer = new MutationObserver(look);
  observer.observe(document.body, { childList: true, characterData: true, subtree: true });
  onTestFinished(() => {
    observer.disconnect();
  });
  look();
  return seen;
}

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

/** What a made-up provider sends the person back to the link page with. */
export const CALLBACK = { code: "MADE-UP-CODE-OF-THE-PROVIDER", state: `nff_${"MadeUpStateOfTheLink".padEnd(43, "-")}`, iss: "https://issuer.example.org" } as const;

/** The link page's address, as the provider sends the person back to it with these values. */
export const callbackOf = (values: Readonly<Record<string, string>> = { code: CALLBACK.code, state: CALLBACK.state }, provider = "google") => `/me/oidc/${provider}/callback?${new URLSearchParams(values).toString()}`;
