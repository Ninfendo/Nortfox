// SPDX-License-Identifier: AGPL-3.0-only

// The operator's privacy notice and terms (issue #245), whose addresses the
// compose test sets (deploy/compose-test/run.sh; D40). They are made up, on
// a site that nobody has: a spec that opens a link lets the page leave for
// that site (the fixture's wayOut), and answers for it itself, so nothing
// leaves the machine. operatorSite gives what the site then saw of each
// request.

import { sv, translator } from "@nortfox/i18n";
import type { BrowserContext, Page } from "@playwright/test";

const { t } = translator("sv", sv);

/** The operator's site, and the two addresses on it that the install has set. */
export const OPERATOR_ORIGIN = "https://operator.example";
export const PRIVACY_NOTICE = `${OPERATOR_ORIGIN}/integritet`;
export const TERMS = `${OPERATOR_ORIGIN}/villkor`;

/** The link "Integritetsmeddelande" of the login page and the invitation page, by its whole name, which says that it opens in a new tab. */
export const noticeLink = (page: Page) => page.getByRole("link", { name: `${t("outside.privacy-notice")} ${t("outside.new-tab")}`, exact: true });

/** A request to the operator's site, as the site saw it. */
export interface Asked {
  readonly address: string;
  /** Its Referer, or undefined when it has none. */
  readonly referer: string | undefined;
}

/** Answers for the operator's site in every tab of the browser, and gives the list of the requests to it, which grows as they come. */
export async function operatorSite(context: BrowserContext): Promise<readonly Asked[]> {
  const asked: Asked[] = [];
  await context.route(`${OPERATOR_ORIGIN}/**`, async (route) => {
    const request = route.request();
    asked.push({ address: request.url(), referer: request.headers()["referer"] });
    await route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: '<!doctype html><html lang="sv"><title>En påhittad webbplats</title><link rel="icon" href="data:,"><p>En påhittad text</p></html>',
    });
  });
  return asked;
}
