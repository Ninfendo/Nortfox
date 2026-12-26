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
// is asked for again once the browser is online. One that fails while it is
// online, as after an upgrade, reloads the page once, when the person's
// choice is saved, and then the switcher says that the look could not be
// shown. One that fails while the page holds what a reload would lose, such
// as a new NortFox ID's key, is asked for again once the page holds it no
// more, and reloads the page then (issue #236). A menu of glass paints the sidebar as the blend that the engine's
// contrast check computes.

import type { AppearanceValues, InvitationAcceptance, MyAppearance, Session } from "@nortfox/client";
import { DEFAULT_APPEARANCE, resolveAppearance, SHADCN_THEMES } from "@nortfox/engine";
import { sv, translator } from "@nortfox/i18n";
import { FONTS, fontStack, STYLE_FILES } from "@nortfox/ui";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { appearanceServer, ownAppearance } from "../../test/appearance-server.ts";
import { setColourScheme } from "../../test/colour-scheme.ts";
import { ANOTHER_IN_COMPANY, COMPANY, COMPANY_B, NO_LINKS, NO_METHODS, SESSION, SESSION_IN_B, SESSION_IN_COMPANY, SIGNED_OUT, companiesPage, deferred, fakeClient, meIn, refusal } from "../../test/fake-client.ts";
import { goOffline, goOnline } from "../../test/online.ts";
import { renderApp } from "../../test/render-app.tsx";
import { holdSaveWait } from "../../test/save-wait.ts";
import { openPanel, option } from "../../test/switcher.ts";
import { chooseInUserMenu, userMenuButton } from "../../test/user-menu.ts";
import { CHUNK_FLAG, ChunkGuard, forgetReload, pageLoad, reloading, useHoldsReload } from "./chunk-reload.tsx";
import { keepAppearance, lookOf } from "./look.ts";
import { PersonLookProvider, useLookLost } from "./person-look.tsx";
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
      getOperatorLinks: () => Promise.resolve(NO_LINKS),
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
  forgetReload();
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
    // Ljust holds in the frame, whatever the browser's mode is: the look of the pages outside it follows nothing there.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(shownLook()).toEqual(lookFor({ ...HERS, mode: "light" }, "light"));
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

/** An address that answers 404, as a file's old one does after an upgrade (D24). */
const GONE = "/no-such-file-2d-5.css";

/**
 * Every link of the file at `href` loads nothing until the function that it
 * gives back is called; `asked` says how many have come and gone. With
 * "held" the first one waits for its answer until `fails` is called.
 */
function loseFile(href: string, first?: "held"): { readonly asked: () => number; readonly fails: () => void; readonly back: () => void } {
  const append = document.head.append.bind(document.head);
  const lost: HTMLLinkElement[] = [];
  const spy = vi.spyOn(document.head, "append").mockImplementation((...nodes) => {
    for (const node of nodes) {
      if (node instanceof HTMLLinkElement && node.getAttribute("href") === href) {
        if (first === "held" && lost.length === 0) {
          node.removeAttribute("href");
        } else {
          node.href = GONE;
        }
        lost.push(node);
      }
    }
    append(...nodes);
  });
  return {
    asked: () => lost.filter((link) => !link.isConnected).length,
    fails: () => {
      for (const link of lost.filter((one) => !one.hasAttribute("href"))) {
        link.href = GONE;
      }
    },
    back: () => {
      spy.mockRestore();
    },
  };
}

