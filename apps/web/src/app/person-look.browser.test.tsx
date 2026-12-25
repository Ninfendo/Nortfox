// SPDX-License-Identifier: AGPL-3.0-only

// The person's look in the frame (issue #13, I4 and I5's screen half; plan
// 2.10; D33 and D55; docs/design/theming.md): once getMyAppearance has
// answered, the page shows the person's own style, colours, mode and fonts,
// and every other page, the login page and the company picker among them,
// the default look in the browser's own mode. Until the first answer the
// default look stays, and so it does when that read fails. A switch of
// company keeps the look with no other one between, also while the new
// frame reads the appearance again and when that read fails, but another
// person never sees the last one's, nor a change of it that is not saved.
// A file of the look that did not load
// is asked for again once the browser is online. A menu of glass paints the
// sidebar as the blend that the engine's contrast check computes.

import type { AppearanceValues, MyAppearance, Session } from "@nortfox/client";
import { DEFAULT_APPEARANCE, resolveAppearance, SHADCN_THEMES } from "@nortfox/engine";
import { sv, translator } from "@nortfox/i18n";
import { fontStack, STYLE_FILES } from "@nortfox/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { setColourScheme } from "../../test/colour-scheme.ts";
import { ANOTHER_IN_COMPANY, COMPANY, COMPANY_B, NO_METHODS, SESSION, SESSION_IN_B, SESSION_IN_COMPANY, companiesPage, deferred, fakeClient, meIn, refusal } from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";
import { holdSaveWait } from "../../test/save-wait.ts";
import { openPanel, option } from "../../test/switcher.ts";
import { chooseInUserMenu, userMenuButton } from "../../test/user-menu.ts";
import { keepAppearance, lookOf } from "./look.ts";
import { TAB_CHANNEL } from "./tabs.ts";

const { t } = translator("sv", sv);
const root = document.documentElement;

/** A person's values that differ from the default in each part of the look. */
const HERS: AppearanceValues = { ...DEFAULT_APPEARANCE, mode: "dark", base: "olive", accent: "teal", body: "figtree", heading: "lora" };

const own = (values: AppearanceValues): MyAppearance => ({ source: "own", values });

/** What of the look the page shows: its style, its mode, its background, its primary and its fonts. */
function shownLook() {
  const { style } = root;
  return {
    style: [...root.classList].filter((name) => name.startsWith("style-")),
    dark: root.classList.contains("dark"),
    background: style.getPropertyValue("--background"),
    primary: style.getPropertyValue("--primary"),
    body: style.getPropertyValue("--font-sans"),
    heading: style.getPropertyValue("--font-heading"),
  };
}

/** What of a look the page should show for `values`. */
function lookFor(values: AppearanceValues, mode: "light" | "dark") {
  const { fonts, [mode]: shown } = resolveAppearance(values);
  return {
    style: [`style-${values.style}`],
    dark: mode === "dark",
    background: shown.tokens["background"],
    primary: shown.tokens["primary"],
    body: fontStack(fonts.body),
    heading: fontStack(fonts.heading),
  };
}

const DEFAULT_LIGHT = lookFor(DEFAULT_APPEARANCE, "light");

/** The first look waits for its style file, which Tailwind compiles on its first load. */
const expectLook = (look: ReturnType<typeof lookFor>) => expect.poll(shownLook, { timeout: 10_000 }).toEqual(look);

/** A client whose session and appearance the test moves, as another tab's news and the switcher move them. */
function lookClient(first: () => Promise<MyAppearance>, more: Parameters<typeof fakeClient>[0] = {}) {
  let session: () => Promise<Session> = () => Promise.resolve(SESSION_IN_COMPANY);
  let appearance = first;
  const getMyAppearance = vi.fn(() => appearance());
  return {
    getMyAppearance,
    /** Another tab changed the session: this one reads it. */
    become: (next: Session) => {
      session = () => Promise.resolve(next);
      const other = new BroadcastChannel(TAB_CHANNEL);
      other.postMessage({ news: "company" });
      other.close();
    },
    /** What getMyAppearance answers from now on. */
    answers: (next: () => Promise<MyAppearance>) => {
      appearance = next;
    },
    client: fakeClient({
      getSession: () => session(),
      getMe: () => session().then((now) => meIn(now, [])),
      getMyAppearance,
      getLoginMethods: () => Promise.resolve(NO_METHODS),
      listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
      listRecentCompanies: () => Promise.resolve({ companies: [] }),
      logout: () => Promise.resolve(),
      selectCompany: () => {
        session = () => Promise.resolve(SESSION_IN_B);
        return Promise.resolve(SESSION_IN_B);
      },
      ...more,
    }),
  };
}

