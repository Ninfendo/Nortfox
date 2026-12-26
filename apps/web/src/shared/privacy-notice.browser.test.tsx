// SPDX-License-Identifier: AGPL-3.0-only

// Where the link to the operator's privacy notice is not (issue #245): the
// recovery, the reset and the consent pages show neither of the operator's
// links and do not ask for them, signed out and signed in, on an install
// that has set both. The login page and the invitation page, which show it,
// have their own tests (login/, invitations/). The people, the company and
// the tokens are made up.

import type { Operations } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { BOTH_LINKS, COMPANY, NO_METHODS, SESSION, SIGNED_OUT, companiesPage, fakeClient } from "../../test/fake-client.ts";
import { linksOut } from "../../test/privacy-notice.ts";
import { renderApp } from "../../test/render-app.tsx";

const { t } = translator("sv", sv);

/** The pages, each at an address of its own, with its heading signed out and signed in. */
const PAGES = [
  ["/login/recovery", t("recovery.title"), t("recovery.title")],
  ["/login/forgot", t("forgot.title"), t("forgot.title")],
  ["/password-reset/nfp_MadeUpResetTokenOfTheNoticeTest_0000000001", t("reset.title"), t("reset.title")],
  ["/oauth/authorize?request=nfq_MadeUpRequestIdOfTheNoticeTest_000000000001", t("consent.sign-in-title"), t("consent.title")],
  ["/oauth/authorize?request=nfw_MadeUpRequestIdOfTheNoticeTest_000000000001", t("consent.sign-in-title"), t("companies.title")],
] as const;

describe("the pages outside the app that have no link to the operator's privacy notice", () => {
  it.each(PAGES)("%s shows neither link, and does not ask for them", async (address, signedOutHeading, signedInHeading) => {
    for (const [session, heading] of [[undefined, signedOutHeading], [SESSION, signedInHeading]] as const) {
      const getOperatorLinks = vi.fn<Operations["getOperatorLinks"]>(() => Promise.resolve(BOTH_LINKS));
      const app = await renderApp(
        fakeClient({
          getSession: () => (session === undefined ? Promise.reject(SIGNED_OUT()) : Promise.resolve(session)),
          getLoginMethods: () => Promise.resolve(NO_METHODS),
          getAuthorizationRequest: ({ requestId }) =>
            Promise.resolve({
              kind: requestId.startsWith("nfw_") ? "compatible" : "mcp",
              clientName: "Testklienten Kassaboken",
              redirectHost: "127.0.0.1",
              scopes: ["profile"],
              serviceAccount: false,
              companies: [{ id: COMPANY.id, name: COMPANY.name, organizationNumber: COMPANY.organizationNumber, databaseNumber: COMPANY.databaseNumber }],
            }),
          listCompanies: () => Promise.resolve(companiesPage([COMPANY])),
          listRecentCompanies: () => Promise.resolve({ companies: [] }),
          getOperatorLinks,
        }),
        address,
      );
      await expect.element(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(getOperatorLinks).not.toHaveBeenCalled();
      expect(linksOut()).toEqual([]);
      expect(document.body.textContent).not.toContain(sv["outside.privacy-notice"]);
      await app.shown.unmount();
    }
  });
});
