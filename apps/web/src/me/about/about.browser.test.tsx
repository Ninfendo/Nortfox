// SPDX-License-Identifier: AGPL-3.0-only

// Om NortFox ID (issue #148; docs/design/screens/profile.md, section 6):
// two paragraphs under the section's heading, and no call of its own. The
// page that the sections share reads the operator's links (issue #245).

import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { NO_LINKS, SESSION, fakeClient } from "../../../test/fake-client.ts";
import { renderApp } from "../../../test/render-app.tsx";
// The file of the pages of /me is there before the first test, so no test's wait holds its load.
import "../routes.tsx";

const PARAGRAPHS = {
  sv: [
    "NortFox ID är ditt personliga konto i NortFox. Det är huvudsakligen kopplat till dig som person snarare än till ditt företag. Genom att samla allt på ett ställe slipper du hålla ordning på olika inloggningar, även om du arbetar i flera olika företag.",
    "Du använder NortFox ID för att logga in och hantera dina personuppgifter.",
  ],
  en: [
    "NortFox ID is your personal account in NortFox. It is mainly tied to you as a person rather than to your company. By keeping everything in one place, you do not have to keep track of different sign-ins, even if you work in several companies.",
    "You use NortFox ID to sign in and manage your personal information.",
  ],
} as const;

afterEach(() => {
  document.documentElement.lang = "sv";
});

describe("Om NortFox ID", () => {
  it.each([
    ["Swedish", "sv", "Om NortFox ID"],
    ["English", "en", "About NortFox ID"],
  ] as const)("the two paragraphs, in Swedish and English: %s", async (_name, language, heading) => {
    // Only getSession, and getOperatorLinks, which every page of /me makes: the section itself makes no call, and any other fails the test.
    await renderApp(fakeClient({ getSession: () => Promise.resolve({ ...SESSION, user: { ...SESSION.user, language } }), getOperatorLinks: () => Promise.resolve(NO_LINKS) }), "/me/about");
    await expect.element(page.getByRole("heading", { level: 2, name: heading, exact: true })).toBeVisible();
    expect([...document.querySelectorAll("#content p")].map((one) => one.textContent)).toEqual(PARAGRAPHS[language]);
  });
});
