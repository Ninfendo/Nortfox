// SPDX-License-Identifier: AGPL-3.0-only

// Om NortFox ID (issue #148; docs/design/screens/profile.md, section 5):
// two paragraphs under the section's heading, and no call.

import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { SESSION, fakeClient } from "../../../test/fake-client.ts";
import { renderApp } from "../../../test/render-app.tsx";
// The file of the pages of /me is there before the first test, so no test's wait holds its load.
import "../routes.tsx";

const PARAGRAPHS = {
  sv: [
    "Ett NortFox ID är din personliga inloggning. Med samma inloggning når du alla företag där du är användare.",
    "Uppgifterna här gäller dig, inte ett visst företag. Det du gör i ett företag sparas i företagets historik med ditt namn.",
  ],
  en: [
    "A NortFox ID is your personal sign-in. With the same sign-in you reach every company where you are a user.",
    "The details here are about you, not about a company. What you do in a company is kept in the company's history with your name.",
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
    // Only getSession: the section makes no call, and any other fails the test.
    await renderApp(fakeClient({ getSession: () => Promise.resolve({ ...SESSION, user: { ...SESSION.user, language } }) }), "/me/about");
    await expect.element(page.getByRole("heading", { level: 2, name: heading, exact: true })).toBeVisible();
    expect([...document.querySelectorAll("#content p")].map((one) => one.textContent)).toEqual(PARAGRAPHS[language]);
  });
});
