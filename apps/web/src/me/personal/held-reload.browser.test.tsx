// SPDX-License-Identifier: AGPL-3.0-only

// A row of Personuppgifter that stands open, a dialog that asks for the
// proof of a change, and the code step of a new e-mail address hold what the
// person has typed. A file of the app that is gone after an upgrade reloads
// the page (app/chunk-reload.tsx), and that would take it away, or cut off
// the change that runs. So the page waits with the reload until the row or
// the dialog has closed (useHoldsReload; issue #236). The file here is the one of the English texts, which the page
// asks for when another tab has changed the person's language. The page
// keeps that file once it has come, so no test lets it come. The people are
// made up, with the test values of scripts/fixtures/test-values.txt.

import type { Me, Operations } from "@nortfox/client";
import type { en } from "@nortfox/i18n/en";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { NO_METHODS } from "../../../test/fake-client.ts";
import { EXPIRES_AT, button, field, open, password, personServer, row } from "../../../test/personal-rows.ts";
import { renderApp } from "../../../test/render-app.tsx";
import { CHUNK_FLAG, forgetReload, pageLoad, reloading } from "../../app/chunk-reload.tsx";
import { englishFile } from "../../app/texts.tsx";

const load = englishFile.load;
/** The English file fails, as Vite tells it. */
const failing = vi.fn(() => {
  window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
  const nothing: unknown = undefined;
  return Promise.resolve(nothing as { readonly en: typeof en });
});

beforeEach(() => {
  sessionStorage.removeItem(CHUNK_FLAG);
  // Each test stands for a page load of its own.
  pageLoad.startedAt = Date.now();
  pageLoad.failed = false;
  englishFile.load = failing;
});

afterEach(() => {
  vi.restoreAllMocks();
  forgetReload();
  sessionStorage.removeItem(CHUNK_FLAG);
  failing.mockClear();
  englishFile.load = load;
  document.documentElement.lang = "sv";
});

/** A part of the page that holds what the person has typed. */
interface Held {
  readonly what: string;
  /** What getMe gives beside the person. */
  readonly more?: Partial<Me>;
  /** Opens it, and types in it. */
  readonly opens: () => Promise<void>;
  readonly holds: () => ReturnType<typeof field>;
  readonly typed: string;
}

const withBankId: Partial<Operations> = { getLoginMethods: () => Promise.resolve({ ...NO_METHODS, bankId: true }) };

it.each<Held>([
  {
    what: "an open row",
    opens: async () => {
      await open("Ändra namn");
      await userEvent.fill(field("Förnamn"), "Elina");
    },
    holds: () => field("Förnamn"),
    typed: "Elina",
  },
  {
    what: "a dialog that asks for the proof of a change",
    opens: async () => {
      await userEvent.click(button("Lägg till personnummer"));
      await userEvent.fill(password(), "a-made-up-password");
    },
    holds: password,
    typed: "a-made-up-password",
  },
  {
    what: "the code step of a new e-mail address",
    more: { emailChange: { email: "elin.ny@example.org", expiresAt: EXPIRES_AT } },
    opens: () => userEvent.fill(field("Verifieringskod"), "4173"),
    holds: () => field("Verifieringskod"),
    typed: "4173",
  },
])("a file that fails while $what holds what was typed reloads the page only once it has closed", async ({ more, opens, holds, typed }) => {
  const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
  const server = personServer(undefined, more);
  await renderApp(server.client(withBankId), "/me");
  await expect.poll(() => row("Personnummer")).toBeDefined();
  await opens();
  // Another tab has changed the person's language, and the person comes back to this one.
  server.becomes({ ...server.me(), user: { ...server.me().user, language: "en" } });
  window.dispatchEvent(new Event("focus"));
  await expect.poll(() => failing.mock.calls.length).toBeGreaterThan(0);
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(reload).not.toHaveBeenCalled();
  expect((holds().element() as HTMLInputElement).value).toBe(typed);
  expect(page.getByRole("alert").elements()).toEqual([]);
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => reload.mock.calls.length).toBe(1);
});
