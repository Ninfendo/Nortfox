// SPDX-License-Identifier: AGPL-3.0-only

// The brand buttons on the login page (issue #13, L2's screen half; plan
// 2.4, D51, logo policy A). A provider whose kind is google, microsoft or
// apple gets its brand's button when getLoginMethods says that the install
// serves the brand's logo file, and NortFox's own button with the brand's
// title when it does not; a provider of the install's own gets NortFox's own
// button with its name; BankID shows only with a provider, by the same rule.
// The buttons come in the order BankID, Google, Microsoft, Apple, then the
// others, all of one size. On the login page they come before the password
// form, each in view without scrolling at 1280 by 800 and at 360 by 640, as
// Apple asks (login.md). The long name of a provider of the install's own
// breaks onto more lines, whole, and so does a brand's title when the browser's
// text is large, so the page never scrolls sideways. Each goes to its
// start through goToServer. No image's address holds an id or a name from the
// answer. The repository holds no logo: no image is loaded as a brand's.

import type { LoginMethods } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { NO_LINKS, SIGNED_OUT, fakeClient } from "../../test/fake-client.ts";
import { setDefaultFontSize } from "../../test/font-size.ts";
import { lacking } from "../../test/older-browser.ts";
import { renderApp } from "../../test/render-app.tsx";
import { renderInLanguage } from "../../test/texts.tsx";
import { onCounted } from "../api/call.ts";
import { leaving } from "../api/navigate.ts";
import { TAB_CHANNEL } from "../app/tabs.ts";
import { SignInButtons } from "./sign-in-buttons.tsx";

const swedish = translator("sv", sv);
const english = translator("en", en);
const { t } = swedish;

/** A provider of the install's own whose id and name an answer gives; neither may reach an address. */
const OWN = { id: "made-up-id", name: "Made Up Name", kind: "oidc" } as const;

const METHODS: LoginMethods = {
  bankId: false,
  oidcProviders: [OWN, { id: "apple", name: "Apple", kind: "apple" }, { id: "microsoft", name: "Microsoft", kind: "microsoft" }, { id: "google", name: "Google", kind: "google" }],
  logos: ["google", "apple"],
};

const buttons = () => [...document.querySelectorAll<HTMLElement>("[data-sign-in]")];

beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the sign-in buttons", () => {
  it("come in the order Google, Microsoft, Apple, then the install's own, whatever the providers file's order", async () => {
    await render(<SignInButtons methods={METHODS} online />);
    expect(buttons().map((button) => button.textContent)).toEqual([
      t("login.with-google"),
      t("login.with-microsoft"),
      t("login.with-apple"),
      t("login.with-provider", { name: OWN.name }),
    ]);
  });

  it("come in that order in a browser with no Array.prototype.toSorted too, since they sort a copy in place", async () => {
    onTestFinished(lacking(Array.prototype, "toSorted"));
    await render(<SignInButtons methods={{ ...METHODS, bankId: true }} online />);
    expect(buttons().map((button) => button.textContent)).toEqual([
      t("login.with-bankid"),
      t("login.with-google"),
      t("login.with-microsoft"),
      t("login.with-apple"),
      t("login.with-provider", { name: OWN.name }),
    ]);
  });

  it("show Google's and Apple's logos from their fixed addresses, and give Microsoft, whose file the install lacks, NortFox's own button", async () => {
    await render(<SignInButtons methods={METHODS} online />);
    const images = (name: string) => [...page.getByRole("button", { name }).element().querySelectorAll("img")].map((image) => image.getAttribute("src"));
    expect(images(t("login.with-google"))).toEqual(["/brand-logos/google.svg"]);
    expect(images(t("login.with-apple"))).toEqual(["/brand-logos/apple.svg"]);
    expect(images(t("login.with-microsoft"))).toEqual([]);
    expect(images(t("login.with-provider", { name: OWN.name }))).toEqual([]);
    const branded = (name: string) => page.getByRole("button", { name }).element().getAttribute("data-sign-in");
    expect(branded(t("login.with-microsoft"))).toBe("microsoft");
  });

  it("give no image an address with an id or a name from the answer", async () => {
    const hostile: LoginMethods = { bankId: true, oidcProviders: [{ id: "x", name: "../../v1/me", kind: "oidc" }, ...METHODS.oidcProviders], logos: ["bankid", "google", "microsoft", "apple"] };
    await render(<SignInButtons methods={hostile} online />);
    const sources = [...document.querySelectorAll("img")].map((image) => image.getAttribute("src"));
    expect(sources).toEqual(["/brand-logos/bankid.svg", "/brand-logos/google.svg", "/brand-logos/microsoft.svg", "/brand-logos/apple.svg"]);
    for (const source of sources) {
      expect(source).not.toContain(OWN.id);
      expect(source).not.toContain("v1");
    }
  });

  it("give the brands' colours in light and dark mode, as login.md gives them", async () => {
    await render(<SignInButtons methods={METHODS} online />);
    const google = page.getByRole("button", { name: t("login.with-google") }).element();
    const apple = page.getByRole("button", { name: t("login.with-apple") }).element();
    expect(getComputedStyle(google).backgroundColor).toBe("rgb(255, 255, 255)");
    expect(getComputedStyle(google).color).toBe("rgb(31, 31, 31)");
    expect(getComputedStyle(apple).borderTopColor).toBe("rgb(0, 0, 0)");
    document.documentElement.classList.add("dark");
    try {
      // The buttons' transition takes a moment to reach the dark mode's colours.
      await expect.poll(() => getComputedStyle(apple).borderTopColor).toBe("rgba(0, 0, 0, 0)");
      expect(getComputedStyle(google).backgroundColor).toBe("rgb(255, 255, 255)");
      expect(getComputedStyle(apple).backgroundColor).toBe("rgb(255, 255, 255)");
    } finally {
      document.documentElement.classList.remove("dark");
    }
  });

  it("give each title in Swedish and in English", async () => {
    const shown = await render(<SignInButtons methods={{ ...METHODS, bankId: true }} online />);
    const titles = () => buttons().map((button) => button.textContent);
    expect(titles()).toEqual([t("login.with-bankid"), t("login.with-google"), t("login.with-microsoft"), t("login.with-apple"), t("login.with-provider", { name: OWN.name })]);
    await shown.unmount();
    await renderInLanguage("en", <SignInButtons methods={{ ...METHODS, bankId: true }} online />);
    await expect.poll(titles).toEqual([
      english.t("login.with-bankid"),
      english.t("login.with-google"),
      english.t("login.with-microsoft"),
      english.t("login.with-apple"),
      english.t("login.with-provider", { name: OWN.name }),
    ]);
    expect(english.t("login.with-google")).not.toBe(t("login.with-google"));
  });

  it("are all of one size", async () => {
    await render(<SignInButtons methods={{ ...METHODS, bankId: true }} online />);
    const boxes = buttons().map((button) => button.getBoundingClientRect());
    expect(boxes).toHaveLength(5);
    for (const box of boxes) {
      expect(box.height).toBe(40);
      expect(box.width).toBe(boxes[0]?.width);
    }
  });

  it.each([
    [1280, 800],
    [360, 640],
  ])("come before the password form on the login page, each in view without scrolling at %i by %i", async (width, height) => {
    await page.viewport(width, height);
    const client = fakeClient({ getSession: () => Promise.reject(SIGNED_OUT()), getLoginMethods: () => Promise.resolve({ ...METHODS, bankId: true }), getOperatorLinks: () => Promise.resolve(NO_LINKS) });
    await renderApp(client, "/login");
    await expect.element(page.getByRole("button", { name: t("login.with-bankid") })).toBeVisible();
    const form = page.getByRole("button", { name: t("login.submit") }).element().closest("form");
    expect(form).not.toBeNull();
    expect(buttons()).toHaveLength(5);
    for (const button of buttons()) {
      expect(button.compareDocumentPosition(form as Node) & Node.DOCUMENT_POSITION_FOLLOWING, button.textContent).toBeTruthy();
      expect(button.getBoundingClientRect().bottom, button.textContent).toBeLessThanOrEqual(window.innerHeight);
    }
    expect(document.scrollingElement?.scrollTop).toBe(0);
  });

  it("show the long name of a provider of the install's own whole at 360 px, on more lines and clear of its icon, so the page never scrolls sideways (login.md, sections 1 and 2)", async () => {
    await page.viewport(360, 640);
    const name = "Made Up Name ".repeat(8).slice(0, 100).trim();
    const client = fakeClient({ getSession: () => Promise.reject(SIGNED_OUT()), getLoginMethods: () => Promise.resolve({ ...METHODS, oidcProviders: [{ ...OWN, name }] }), getOperatorLinks: () => Promise.resolve(NO_LINKS) });
    await renderApp(client, "/login");
    const button = page.getByRole("button", { name: t("login.with-provider", { name }), exact: true });
    await expect.element(button).toBeVisible();
    // The page's own font, whose letters are wider than the browser's, comes after the first paint.
    await document.fonts.ready;
    expect(document.documentElement.scrollWidth).toBe(360);
    const box = button.element().getBoundingClientRect();
    const title = button.getByText(t("login.with-provider", { name })).element();
    const icon = button.element().querySelector("svg")?.getBoundingClientRect();
    expect(title.scrollWidth).toBeLessThanOrEqual(title.clientWidth);
    expect(getComputedStyle(title).textOverflow).toBe("clip");
    expect(title.getBoundingClientRect().left).toBeGreaterThan(icon?.right ?? Number.POSITIVE_INFINITY);
    expect(title.getBoundingClientRect().right).toBeLessThan(box.right);
    // The button grows with its title, whose every line is inside it.
    expect(box.height).toBeGreaterThan(40);
    expect(title.getBoundingClientRect().top).toBeGreaterThan(box.top);
    expect(title.getBoundingClientRect().bottom).toBeLessThan(box.bottom);
  });

  it.each([
    [320, 640],
    [360, 640],
    [1280, 800],
  ])("show each title whole inside its button at %i by %i with a default font of 32 px in the browser, and the page does not scroll sideways (login.md, sections 1 and 2)", async (width, height) => {
    onTestFinished(() => setDefaultFontSize(16));
    await setDefaultFontSize(32);
    await page.viewport(width, height);
    const client = fakeClient({ getSession: () => Promise.reject(SIGNED_OUT()), getLoginMethods: () => Promise.resolve({ ...METHODS, bankId: true, logos: ["bankid", "google", "microsoft", "apple"] }), getOperatorLinks: () => Promise.resolve(NO_LINKS) });
    await renderApp(client, "/login");
    await expect.element(page.getByRole("button", { name: t("login.with-bankid") })).toBeVisible();
    // The page's own font, whose letters are wider than the browser's, comes after the first paint.
    await document.fonts.ready;
    expect(getComputedStyle(document.documentElement).fontSize).toBe("32px");
    expect(buttons()).toHaveLength(5);
    for (const button of buttons()) {
      const box = button.getBoundingClientRect();
      // The letters, which may run out of the title's own box.
      const letters = document.createRange();
      letters.selectNodeContents([...button.querySelectorAll("span")].at(-1) ?? button);
      const title = letters.getBoundingClientRect();
      expect(title.width, button.textContent).toBeGreaterThan(0);
      expect([title.left > box.left, title.right < box.right, title.top > box.top, title.bottom < box.bottom], button.textContent).toEqual([true, true, true, true]);
    }
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
  });

  it("go to each provider's start through goToServer, with its id", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    await render(<SignInButtons methods={METHODS} online />);
    for (const [name, id] of [
      [t("login.with-google"), "google"],
      [t("login.with-microsoft"), "microsoft"],
      [t("login.with-apple"), "apple"],
      [t("login.with-provider", { name: OWN.name }), OWN.id],
    ] as const) {
      await page.getByRole("button", { name }).click();
      expect(to).toHaveBeenLastCalledWith(`/v1/auth/oidc/${id}/start`);
    }
    expect(to).toHaveBeenCalledTimes(4);
  });

  it("tell the browser's other tabs that a sign-in leaves, before the browser goes, so the logout of an idle end there gives up (U1)", async () => {
    const other = new BroadcastChannel(TAB_CHANNEL);
    const heard: unknown[] = [];
    other.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
      heard.push(data);
    });
    const order: string[] = [];
    onTestFinished(
      onCounted(({ step, signsIn }) => {
        order.push(`${step} ${String(signsIn)}`);
      }),
    );
    vi.spyOn(leaving, "to").mockImplementation(() => {
      order.push("the browser goes");
    });
    const client = fakeClient({ getSession: () => Promise.reject(SIGNED_OUT()), getLoginMethods: () => Promise.resolve(METHODS), getOperatorLinks: () => Promise.resolve(NO_LINKS) });
    await renderApp(client, "/login");
    const google = page.getByRole("button", { name: t("login.with-google") });
    await expect.element(google).toBeVisible();
    order.length = 0;
    await google.click();
    expect(order).toEqual(["left true", "the browser goes"]);
    await expect.poll(() => heard.at(-1)).toEqual({ at: expect.any(Number) as number, step: "left", signsIn: true });
    other.close();
  });

  it("show no button for a kind that the answer does not give", async () => {
    await render(<SignInButtons methods={{ bankId: false, oidcProviders: [{ id: "google", name: "Google", kind: "google" }], logos: ["google", "apple"] }} online />);
    expect(buttons().map((button) => button.textContent)).toEqual([t("login.with-google")]);
  });

  it("show BankID's logo when the install serves its file, and NortFox's own BankID button when it does not; both open BankID's view, and neither leaves the page", async () => {
    const to = vi.spyOn(leaving, "to").mockImplementation(() => undefined);
    const onBankId = vi.fn();
    const shown = await render(<SignInButtons methods={{ bankId: true, oidcProviders: [], logos: ["bankid"] }} online onBankId={onBankId} />);
    const bankId = () => page.getByRole("button", { name: t("login.with-bankid") });
    expect([...bankId().element().querySelectorAll("img")].map((image) => image.getAttribute("src"))).toEqual(["/brand-logos/bankid.svg"]);
    await bankId().click();
    expect(onBankId).toHaveBeenCalledTimes(1);
    await shown.unmount();
    await render(<SignInButtons methods={{ bankId: true, oidcProviders: [], logos: [] }} online onBankId={onBankId} />);
    expect(bankId().element().querySelectorAll("img")).toHaveLength(0);
    await bankId().click();
    expect(onBankId).toHaveBeenCalledTimes(2);
    expect(to).not.toHaveBeenCalled();
  });

  it("need a connection while the browser is offline", async () => {
    await render(<SignInButtons methods={METHODS} online={false} />);
    for (const button of buttons()) {
      expect(button.getAttribute("aria-disabled")).toBe("true");
    }
    await expect.element(page.getByRole("button", { name: t("login.with-google") })).toHaveAccessibleDescription(t("outside.needs-connection"));
  });

  it("show nothing for an install with no provider", async () => {
    await render(<SignInButtons methods={{ bankId: false, oidcProviders: [], logos: ["google"] }} online />);
    expect(buttons()).toEqual([]);
  });
});
