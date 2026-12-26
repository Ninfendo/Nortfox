// SPDX-License-Identifier: AGPL-3.0-only

// The suite's made-up people and companies (plan 2.18, D40). The global
// setup (global-setup.ts) signs in the person that the compose test set up,
// the owner, makes its companies through the client, and invites four more
// people, whose links it reads from the mail sink: a member of the first
// company, an auditor of the second, the speaker, a member of both, whose
// language session.spec.ts changes, and the stylist, a member of the first,
// whose appearance the specs change. It keeps them in a file beside the
// compose test's person, which each spec reads. A person's first sign-in in
// a browser takes a TOTP code; signIn keeps the device cookie that it sets,
// so a later sign-in on that device takes none (slice 2c,
// new_device_90_days), and the one-use codes do not slow the run.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Company } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { expect, type Page } from "@playwright/test";
import { person, totpCodeAt, totpStep, type Person } from "./person.ts";
import { DEVICE_COOKIE, origin, setting } from "./stack.ts";

const { t } = translator("sv", sv);

/** A made-up person of the suite: the address, the password, the TOTP secret, the last step used, and the device cookie of its browser once it has one. */
export interface Someone {
  readonly name: string;
  readonly email: string;
  readonly password: string;
  readonly totpSecret: string;
  readonly totpStepUsed: number;
  readonly device?: string;
}

/** What the global setup made. */
export interface World {
  /** The company that the compose test made, where the member is invited. */
  readonly alfa: Company;
  /** The second company, where the auditor is invited; its organisation number is the one no other company has. */
  readonly beta: Company;
  /** Twelve more, so the owner has fourteen. */
  readonly others: readonly Company[];
  readonly owner: Someone;
  readonly member: Someone;
  readonly auditor: Someone;
  /** A member of Alfa and of the second company, whose language session.spec.ts changes: no other spec signs it in. */
  readonly speaker: Someone;
  /** A member of Alfa, whose appearance the specs of the theme switcher change (support/appearance.ts). */
  readonly stylist: Someone;
}

/** Which of the world's people. */
export type Who = "owner" | "member" | "auditor" | "speaker" | "stylist";

/** The file of the world, beside the compose test's person. */
const worldFile = (): string => join(dirname(setting("NORTFOX_E2E_PERSON")), "world.json");

export function world(): World {
  return JSON.parse(readFileSync(worldFile(), "utf8")) as World;
}

export function saveWorld(made: World): void {
  writeFileSync(worldFile(), JSON.stringify(made), { mode: 0o600 });
}

/** Keeps a person's last TOTP step and device cookie; for the owner, in the compose test's file too, which login.spec.ts reads. */
export function remember(who: Who, changed: Partial<Pick<Someone, "totpStepUsed" | "device">>): void {
  const now = world();
  saveWorld({ ...now, [who]: { ...now[who], ...changed } });
  if (who === "owner" && changed.totpStepUsed !== undefined) {
    const owner: Person = { ...person(), totpStepUsed: changed.totpStepUsed };
    writeFileSync(setting("NORTFOX_E2E_PERSON"), JSON.stringify(owner), { mode: 0o600 });
  }
}

/** A code of the person's secret at a step that no sign-in has used, and that step. The server takes one step on each side of now. */
export async function freshCode(someone: Pick<Someone, "totpSecret" | "totpStepUsed">): Promise<{ readonly code: string; readonly step: number }> {
  let step = Math.max(totpStep(Date.now()), someone.totpStepUsed + 1);
  while (step > totpStep(Date.now()) + 1) {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    step = Math.max(totpStep(Date.now()), someone.totpStepUsed + 1);
  }
  return { code: totpCodeAt(someone.totpSecret, step), step };
}

/**
 * Signs a person in on the login page of `page`: with the device cookie of
 * its last sign-in where it has one, else with a TOTP code, whose step and
 * the device cookie it then keeps. Ends on the company picker's page.
 */
export async function signIn(page: Page, who: Who): Promise<void> {
  const someone = world()[who];
  if (someone.device !== undefined) {
    await page.context().addCookies([{ name: DEVICE_COOKIE, value: someone.device, url: origin(), secure: true, httpOnly: true, sameSite: "Strict" }]);
  }
  await page.goto("/login");
  await page.getByLabel(t("login.identifier")).fill(someone.email);
  await page.getByLabel(t("login.password"), { exact: true }).fill(someone.password);
  await page.getByRole("button", { name: t("login.submit") }).click();
  const picker = page.getByRole("heading", { name: t("companies.title") });
  const code = page.getByLabel(t("login.code"));
  await expect(picker.or(code)).toBeVisible();
  if (await code.isVisible()) {
    const fresh = await freshCode(someone);
    await code.fill(fresh.code);
    await page.getByRole("button", { name: t("login.submit") }).click();
    await expect(picker).toBeVisible();
    const device = (await page.context().cookies()).find((cookie) => cookie.name === DEVICE_COOKIE)?.value;
    remember(who, device === undefined ? { totpStepUsed: fresh.step } : { totpStepUsed: fresh.step, device });
  }
}

/** The session cookie of the page's browser. */
export async function sessionOf(page: Page): Promise<string> {
  const cookie = (await page.context().cookies()).find((found) => found.name === "__Host-nortfox-session");
  if (cookie === undefined) {
    throw new Error("The page's browser has no session cookie.");
  }
  return cookie.value;
}
