// SPDX-License-Identifier: AGPL-3.0-only

// What the tests of the deletion of a NortFox ID share (issue #148, Data och
// integritet: R1 to R7): a made-up server of one person, whose deleteMe ends
// every session as the real one does, so each later call answers 401; the
// section, its button and its dialog by the words that the person reads; and
// what another tab of the browser hears of this one. The people and the
// companies are made up.

import type { Operations, Session } from "@nortfox/client";
import { expect, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { TAB_CHANNEL } from "../src/app/tabs.ts";
import { choice, primary } from "./bankid-verification.ts";
import { COMPANY, COMPANY_B, NO_LINKS, SESSION_IN_COMPANY, SIGNED_OUT, companiesPage, meIn, refusal } from "./fake-client.ts";
import { PASSWORD, password } from "./personal-rows.ts";
import { profileClient } from "./profile.ts";
import { renderApp } from "./render-app.tsx";
import { isNews } from "./tab-news.ts";

/** The heading, the button on the page, the dialog's title and the dialog's button. */
export const DELETE = "Radera NortFox ID";
export const UNSURE = "Det är inte säkert att ditt NortFox ID är raderat.";
export const PRIVACY = "Data och integritet";

/** A made-up server of the person of `session`, a member of two companies: its calls, its client, and whether the NortFox ID is there still. */
export function deletionServer(session: Session = SESSION_IN_COMPANY) {
  let there = true;
  const answers = <T>(give: () => T): Promise<T> => (there ? Promise.resolve(give()) : Promise.reject(SIGNED_OUT()));
  const getSession = vi.fn<Operations["getSession"]>(() => answers(() => session));
  const getMe = vi.fn<Operations["getMe"]>(() => answers(() => meIn(session, [])));
  const listCompanies = vi.fn<Operations["listCompanies"]>(() => answers(() => companiesPage([COMPANY_B, COMPANY])));
  const getOperatorLinks = vi.fn<Operations["getOperatorLinks"]>(() => Promise.resolve(NO_LINKS));
  const deleteMe = vi.fn<Operations["deleteMe"]>(() =>
    answers(() => {
      there = false;
    }),
  );
  return {
    getSession,
    getMe,
    listCompanies,
    getOperatorLinks,
    deleteMe,
    /** Every session of the person ends, as when another tab deletes the NortFox ID. */
    ends: () => {
      there = false;
    },
    /** What each deletion sent. */
    bodies: () => deleteMe.mock.calls.map(([body]) => body),
    /** The idempotency key of each deletion. */
    keys: () => deleteMe.mock.calls.map(([, { idempotencyKey }]) => idempotencyKey),
    client: (more: Partial<Operations> = {}) => profileClient(session, { getSession, getMe, listCompanies, getOperatorLinks, deleteMe, ...more }),
  };
}

export type DeletionServer = ReturnType<typeof deletionServer>;

/** The button on the page, also while the dialog hides the page from a screen reader. */
export const opener = (): HTMLButtonElement | null => [...document.querySelectorAll<HTMLButtonElement>("#content button")].find((one) => one.textContent === DELETE) ?? null;

export const deleteDialog = () => page.getByRole("dialog", { name: DELETE, exact: true });

/** The dialog's own button, which deletes. */
export const confirm = () => primary(DELETE);

/** What the dialog says at its top. */
export const said = choice.alert;

/** The login page, which stands once nobody is signed in. */
export const loginButton = () => page.getByRole("button", { name: "Logga in", exact: true });

/** Shows the section, once the page has the answer of getOperatorLinks. */
export async function showsDeletion(client: Operations, shows: (client: Operations, path: string) => ReturnType<typeof renderApp> = renderApp) {
  const app = await shows(client, "/me/privacy");
  await expect.poll(opener).not.toBeNull();
  return app;
}

/** Opens the dialog with the button on the page. */
export async function asksToDelete(): Promise<void> {
  await userEvent.click(page.elementLocator(opener() ?? document.body));
  await expect.element(password()).toHaveFocus();
}

/** Presses the page beside the open dialog, which covers it. */
export async function pressesOutside(): Promise<void> {
  await userEvent.click(document.querySelector("[data-slot=dialog-overlay]") ?? document.body, { position: { x: 4, y: 4 } });
}

/** Types the password in the open dialog, and presses the button that deletes. */
export async function deletes(typed: string = PASSWORD): Promise<void> {
  await userEvent.fill(password(), typed);
  await userEvent.click(confirm());
}

/** The refusal of the last system administrator, in the company with this id. */
export const lastAdministrator = (companyId: string) => refusal(422, "last-system-administrator", "Made-up detail of the server.", { data: { companyId } });

/** The refusal of a race: a membership came after every company was left. */
export const hasMemberships = () => refusal(422, "identity-has-memberships", "Made-up detail of the server.");

/** The news that another tab of the browser hears from this one, until the test ends. */
export function newsToOtherTabs(): readonly unknown[] {
  const heard: unknown[] = [];
  const channel = new BroadcastChannel(TAB_CHANNEL);
  channel.addEventListener("message", ({ data }: MessageEvent<{ readonly news: string }>) => {
    if (isNews(data)) {
      heard.push(data.news);
    }
  });
  onTestFinished(() => {
    channel.close();
  });
  return heard;
}