describe("keepAppearance", () => {
  it("asks again for a style's file that did not load once the browser is online, and shows the look then", async () => {
    const stopFirst = keepAppearance(DEFAULT_APPEARANCE);
    await expectLook(DEFAULT_LIGHT);
    stopFirst();
    const vega = loseFile(STYLE_FILES.vega);
    const stop = keepAppearance({ ...DEFAULT_APPEARANCE, style: "vega" });
    // The link goes once its 404 has come, which takes a busy machine more than a moment.
    await expect.poll(vega.asked, { timeout: 10_000 }).toBe(1);
    // The old style stays, whole.
    expect([...root.classList]).toContain("style-nova");
    vega.back();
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

describe("a file of the look that does not load while the browser is online, as after an upgrade", () => {
  const LOST = "Servern svarade inte som väntat. Utseendet kunde inte visas.";
  /** What the status line of the save says, in the panel and on the page. */
  const status = () => page.getByRole("status").filter({ hasText: /^(Sparar\.|Sparat\.|Kunde inte spara\.|Servern svarade)/u }).elements().map(({ textContent }) => textContent);

  beforeEach(() => {
    // Each test stands for a page load of its own, whose reload the test counts.
    sessionStorage.removeItem(CHUNK_FLAG);
    pageLoad.startedAt = Date.now();
    pageLoad.failed = false;
  });

  afterEach(() => {
    sessionStorage.removeItem(CHUNK_FLAG);
    pageLoad.failed = false;
  });

  it.each([
    ["style's", "Stil", "Sera", STYLE_FILES.sera, { style: "sera" }],
    ["font's", "Typsnitt Brödtext", "Lora", FONTS.lora.css, { body: "lora" }],
  ] as const)("reloads the page once for a %s, to get the new build, when the choice is saved and not before", async (_which, name, choice, href, chosen) => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const wait = holdSaveWait();
    const server = appearanceServer();
    await renderApp(server.client, "/settings/appearance");
    await expect.element(option(name, choice)).toBeVisible();
    await expectLook(DEFAULT_LIGHT);
    const file = loseFile(href);
    await option(name, choice).click();
    await expect.poll(file.asked, { timeout: 10_000 }).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 100));
    // The choice waits for its save: a reload now would lose it.
    expect(reload).not.toHaveBeenCalled();
    wait.end();
    await expect.poll(() => reload.mock.calls.length, { timeout: 10_000 }).toBe(1);
    expect(server.updateMyAppearance.mock.calls.map(([values]) => values)).toEqual([{ ...DEFAULT_APPEARANCE, ...chosen }]);
  });

  it("does not reload while the choice could not be saved, which a reload would lose", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const wait = holdSaveWait();
    const server = appearanceServer();
    server.updateMyAppearance.mockImplementationOnce(() => Promise.reject(new TypeError("Failed to fetch")));
    await renderApp(server.client, "/settings/appearance");
    await expect.element(option("Stil", "Sera")).toBeVisible();
    await expectLook(DEFAULT_LIGHT);
    const file = loseFile(STYLE_FILES.sera);
    await option("Stil", "Sera").click();
    wait.end();
    await expect.poll(status).toEqual([t("appearance.save-failed")]);
    await expect.poll(file.asked, { timeout: 10_000 }).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(reload).not.toHaveBeenCalled();
    await expect.element(option("Stil", "Sera")).toBeChecked();
  });

  it.each(["the panel", "Mitt utseende"] as const)("keeps the old style after that reload, and says in the status line of %s that the look could not be shown, until it shows or another is chosen", async (place) => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    // The page load that the reload started: its mark is from just before it.
    sessionStorage.setItem(CHUNK_FLAG, String(pageLoad.startedAt - 1_000));
    const wait = holdSaveWait();
    // The page starts in the default look, whatever the test before this one left.
    const first = keepAppearance(DEFAULT_APPEARANCE);
    await expectLook(DEFAULT_LIGHT);
    first();
    const server = appearanceServer(ownAppearance({ style: "sera" }));
    const sera = loseFile(STYLE_FILES.sera);
    await renderApp(server.client, place === "the panel" ? "/" : "/settings/appearance");
    if (place === "the panel") {
      await openPanel();
    }
    await expect.element(option("Stil", "Sera")).toBeChecked();
    await expect.poll(status, { timeout: 10_000 }).toEqual([LOST]);
    expect(shownLook().style).toEqual(["style-nova"]);
    // Another style, whose file loads: nothing is left to say but that it is saved.
    await option("Stil", "Vega").click();
    await expect.poll(status).toEqual([t("appearance.saving")]);
    wait.end();
    await expect.poll(status).toEqual([t("appearance.saved")]);
    await expectLook({ ...DEFAULT_LIGHT, style: ["style-vega"] });
    // The lost one again: saved, and not shown.
    await option("Stil", "Sera").click();
    wait.end();
    await expect.poll(status, { timeout: 10_000 }).toEqual([`Sparat. ${LOST}`]);
    expect(shownLook().style).toEqual(["style-vega"]);
    // The file loads once the browser has been offline and is online again.
    sera.back();
    window.dispatchEvent(new Event("online"));
    await expect.poll(() => shownLook().style, { timeout: 10_000 }).toEqual(["style-sera"]);
    await expect.poll(status).toEqual([t("appearance.saved")]);
    expect(reload).not.toHaveBeenCalled();
  });

  it("waits for the connection when a file fails while the browser is offline: no reload, and nothing to say", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const wait = holdSaveWait();
    const server = appearanceServer();
    await renderApp(server.client, "/settings/appearance");
    await expect.element(option("Stil", "Sera")).toBeVisible();
    await expectLook(DEFAULT_LIGHT);
    const sera = loseFile(STYLE_FILES.sera);
    goOffline();
    await option("Stil", "Sera").click();
    await expect.poll(sera.asked, { timeout: 10_000 }).toBeGreaterThan(0);
    goOnline();
    wait.end();
    sera.back();
    await expect.poll(() => shownLook().style, { timeout: 10_000 }).toEqual(["style-sera"]);
    await expect.poll(status).toEqual([t("appearance.saved")]);
    expect(reload).not.toHaveBeenCalled();
  });

  it("tells nothing of a file that fails while the browser is offline, and that it came once it is online", async () => {
    const told: boolean[] = [];
    const vega = loseFile(STYLE_FILES.vega);
    goOffline();
    const stop = keepAppearance({ ...DEFAULT_APPEARANCE, style: "vega" }, (loaded) => {
      told.push(loaded);
    });
    await expect.poll(vega.asked, { timeout: 10_000 }).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(told).toEqual([]);
    vega.back();
    goOnline();
    await expect.poll(() => told, { timeout: 10_000 }).toEqual([true]);
    stop();
  });

  it("asks for the files again when the browser's mode changes, and hears that they came", async () => {
    const told: boolean[] = [];
    const first = keepAppearance(DEFAULT_APPEARANCE);
    await expectLook(DEFAULT_LIGHT);
    first();
    const vega = loseFile(STYLE_FILES.vega);
    const values: AppearanceValues = { ...DEFAULT_APPEARANCE, style: "vega", mode: "system" };
    const stop = keepAppearance(values, (loaded) => {
      told.push(loaded);
    });
    await expect.poll(() => told, { timeout: 10_000 }).toEqual([false]);
    vega.back();
    await setColourScheme("dark");
    await expectLook(lookFor(values, "dark"));
    await expect.poll(() => told).toEqual([false, true]);
    stop();
  });

  it("keeps the files of the last look to itself: one that fails after the next look came changes nothing", async () => {
    const told: string[] = [];
    const first = keepAppearance(DEFAULT_APPEARANCE);
    await expectLook(DEFAULT_LIGHT);
    first();
    const vega = loseFile(STYLE_FILES.vega);
    const stop = keepAppearance({ ...DEFAULT_APPEARANCE, style: "vega" }, (loaded) => {
      told.push(loaded ? "vega loaded" : "vega lost");
    });
    stop();
    const last = keepAppearance(DEFAULT_APPEARANCE, (loaded) => {
      told.push(loaded ? "nova loaded" : "nova lost");
    });
    await expect.poll(vega.asked, { timeout: 10_000 }).toBe(1);
    await expect.poll(() => told).toEqual(["nova loaded"]);
    last();
  });
});