/** Every look that the page showed while it was watched, each once in a row. */
function watchLooks(): { readonly looks: () => string[]; readonly stop: () => void } {
  const looks: string[] = [];
  const note = () => {
    const { dark, background } = shownLook();
    const now = `${dark ? "dark" : "light"} ${background}`;
    if (looks.at(-1) !== now) {
      looks.push(now);
    }
  };
  note();
  const observer = new MutationObserver(note);
  observer.observe(root, { attributes: true, attributeFilter: ["class", "style"] });
  return {
    looks: () => looks,
    stop: () => {
      observer.disconnect();
    },
  };
}

const companyButton = (name: string) => page.getByRole("button", { name: new RegExp(`^${name}`, "u") });

beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await setColourScheme("light");
});

describe("the person's look (plan 2.10)", () => {
  it("shows the person's values in the frame, and the default look on the pages outside it", async () => {
    const { client } = lookClient(() => Promise.resolve(own(HERS)));
    await renderApp(client);
    await expectLook(lookFor(HERS, "dark"));
    // The logout leaves nothing of the look behind: the login page is the default's, in the browser's mode.
    await chooseInUserMenu(t("session.logout"));
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
    await expectLook(DEFAULT_LIGHT);
    const fonts = () => [...document.querySelectorAll("link[data-nortfox-font]")].map((link) => link.getAttribute("data-nortfox-font"));
    await expect.poll(fonts).toEqual(["inter"]);
  });

  it("shows the default look on the company picker's page, in the browser's mode, and the person's again in the frame", async () => {
    const { client, become } = lookClient(() => Promise.resolve(own({ ...HERS, mode: "light" })));
    await renderApp(client);
    await expectLook(lookFor({ ...HERS, mode: "light" }, "light"));
    await setColourScheme("dark");
    become(SESSION);
    await expect.element(page.getByRole("heading", { name: t("companies.title") })).toBeVisible();
    await expectLook(lookFor(DEFAULT_APPEARANCE, "dark"));
    await companyButton(COMPANY_B.name).click();
    await expectLook(lookFor({ ...HERS, mode: "light" }, "light"));
  });

  it("is light in the frame for a person who has chosen nothing, also in a dark browser, and follows the browser with System", async () => {
    await setColourScheme("dark");
    const nothing = lookClient(() => Promise.resolve({ source: "company", values: DEFAULT_APPEARANCE }));
    const { shown } = await renderApp(nothing.client);
    await expectLook(DEFAULT_LIGHT);
    await shown.unmount();
    const system = lookClient(() => Promise.resolve(own({ ...HERS, mode: "system" })));
    await renderApp(system.client);
    await expectLook(lookFor({ ...HERS, mode: "system" }, "dark"));
    await setColourScheme("light");
    await expectLook(lookFor({ ...HERS, mode: "system" }, "light"));
  });

  it("keeps the default look until the first read answers, and when that read fails", async () => {
    const answer = deferred<MyAppearance>();
    const slow = lookClient(() => answer.promise);
    const { shown } = await renderApp(slow.client);
    await expect.element(companyButton(COMPANY.name)).toBeVisible();
    await expectLook(DEFAULT_LIGHT);
    answer.resolve(own(HERS));
    await expectLook(lookFor(HERS, "dark"));
    await shown.unmount();
    const failing = lookClient(() => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))));
    await renderApp(failing.client);
    await expect.element(companyButton(COMPANY.name)).toBeVisible();
    await expect.poll(() => failing.getMyAppearance.mock.calls.length).toBeGreaterThan(0);
    await expectLook(DEFAULT_LIGHT);
  });

  it("keeps the look over a switch of company, with no other look between, also while the new frame's read runs and when it fails", async () => {
    const { client, become, answers, getMyAppearance } = lookClient(() => Promise.resolve(own(HERS)));
    await renderApp(client);
    await expectLook(lookFor(HERS, "dark"));
    const answer = deferred<MyAppearance>();
    answers(() => answer.promise);
    const calls = getMyAppearance.mock.calls.length;
    const watch = watchLooks();
    become(SESSION_IN_B);
    await expect.element(companyButton(COMPANY_B.name)).toBeVisible();
    await expect.poll(() => getMyAppearance.mock.calls.length).toBeGreaterThan(calls);
    answer.reject(refusal(500, "internal-error", t("problem.internal-error")));
    await new Promise((resolve) => setTimeout(resolve, 100));
    watch.stop();
    expect(watch.looks()).toEqual([`dark ${String(lookFor(HERS, "dark").background)}`]);
  });

  it("shows nothing of the last person's look to another person, whose own read has not answered", async () => {
    const { client, become, answers } = lookClient(() => Promise.resolve(own(HERS)));
    await renderApp(client);
    await expectLook(lookFor(HERS, "dark"));
    answers(() => new Promise<never>(() => undefined));
    become(ANOTHER_IN_COMPANY);
    await expect.element(userMenuButton(ANOTHER_IN_COMPANY.user.name)).toBeVisible();
    await expectLook(DEFAULT_LIGHT);
  });

  it.each([
    ["waits for its save", "is not answered"],
    ["waits for its save", "fails"],
    ["is being saved", "is not answered"],
    ["could not be saved", "is not answered"],
    ["could not be saved", "fails"],
  ])("shows nothing of the last person's change that %s to another person, whose own read %s", async (change, read) => {
    const wait = holdSaveWait();
    const updateMyAppearance = vi.fn<() => Promise<MyAppearance>>(() => new Promise<never>(() => undefined));
    if (change === "could not be saved") {
      updateMyAppearance.mockImplementation(() => Promise.reject(new TypeError("Failed to fetch")));
    }
    const { client, become, answers } = lookClient(() => Promise.resolve(own({ ...HERS, mode: "light" })), { updateMyAppearance });
    await renderApp(client);
    await openPanel();
    await option("Läge", "Mörkt").click();
    await expectLook(lookFor(HERS, "dark"));
    if (change !== "waits for its save") {
      wait.end();
      await expect.poll(() => updateMyAppearance.mock.calls.length).toBe(1);
    }
    if (change === "could not be saved") {
      await expect.element(page.getByText(/^Kunde inte spara\./u)).toBeVisible();
    }
    answers(() => (read === "fails" ? Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))) : new Promise<never>(() => undefined)));
    become(ANOTHER_IN_COMPANY);
    await expect.element(userMenuButton(ANOTHER_IN_COMPANY.user.name)).toBeVisible();
    await expectLook(DEFAULT_LIGHT);
    // Nothing of the change is sent for the other person either.
    wait.end();
    expect(updateMyAppearance).toHaveBeenCalledTimes(change === "waits for its save" ? 0 : 1);
  });
});

