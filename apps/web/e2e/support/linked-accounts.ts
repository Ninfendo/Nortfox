// SPDX-License-Identifier: AGPL-3.0-only

// "Kopplade konton" of Säkerhet as the specs use it (issue #148, S7 and S8,
// and its halves of X5 to X8; docs/design/screens/profile.md, section 2).
// The compose stack has no OIDC provider, which the login specs rely on, so
// the card does not show there. A spec that needs it answers the page's own
// calls itself: the login methods with a made-up brand's provider, whose
// logo the stack serves as a made-up file, and with one of the install's
// own; getMe with a made-up account at the second; and, once the spec asks,
// the start of a link and the unlink. The server hears of no link then, and
// no spec calls a real provider: the one address of a provider here is at
// example.org, and a page that the spec serves itself stands there. The page
// must load again after offerProviders, since it has read both answers.
//
// The link page needs the login methods alone (offerMethods; L4 and its
// halves of X5 to X7). Its address here holds a made-up code and a
// well-formed state of nobody's, and its linkOidc reaches the server, which
// has no such provider.

import type { LoginMethods, Me, OidcLink } from "@nortfox/client";
import { expect, type Locator, type Page } from "@playwright/test";
import { passwordOf, verification, verifyWith, type Opening } from "./personal.ts";
import { meTexts } from "./profile.ts";
import { SECURITY_PATH, cardOf, showsSecurity } from "./security.ts";

const { t } = meTexts;

/** The two providers' names. */
export const BRAND = "Google";
export const OWN = "Testbolagets inloggning";

const PROVIDERS: LoginMethods["oidcProviders"] = [
  { id: "google", name: BRAND, kind: "google" },
  { id: "testbolaget", name: OWN, kind: "oidc" },
];

/** The account's label at the second. */
export const LABEL = "elsa.lind@example.com";

/** Where "Koppla" leaves for: a made-up provider's address, with a value of that one link. */
export const PROVIDER_ORIGIN = "https://provider.example.org";
export const LINK_STATE = "made-up-state-of-the-link";
export const LINK_ADDRESS = `${PROVIDER_ORIGIN}/authorize?client_id=made-up&state=${LINK_STATE}`;

/** The link page of the made-up brand, and its address as the provider sends the browser back to it, with values of nobody's. */
export const LINK_PAGE = "/me/oidc/google/callback";
export const BACK_CODE = "made-up-code-of-the-provider";
export const BACK_STATE = `nff_${"made-up-state-of-the-link-page".padEnd(43, "-")}`;
export const BACK = `${LINK_PAGE}?${new URLSearchParams({ code: BACK_CODE, state: BACK_STATE }).toString()}`;

/** The person's linked accounts, as the spec answers getMe with them, by the provider's id. */
export type Links = Map<string, OidcLink>;

/** Answers the login methods with the made-up providers, from the page's next load. Every other call reaches the server. */
export async function offerMethods(page: Page): Promise<void> {
  await page.route(
    ({ pathname }) => pathname === "/v1/auth/methods",
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...((await response.json()) as LoginMethods), oidcProviders: PROVIDERS, logos: ["google"] } satisfies LoginMethods });
    },
  );
}

/** Answers the login methods and getMe with the made-up providers and account, from the page's next load. Every other call reaches the server. */
export async function offerProviders(page: Page): Promise<Links> {
  const links: Links = new Map([["testbolaget", { provider: "testbolaget", name: OWN, kind: "oidc", accountLabel: LABEL, linkedAt: "2026-12-01T09:30:00.000Z" }]]);
  await offerMethods(page);
  await page.route(
    ({ pathname }) => pathname === "/v1/me",
    async (route) => {
      if (route.request().method() !== "GET") {
        await route.fallback();
        return;
      }
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...((await response.json()) as Me), oidcLinks: [...links.values()] } satisfies Me });
    },
  );
  return links;
}

