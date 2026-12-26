// SPDX-License-Identifier: AGPL-3.0-only

// Personuppgifter as the specs of its changes use it (issue #148, U1 to U5
// and V1; docs/design/screens/profile.md, section 1): a person of the spec's
// own, signed in, since each spec changes a person; the page's rows, their
// "Ändra" and "Spara"; the verification dialog; and what the page writes to
// the server. A person of the global setup's is never changed here, since
// the other specs sign them in by these details.

import { randomUUID } from "node:crypto";
import type { Operations } from "@nortfox/client";
import { expect, type Locator, type Page } from "@playwright/test";
import { startOf } from "./frame.ts";
import { invite, joinWithNewIdentity, newAddress, ownerClient } from "./invite.ts";
import { signInHere } from "./pages.ts";
import { sessionOf, world, type Someone } from "./people.ts";
import { PROFILE_SECTIONS, meTexts, showsSection } from "./profile.ts";
import { Jar, SESSION_COOKIE } from "./stack.ts";

const { t } = meTexts;

/** A made-up mobile number, of the numbers that PTS keeps for made-up people. */
export const MOBILE = "070-174 06 07";

/** A password that is nobody's. */
export const WRONG_PASSWORD = "inte rätt lösenord i webbsviten";

/** Invites a person of the spec's own to Testbolaget Alfa AB, and signs the person in on the login page: ends on the company picker's page. */
export async function signInNewPerson(page: Page, name: string, address: string): Promise<Someone> {
  const email = newAddress(address);
  const link = await invite(await ownerClient(), world().alfa, name, email);
  const someone = await joinWithNewIdentity(link, name, email, "ett lösenord i webbsviten");
  await page.goto("/login");
  return signInHere(page, someone, () => expect(page.getByRole("heading", { name: t("companies.title") })).toBeVisible());
}

/** Opens Personuppgifter from the company picker's page, and waits for its rows. */
export async function openPersonal(page: Page): Promise<void> {
  await page.getByRole("link", { name: t("user-menu.nortfox-id"), exact: true }).click();
  await showsPersonal(page);
}

/** Waits until Personuppgifter shows, with its rows. */
export async function showsPersonal(page: Page): Promise<void> {
  const [personal] = PROFILE_SECTIONS;
  if (personal === undefined) {
    throw new Error("Hantera NortFox ID has no section.");
  }
  await showsSection(page, personal);
}

/** The client in the page's own session. */
export async function clientOf(page: Page): Promise<Operations> {
  return new Jar({ [SESSION_COOKIE]: await sessionOf(page) }).client();
}

/** The options of a write through that client. */
export const key = () => ({ idempotencyKey: randomUUID() });

/** The row of Personuppgifter with this label, open or closed. */
export const rowOf = (page: Page, label: string): Locator => page.getByRole("main").locator("dl > div", { has: page.locator("dt", { hasText: new RegExp(`${startOf(label).source}$`, "u") }) });

/** What a closed row shows: its first cell, before "Ändra". */
export const valueOf = (page: Page, label: string): Locator => rowOf(page, label).locator("dd").first();

/** A row's "Ändra", by its whole name, such as "Ändra namn". */
export const changeOf = (page: Page, label: string): Locator => rowOf(page, label).getByRole("button", { name: t("me.personal.change-row", { row: label.toLowerCase() }), exact: true });

/** A text field of an open row, by its label. */
export const fieldOf = (page: Page, row: string, label: string): Locator => rowOf(page, row).getByRole("textbox", { name: label, exact: true });

/** An open row's "Spara". */
export const saveOf = (page: Page, label: string): Locator => rowOf(page, label).getByRole("button", { name: t("me.personal.save"), exact: true });

/** The verification dialog, "Verifiera din identitet". */
export const verification = (page: Page): Locator => page.getByRole("dialog", { name: t("me.verify.title"), exact: true });

/** The dialog's "Lösenord". */
export const passwordOf = (page: Page): Locator => verification(page).getByLabel(t("login.password"), { exact: true });

/** Gives the open verification dialog a password, and sends the change. */
export async function verifyWith(page: Page, password: string): Promise<void> {
  await passwordOf(page).fill(password);
  await verification(page).getByRole("button", { name: t("recovery.verify"), exact: true }).click();
}

/** Gives the open dialog a wrong password: "Lösenord" says so and has the focus, and the server holds what it held. */
export async function refusesWrongPassword(page: Page, client: Operations): Promise<void> {
  const before = await client.getMe();
  await verifyWith(page, WRONG_PASSWORD);
  await expect(passwordOf(page)).toHaveAccessibleDescription(t("me.verify.password-wrong"));
  await expect(passwordOf(page)).toBeFocused();
  expect(await client.getMe()).toEqual(before);
}

/** "Språk", the Select of Kontoinställningar, by its label in the page's language. */
export const languageSelect = (page: Page, label: string = t("user-menu.language")): Locator => page.getByRole("main").getByRole("combobox", { name: label, exact: true });

/** A status of the page that says these words. */
export const statusOf = (page: Page, words: string): Locator => page.getByRole("status").getByText(words, { exact: true });

/** A write that the page sent: its method and path, and its body. */
export interface Write {
  readonly call: string;
  readonly body: unknown;
}

/** The writes that the page sends from now on, in their order. */
export function writesOf(page: Page): Write[] {
  const writes: Write[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/v1/") && request.method() !== "GET") {
      writes.push({ call: `${request.method()} ${pathname}`, body: request.postDataJSON() as unknown });
    }
  });
  return writes;
}
