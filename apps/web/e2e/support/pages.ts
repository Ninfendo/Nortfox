// SPDX-License-Identifier: AGPL-3.0-only

// Helpers of the specs of the pages that slice 2c's links open (slice 2d,
// part 6): a sign-in on the login form of the page that is open, such as
// the consent page's or the invitation page's; the CSP that each of their
// documents carries (D23); and axe in the browser's light and dark
// settings, which the pages follow (I35, D55). A sign-in keeps the device cookie as people.ts's signIn
// does, so a later sign-in of the same person on that device takes no code,
// and it waits for the room of each step that the server limits (pace.ts).

import AxeBuilder from "@axe-core/playwright";
import { sv, translator } from "@nortfox/i18n";
import { expect, type Page, type Response } from "@playwright/test";
import { motionEnded } from "./motion.ts";
import { roomFor } from "./pace.ts";
import { freshCode, remember, world, type Someone, type Who } from "./people.ts";
import { DEVICE_COOKIE, origin } from "./stack.ts";

const { t } = translator("sv", sv);

/** D23's Content-Security-Policy, which Caddy sets on every answer of the install (deploy/caddy/Caddyfile). */
export const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

/** Fails unless the document's answer carries D23's CSP, with frame-ancestors 'none'. */
export function expectCsp(answer: Response | null): void {
  expect(answer?.headers()["content-security-policy"]).toBe(CSP);
}

/** Gives the browser the device cookie of the person's last sign-in, when the person has one. */
export async function bringDevice(page: Page, someone: Pick<Someone, "device">): Promise<void> {
  if (someone.device !== undefined) {
    await page.context().addCookies([{ name: DEVICE_COOKIE, value: someone.device, url: origin(), secure: true, httpOnly: true, sameSite: "Strict" }]);
  }
}

/**
 * Signs a person in on the login form of the page that is open: with the
 * password, and a TOTP code when the step asks for one. `done` shows once
 * the sign-in has gone through. Keeps the step and the device cookie of a
 * world's person (people.ts).
 */
export async function signInHere(page: Page, someone: Someone, done: () => Promise<void>, who?: Who): Promise<Someone> {
  await page.getByLabel(t("login.identifier")).fill(someone.email);
  await page.getByLabel(t("login.password"), { exact: true }).fill(someone.password);
  await roomFor(1);
  const answered = page.waitForResponse((answer) => new URL(answer.url()).pathname === "/v1/auth/password");
  await page.getByRole("button", { name: t("login.submit") }).click();
  const answer = await answered;
  expect(answer.status(), "the password step's answer").toBe(200);
  const { outcome } = (await answer.json()) as { readonly outcome: string };
  if (outcome === "totp-required") {
    await roomFor(1);
    const fresh = await freshCode(someone);
    await page.getByLabel(t("login.code")).fill(fresh.code);
    await page.getByRole("button", { name: t("login.submit") }).click();
    await done();
    const device = (await page.context().cookies()).find((cookie) => cookie.name === DEVICE_COOKIE)?.value;
    const changed = device === undefined ? { totpStepUsed: fresh.step } : { totpStepUsed: fresh.step, device };
    if (who !== undefined) {
      remember(who, changed);
      return world()[who];
    }
    return { ...someone, ...changed };
  }
  await done();
  return someone;
}

/** The violations that axe finds on the page, by WCAG 2.2 AA's tags, as text. */
async function violationsOf(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  return results.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`);
}

/**
 * Runs axe on the page in the browser's light setting and in its dark one,
 * through Playwright's colorScheme (I35, D55), and gives the browser's own
 * setting back. The pages outside the frame follow the browser's setting,
 * so each run waits until the page shows the default look in that mode, and
 * the dark one cannot pass on the light look.
 */
export async function expectNoAxeViolations(page: Page): Promise<void> {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForFunction((dark) => document.documentElement.classList.contains("style-nova") && document.documentElement.classList.contains("dark") === dark, colorScheme === "dark");
    await page.waitForLoadState("networkidle");
    await motionEnded(page);
    expect(await violationsOf(page), `axe in ${colorScheme}`).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: null });
}
