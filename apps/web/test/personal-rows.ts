// SPDX-License-Identifier: AGPL-3.0-only

// What the tests of Personuppgifter's rows share (issue #148, U1 to U9): a
// made-up server of one person, whose updateMe and addPersonalIdentityNumber
// change what getMe then answers, as the real one's do, and whose
// confirmPersonalEmail takes one code; and the page's rows, buttons and
// dialog by the words that the person reads. The people are made up, with the test values of
// scripts/fixtures/test-values.txt.

import type { Me, Operations, Profile, Session } from "@nortfox/client";
import { expect, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { SESSION, meIn, refusal } from "./fake-client.ts";
import { ME_TEXTS, profileClient } from "./profile.ts";

const { t } = ME_TEXTS.sv;

export const PASSWORD = "made-up-password-of-elin";
/** The code that the made-up server sends to a new address, and one that it did not send. */
export const CODE = "417305";
export const WRONG_CODE = "417306";
/** When the code of the made-up server's first change of the address stops working; each later one's does a minute after the one before. */
export const EXPIRES_AT = "2026-12-30T10:20:00.000Z";

/** The person's profile, as updateMe and confirmPersonalEmail answer it: getMe's fields that are the person's own login data. */
export function profileOf({ user, twoStep = "new_device_90_days", personalIdentityNumber, mobile, emailChange }: Me): Profile {
  return {
    user,
    twoStep,
    ...(personalIdentityNumber === undefined ? {} : { personalIdentityNumber }),
    ...(mobile === undefined ? {} : { mobile }),
    ...(emailChange === undefined ? {} : { emailChange }),
  };
}

/** A body of updateMe. */
type Update = Parameters<Operations["updateMe"]>[0];

/** What the person's data are after a change of the name, the mobile number or the language. A new address waits, until `expiresAt`. */
export function changed(me: Me, { firstName, lastName, mobile, language, email }: Update, expiresAt: string = EXPIRES_AT): Me {
  const { mobile: before, ...others } = me;
  const now = mobile === undefined ? before : (mobile ?? undefined);
  const names = firstName === undefined || lastName === undefined ? {} : { name: `${firstName} ${lastName}`, firstName, lastName };
  return {
    ...others,
    user: { ...me.user, ...names, ...(language === undefined ? {} : { language }) },
    ...(now === undefined ? {} : { mobile: now }),
    ...(email === undefined ? {} : { emailChange: { email, expiresAt } }),
  };
}

/** What the person's data are once the change of the address has ended: with the right code, whose address is then the person's, or without it. */
export function changeEnded({ emailChange, ...me }: Me, how: "confirmed" | "over"): Me {
  return emailChange === undefined || how === "over" ? me : { ...me, user: { ...me.user, email: emailChange.email } };
}

/** A made-up server of the person of `session`, with `more` in getMe's answer: its client, its calls, and what it holds now. */
export function personServer(session: Session = SESSION, more: Partial<Me> = {}) {
  let me: Me = { ...meIn(session, []), ...more };
  const getMe = vi.fn<Operations["getMe"]>(() => Promise.resolve(me));
  const getSession = vi.fn<Operations["getSession"]>(() => Promise.resolve({ ...session, user: me.user }));
  let opened = 0;
  const updateMe = vi.fn<Operations["updateMe"]>((body) => {
    me = changed(me, body, new Date(Date.parse(EXPIRES_AT) + 60_000 * opened).toISOString());
    opened += body.email === undefined ? 0 : 1;
    return Promise.resolve(profileOf(me));
  });
  const confirmPersonalEmail = vi.fn<Operations["confirmPersonalEmail"]>(({ code }) => {
    if (code !== CODE || me.emailChange === undefined) {
      return Promise.reject(refusal(422, "verification-failed", "Made-up detail.", { pointer: "/code" }));
    }
    me = changeEnded(me, "confirmed");
    return Promise.resolve(profileOf(me));
  });
  const addPersonalIdentityNumber = vi.fn<Operations["addPersonalIdentityNumber"]>(({ personalIdentityNumber }) => {
    me = { ...me, personalIdentityNumber };
    return Promise.resolve(profileOf(me));
  });
  return {
    getMe,
    getSession,
    updateMe,
    confirmPersonalEmail,
    addPersonalIdentityNumber,
    me: () => me,
    /** The person's data change with no call of this page, as by another tab. */
    becomes: (next: Me) => {
      me = next;
    },
    client: (others: Partial<Operations> = {}) => profileClient(session, { getMe, getSession, updateMe, confirmPersonalEmail, addPersonalIdentityNumber, ...others }),
  };
}

/** The row of Personuppgifter whose label is `label`, open or closed. */
export function row(label: string): Element | undefined {
  return [...document.querySelectorAll("#content dl > div")].find((one) => one.querySelector("dt")?.textContent === label);
}

/** The value that the row shows, or undefined while it is open. */
export const valueOf = (label: string): string | undefined => (row(label)?.querySelector("form") === null ? row(label)?.querySelector("dd")?.textContent : undefined);

export const button = (name: string) => page.getByRole("button", { name, exact: true });
export const field = (label: string) => page.getByLabelText(label, { exact: true });
export const save = () => button("Spara");
export const cancel = () => button("Avbryt");
export const dialog = () => page.getByRole("dialog", { name: "Verifiera din identitet", exact: true });
export const password = () => field(t("login.password"));
/** The page's status that says `text`. */
export const notice = (text: string) => page.getByRole("status").filter({ hasText: text });

/** Opens a row with its "Ändra", by the button's whole name, which its form has too. */
export async function open(name: string): Promise<void> {
  await userEvent.click(button(name));
  await expect.element(page.getByRole("form", { name, exact: true })).toBeVisible();
}

/** Types the password in the dialog that is open, and sends the change with Enter. */
export async function verify(typed: string = PASSWORD): Promise<void> {
  await expect.element(password()).toHaveFocus();
  await userEvent.fill(password(), typed);
  await userEvent.keyboard("{Enter}");
}