/** Answers the start of a link with the provider's address, and an unlink, which it makes in `links`. The spec serves the provider's page too, and declares PROVIDER_ORIGIN as its way out. */
export async function answerLinks(page: Page, links: Links): Promise<void> {
  await page.route(
    ({ pathname }) => /^\/v1\/me\/oidc\/[^/]+\/start$/u.test(pathname),
    (route) => route.fulfill({ status: 201, json: { location: LINK_ADDRESS } }),
  );
  await page.route(
    ({ pathname }) => /^\/v1\/me\/oidc\/[^/]+$/u.test(pathname),
    async (route) => {
      if (route.request().method() !== "DELETE") {
        await route.fallback();
        return;
      }
      links.delete(new URL(route.request().url()).pathname.split("/").at(-1) ?? "");
      await route.fulfill({ status: 204 });
    },
  );
  await page.route(`${PROVIDER_ORIGIN}/**`, (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: '<!doctype html><html lang="sv"><title>Made-up provider</title><link rel="icon" href="data:,"><h1>Made-up provider</h1></html>' }));
}

/** The card "Kopplade konton", and its row of a provider, by the name. */
export const linksCard = (page: Page): Locator => cardOf(page, t("me.security.links"));
export const linkRowOf = (page: Page, name: string): Locator => linksCard(page).getByRole("listitem").filter({ hasText: name });

/** The row's button, by its whole name, such as "Koppla Google". */
export const linkOf = (page: Page, name: string): Locator => linksCard(page).getByRole("button", { name: t("me.security.link-named", { name }), exact: true });
export const unlinkOf = (page: Page, name: string): Locator => linksCard(page).getByRole("button", { name: t("me.security.unlink-named", { name }), exact: true });

/** The link page's heading, which has the focus as the page opens. */
export const linkHeading = (page: Page): Locator => page.getByRole("heading", { level: 1, name: t("me.link.title", { name: BRAND }), exact: true });

/** The link page's fields and buttons, and those of its end. */
export const linkPasswordOf = (page: Page): Locator => page.getByRole("main").getByLabel(t("login.password"), { exact: true });
export const linkCancelOf = (page: Page): Locator => page.getByRole("main").getByRole("button", { name: t("me.verify.cancel"), exact: true });
export const linkSendOf = (page: Page): Locator => page.getByRole("main").getByRole("button", { name: t("me.security.link"), exact: true });
export const startAgainOf = (page: Page): Locator => page.getByRole("main").getByRole("button", { name: t("me.link.again"), exact: true });

/** Säkerhet once more, with the made-up providers and account. */
async function withProviders(page: Page): Promise<void> {
  await offerProviders(page);
  await page.reload();
  await showsSecurity(page);
  await expect(linksCard(page)).toBeVisible();
}

/** The card with a start that failed, whose look stands in its row, and the verification dialog of "Koppla bort" with no password. */
export const LINKS_OPENINGS: readonly Opening[] = [
  {
    what: "Kopplade konton with a start that failed",
    path: SECURITY_PATH,
    open: async (page) => {
      await withProviders(page);
      const isStart = ({ pathname }: URL) => pathname === "/v1/me/oidc/google/start";
      await page.route(isStart, (route) => {
        const problem = { type: "about:blank", title: "Internal Server Error", status: 500, detail: "Made up.", code: "internal-error", errorId: "01JGMADEUP0000000000000000" };
        return route.fulfill({ status: 500, contentType: "application/problem+json", body: JSON.stringify(problem) });
      });
      await linkOf(page, BRAND).click();
      await expect(linkRowOf(page, BRAND).getByRole("alert")).toContainText(t("me.security.link-not-made"));
      await page.unroute(isStart);
    },
  },
  {
    what: "the verification dialog of Koppla bort",
    path: SECURITY_PATH,
    open: async (page) => {
      await withProviders(page);
      await unlinkOf(page, OWN).click();
      await verifyWith(page, "");
      await expect(passwordOf(page)).toHaveAccessibleDescription(t("me.verify.password-missing"));
    },
    dialog: verification,
  },
];