describe("keepAppearance", () => {
  it("asks again for a style's file that did not load once the browser is online, and shows the look then", async () => {
    const stopFirst = keepAppearance(DEFAULT_APPEARANCE);
    await expectLook(DEFAULT_LIGHT);
    stopFirst();
    // The first link of the style loads nothing: its address answers 404.
    const append = document.head.append.bind(document.head);
    const spy = vi.spyOn(document.head, "append").mockImplementation((...nodes) => {
      for (const node of nodes) {
        if (node instanceof HTMLLinkElement && node.getAttribute("href") === STYLE_FILES.vega) {
          node.href = "/no-such-style-2d-5.css";
        }
      }
      append(...nodes);
    });
    const stop = keepAppearance({ ...DEFAULT_APPEARANCE, style: "vega" });
    await expect.poll(() => spy.mock.calls.length).toBeGreaterThan(0);
    // The link goes once its 404 has come, which takes a busy machine more than a moment.
    await expect.poll(() => document.querySelectorAll("link[data-nortfox-style]").length, { timeout: 10_000 }).toBe(1);
    // The old style stays, whole.
    expect([...root.classList]).toContain("style-nova");
    spy.mockRestore();
    window.dispatchEvent(new Event("online"));
    await expectLook({ ...DEFAULT_LIGHT, style: ["style-vega"] });
    stop();
    // Nothing is asked for once the look is no longer kept.
    window.dispatchEvent(new Event("online"));
    const last = keepAppearance(DEFAULT_APPEARANCE);
    await expectLook(DEFAULT_LIGHT);
    last();
  });
});

describe("the menu of glass", () => {
  it.each([
    ["default-translucent", "light", "light"],
    ["inverted-translucent", "light", "dark"],
    ["inverted-translucent", "dark", "dark"],
  ] as const)("paints the sidebar of %s in %s mode as 70 % of its colour over the page, as the contrast check computes it", (menu, mode, sidebarOf) => {
    const values = { ...DEFAULT_APPEARANCE, menu, mode, base: "olive", accent: "olive" } as const;
    const sidebar = lookOf(resolveAppearance(values), false).tokens.find((token) => token.name === "--sidebar")?.value;
    const { olive } = SHADCN_THEMES;
    expect(sidebar).toBe(`color-mix(in srgb, ${olive[sidebarOf].sidebar} 70%, ${olive[mode].background})`);
  });

  it("leaves the sidebar of a solid menu as it is", () => {
    const tokens = resolveAppearance({ ...DEFAULT_APPEARANCE, menu: "inverted" }).light.tokens;
    expect(lookOf(resolveAppearance({ ...DEFAULT_APPEARANCE, menu: "inverted" }), false).tokens).toContainEqual({ name: "--sidebar", value: tokens["sidebar"] });
  });
});