describe("a style's file that does not load while the page holds what a reload would lose (#236)", () => {
  /** Long enough for what a failure brings to have come. */
  const settled = () => new Promise((resolve) => setTimeout(resolve, 100));

  beforeEach(() => {
    // Each test stands for a page load of its own, whose reload the test counts, and which has no style yet.
    sessionStorage.removeItem(CHUNK_FLAG);
    pageLoad.startedAt = Date.now();
    pageLoad.failed = false;
    for (const link of document.querySelectorAll("link[data-nortfox-style]")) {
      link.remove();
    }
    root.classList.remove(...shownLook().style);
  });

  afterEach(() => {
    sessionStorage.removeItem(CHUNK_FLAG);
    pageLoad.failed = false;
  });

  /** A part of the page that holds what a reload would lose, or no more, and says when the look is lost. */
  function Holds({ holds }: { readonly holds: boolean }) {
    useHoldsReload(holds);
    const lost = useLookLost();
    return (
      <>
        <p>{holds ? t("invitation.key") : t("start.title")}</p>
        {lost && <p>{t("appearance.look-failed")}</p>}
      </>
    );
  }

  /** The page in the default look, and what counts its reloads, and lets it hold nothing more. */
  async function held() {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const pageWith = (holds: boolean) => (
      <ChunkGuard>
        <PersonLookProvider>
          <Holds holds={holds} />
        </PersonLookProvider>
      </ChunkGuard>
    );
    const shown = await render(pageWith(true));
    return { reload, freed: () => shown.rerender(pageWith(false)) };
  }

  it.each([
    ["it is still gone, so the page reloads once", "gone", 2, 1],
    ["it comes, so the page stays", "comes", 1, 0],
  ] as const)("asks for the file once more when the page holds nothing any more: %s", async (_how, how, asked, reloads) => {
    const nova = loseFile(STYLE_FILES.nova);
    const { reload, freed } = await held();
    await expect.poll(nova.asked, { timeout: 10_000 }).toBe(1);
    await settled();
    expect(nova.asked()).toBe(1);
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(CHUNK_FLAG)).toBeNull();
    if (how === "comes") {
      nova.back();
    }
    await freed();
    if (how === "comes") {
      await expectLook(DEFAULT_LIGHT);
    } else {
      await expect.poll(() => reload.mock.calls.length, { timeout: 10_000 }).toBe(1);
    }
    await settled();
    expect(nova.asked()).toBe(asked);
    expect(reload).toHaveBeenCalledTimes(reloads);
  });

  it.each([
    ["it is still gone, so the page reloads once", "gone"],
    ["it comes, so the page stays", "comes"],
  ] as const)("reloads nothing while the browser is offline as the page holds nothing any more, which would give the browser's own error page, and asks for the file again once it is online: %s", async (_how, how) => {
    const nova = loseFile(STYLE_FILES.nova);
    const { reload, freed } = await held();
    await expect.poll(nova.asked, { timeout: 10_000 }).toBe(1);
    await settled();
    goOffline();
    await freed();
    await expect.poll(nova.asked, { timeout: 10_000 }).toBe(2);
    await settled();
    expect(reload).not.toHaveBeenCalled();
    if (how === "comes") {
      nova.back();
    }
    goOnline();
    if (how === "comes") {
      await expectLook(DEFAULT_LIGHT);
    } else {
      await expect.poll(() => reload.mock.calls.length, { timeout: 10_000 }).toBe(1);
    }
    await settled();
    expect(reload).toHaveBeenCalledTimes(how === "comes" ? 0 : 1);
  });

  it.each([
    ["it is still gone, so the page keeps the style that it has, and tells that the look is lost", "gone"],
    ["it comes, so the look shows", "comes"],
  ] as const)("asks for the file once more when the reload for it has not come after 30 seconds, as when the person has stopped it: %s", async (_how, how) => {
    const nova = loseFile(STYLE_FILES.nova);
    const { reload, freed } = await held();
    await expect.poll(nova.asked, { timeout: 10_000 }).toBe(1);
    await settled();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    await freed();
    await expect.poll(() => reload.mock.calls.length, { timeout: 10_000 }).toBe(1);
    expect(nova.asked()).toBe(2);
    if (how === "comes") {
      nova.back();
    }
    await vi.advanceTimersByTimeAsync(30_000);
    if (how === "comes") {
      await expectLook(DEFAULT_LIGHT);
    } else {
      await expect.element(page.getByText(t("appearance.look-failed"))).toBeVisible();
      expect(nova.asked()).toBe(3);
    }
    expect(reload).toHaveBeenCalledTimes(1);
    await expect.element(page.getByText(t("start.title"))).toBeVisible();
  });

  it("neither reloads the page nor shows the failed look, when the page load is the one that a reload for the file has started", async () => {
    sessionStorage.setItem(CHUNK_FLAG, String(pageLoad.startedAt - 1_000));
    const nova = loseFile(STYLE_FILES.nova);
    const { reload, freed } = await held();
    await expect.poll(nova.asked, { timeout: 10_000 }).toBe(1);
    await settled();
    await freed();
    await expect.poll(nova.asked, { timeout: 10_000 }).toBe(2);
    await settled();
    expect(reload).not.toHaveBeenCalled();
    await expect.element(page.getByText(t("start.title"))).toBeVisible();
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("keeps a new NortFox ID's key on the invitation page, and reloads the page once on the login page after Logga in", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const created: InvitationAcceptance = {
      user: SESSION.user,
      membership: { id: "7c9e1a3b-5d7f-4b9d-8e0a-2c4e6a8b0d1f", companyId: COMPANY.id, userId: SESSION.user.id, status: "active", idleTimeout: 120, workEmail: "elin@example.com", roles: [], programs: [], programsAdministered: [] },
      totpEnrolment: { otpauthUri: "otpauth://totp/NortFox:elin%40example.com?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=NortFox" },
    };
    const acceptance = deferred<InvitationAcceptance>();
    const nova = loseFile(STYLE_FILES.nova, "held");
    await renderApp(
      fakeClient({
        getSession: () => Promise.reject(SIGNED_OUT()),
        getInvitation: () => Promise.resolve({ name: "Nora Vik", firstName: "Nora", lastName: "Vik", email: "nora.vik@example.org", expiresAt: "2026-12-30T10:00:00.000Z", companyName: COMPANY.name, inviterName: "Elsa Lind" }),
        acceptInvitation: () => acceptance.promise,
        getLoginMethods: () => Promise.resolve(NO_METHODS),
        getOperatorLinks: () => Promise.resolve(NO_LINKS),
      }),
      "/invitations/nfi_MadeUpInvitationTokenOfTheLookTest_000000001",
    );
    await page.getByRole("radio", { name: t("invitation.new-identity") }).click();
    await page.getByLabelText(t("invitation.password"), { exact: true }).fill("noras nya lösenord i testet");
    const create = page.getByRole("button", { name: t("invitation.create") });
    await create.click();
    await expect.element(create).toHaveAttribute("aria-busy", "true");
    // The file, asked for since the page showed, fails now.
    nova.fails();
    await expect.poll(nova.asked, { timeout: 10_000 }).toBe(1);
    acceptance.resolve(created);
    const key = page.getByText("JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP");
    await expect.element(key).toBeVisible();
    await settled();
    expect(reload).not.toHaveBeenCalled();
    await page.getByRole("button", { name: t("outside.sign-in-again") }).click();
    await expect.element(page.getByLabelText(t("login.identifier"))).toBeVisible();
    await expect.poll(() => reload.mock.calls.length, { timeout: 10_000 }).toBe(1);
    await settled();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(page.getByText(t("app.page-failed")).elements()).toEqual([]);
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
