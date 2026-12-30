// SPDX-License-Identifier: AGPL-3.0-only

// The theme switcher (issue #13, I33; plan 2.10; D13, D33; docs/design/
// theming.md, The switcher), in the side panel "Utseende" that the user
// menu opens and on the page "Mitt utseende". Both show every setting in
// theming.md's order, each a radio group whose options say aria-checked,
// with the swatches named by their colour and the chosen name written
// beside the heading. A setting that another one locks shows its value, or
// the options that cannot be picked, with the reason, and gets the saved
// value back when the lock goes. The footer says whose values they are,
// opens the page and takes the person's own values away.
// The panel is 420 px at the right edge and not modal: the page beside it
// stays in use, Tab leaves it, and Esc closes the menu or the dialog over
// it before the panel. Under 768 px it covers the screen as a modal sheet,
// with its header and its footer in view. It stays open when the company
// changes, with focus on the switcher, and closes when the person leaves the
// frame, for the company picker or for Hantera NortFox ID, and when the
// person changes. What the panel saves is appearance/save.browser.test.tsx.

import type { AppearanceValues, MyAppearance, Session } from "@nortfox/client";
import { APPEARANCE_SETTINGS, BASE_COLOURS, DEFAULT_APPEARANCE, HUES, SHADCN_THEMES } from "@nortfox/engine";
import { sv, translator, type TextKey } from "@nortfox/i18n";
import { en } from "@nortfox/i18n/en";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { appearanceServer, ownAppearance } from "../../test/appearance-server.ts";
import { setColourScheme } from "../../test/colour-scheme.ts";
import { motionEnded, textContrast } from "../../test/contrast.ts";
import { cutSides } from "../../test/focus-ring.ts";
import { setDefaultFontSize } from "../../test/font-size.ts";
import { setForcedColours } from "../../test/forced-colours.ts";
import { ANOTHER_IN_COMPANY, COMPANY, COMPANY_B, NO_LINKS, NO_METHODS, SESSION_IN_B, SESSION_IN_COMPANY, companiesPage, deferred, meIn, refusal } from "../../test/fake-client.ts";
import { dropped, goOffline, goOnline } from "../../test/online.ts";
import { renderApp } from "../../test/render-app.tsx";
import { coveredOrHidden } from "../../test/seen.ts";
import { closePanel, lockedSetting, openPanel, option, panel, setting } from "../../test/switcher.ts";
import { chooseInUserMenu, openUserMenu, userMenuButton } from "../../test/user-menu.ts";
import { wordsPast } from "../../test/words-past.ts";
import { TAB_CHANNEL } from "../app/tabs.ts";

const texts = translator("sv", sv);
const { t } = texts;
const word = (key: string) => texts.text({ key: key as TextKey });

const PAGE = "/settings/appearance";

/** Each radio group's name, in theming.md's order, with the setting that it changes. */
const SETTINGS = [
  ["Läge", "mode"],
  ["Stil", "style"],
  ["Basfärg", "base"],
  ["Temafärg", "accent"],
  ["Diagramfärger", "chart"],
  ["Hörn", "radius"],
  ["Tabeller Täthet", "density"],
  ["Tabeller Radfärg", "rowTint"],
  ["Meny Färg", "menu"],
  ["Meny Accent", "menuAccent"],
  ["Typsnitt Brödtext", "body"],
  ["Typsnitt Rubriker", "heading"],
  ["Talformat", "numberFormat"],
] as const;

/** The start of the key of a setting's option names in the catalogue. */
const NAMES: Readonly<Record<string, string>> = {
  mode: "appearance.mode",
  style: "appearance.style",
  base: "appearance.colour",
  accent: "appearance.colour",
  chart: "appearance.colour",
  radius: "appearance.radius",
  density: "appearance.density",
  rowTint: "appearance.row-tint",
  menu: "appearance.menu",
  menuAccent: "appearance.menu-accent",
  body: "appearance.font",
  heading: "appearance.font",
};

/** The names of a setting's options, in the catalogue's order, with a colour's own grey first. */
function optionsOf(id: (typeof SETTINGS)[number][1]): string[] {
  // Talformat's choices show an amount each; number-format.browser.test.tsx has the forms, and this browser is English.
  if (id === "numberFormat") {
    return [`${t("appearance.number-format.browser")} -1,234.50`, "-1234,50", "-1,234.50"];
  }
  if (id === "accent" || id === "chart") {
    return [DEFAULT_APPEARANCE.base, ...HUES].map((colour) => word(`appearance.colour.${colour}`));
  }
  return APPEARANCE_SETTINGS[id].map((value) => (value === "inherit" ? t("appearance.heading.inherit") : word(`${String(NAMES[id])}.${value}`)));
}

/** An option of a setting, by the two names. */
type Choice = readonly [string, string];

/** Choices that move the value in force of a setting from outside its group; the option in force of the setting before it; and its own, with the one that ArrowRight gives. */
const MOVED: readonly { readonly of: string; readonly saved: Partial<AppearanceValues>; readonly choices: readonly (Choice | "Återställ")[]; readonly before: Choice; readonly stop: readonly [string, string, string] }[] = [
  {
    of: "Hörn, once Rhea has no Stora",
    saved: {},
    choices: [
      ["Hörn", "Stora"],
      ["Stil", "Rhea"],
    ],
    before: ["Diagramfärger", "Neutral"],
    stop: ["Hörn", "Stilens", "Inga"],
  },
  {
    of: "Meny Färg, once Mörkt has no inverted menu",
    saved: {},
    choices: [
      ["Meny Färg", "Inverterat glas"],
      ["Läge", "Mörkt"],
    ],
    before: ["Tabeller Radfärg", "Åtgärd"],
    stop: ["Meny Färg", "Glas", "Standard"],
  },
  { of: "Stil, after Återställ", saved: {}, choices: [["Stil", "Sera"], "Återställ"], before: ["Läge", "Ljust"], stop: ["Stil", "Nova", "Maia"] },
  { of: "Basfärg, after Återställ from saved values", saved: { base: "taupe", accent: "taupe" }, choices: ["Återställ"], before: ["Stil", "Nova"], stop: ["Basfärg", "Neutral", "Sten"] },
];

/** The name that `labelled` takes from the elements that aria-labelledby gives, or from aria-label. */
function nameOf(labelled: Element): string {
  const by = labelled.getAttribute("aria-labelledby");
  if (by === null) {
    return labelled.getAttribute("aria-label") ?? "";
  }
  return by
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");
}

/** The radio groups of the page's side panel, or of its content. */
const groups = () => [...document.querySelectorAll("[role=radiogroup]")];

/** Shows the switcher in the side panel, opened from the user menu, or on its page. */
async function show(place: "the panel" | "Mitt utseende", saved?: MyAppearance, more?: Parameters<typeof appearanceServer>[1]) {
  const server = appearanceServer(saved, more);
  const app = await renderApp(server.client, place === "the panel" ? "/" : PAGE);
  if (place === "the panel") {
    await openPanel();
  } else {
    await expect.element(setting("Läge")).toBeVisible();
  }
  return { ...server, ...app };
}

const startOfName = (name: string) => new RegExp(`^${name}`, "u");
const switcher = (name = COMPANY.name) => page.getByRole("button", { name: startOfName(name) });
const reasonOf = (group: Element) =>
  (group.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");

beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(async () => {
  vi.restoreAllMocks();
  // The data cache hears the browser's online event too, and pauses its reads while offline: the next test starts online.
  window.dispatchEvent(new Event("online"));
  await setColourScheme("light");
  await page.viewport(1280, 800);
});

describe.each(["the panel", "Mitt utseende"] as const)("the switcher in %s (I33)", (place) => {
  it("shows every setting in theming.md's order, each a radio group whose saved value alone has aria-checked", async () => {
    await show(place);
    expect(groups().map(nameOf)).toEqual(SETTINGS.map(([name]) => name));
    for (const [name, id] of SETTINGS) {
      const radios = [...setting(name).element().querySelectorAll("[role=radio]")];
      expect(radios.map((radio) => nameOf(radio) || radio.textContent), name).toEqual(optionsOf(id));
      const checked = radios.filter((radio) => radio.getAttribute("aria-checked") === "true");
      expect(checked, name).toHaveLength(1);
      expect(radios.every((radio) => radio.hasAttribute("aria-checked")), name).toBe(true);
    }
    await expect.element(option("Läge", "Ljust")).toBeChecked();
    await expect.element(option("Stil", "Nova")).toBeChecked();
    await expect.element(option("Temafärg", "Neutral")).toBeChecked();
    await expect.element(option("Typsnitt Rubriker", "Samma som brödtext")).toBeChecked();
  });

  it("is one Tab stop for each setting, and the arrows move and choose", async () => {
    const { updateMyAppearance } = await show(place);
    (option("Läge", "Ljust").element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(option("Läge", "Mörkt")).toHaveFocus();
    await expect.element(option("Läge", "Mörkt")).toBeChecked();
    await userEvent.keyboard("{Tab}");
    await expect.element(option("Stil", "Nova")).toHaveFocus();
    await userEvent.keyboard("{Tab}");
    await expect.element(option("Basfärg", "Neutral")).toHaveFocus();
    await expect.poll(() => updateMyAppearance.mock.calls.length).toBe(1);
  });

  it.each([600, 720, 800, 900, 1080])("shows the whole focus ring of each control that Tab and Shift+Tab scroll to, in a window %s px high (#207)", async (height) => {
    await page.viewport(1280, height);
    await show(place);
    await motionEnded();
    const last = page.getByRole("button", { name: "Återställ" }).element();
    const start = place === "the panel" ? closePanel().element() : document.getElementById("content");
    (start as HTMLElement).focus();
    /** What has focus, by its setting or its own name, with the sides that are cut off. */
    const seen = () => {
      const now = document.activeElement ?? document.body;
      const group = now.closest("[role=radiogroup]");
      return { at: group === null ? now.textContent : nameOf(group), cut: cutSides(now) };
    };
    const names = [...SETTINGS.map(([name]) => name), ...(place === "the panel" ? ["Öppna som sida"] : []), "Återställ"];
    for (const at of names) {
      await userEvent.keyboard("{Tab}");
      expect(seen()).toEqual({ at, cut: [] });
    }
    expect(document.activeElement).toBe(last);
    for (const at of names.slice(0, -1).reverse()) {
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      expect(seen()).toEqual({ at, cut: [] });
    }
  });

  it.each(MOVED)("has the Tab stop on the value in force, whose arrows move on from it, also when another choice changed it: $of", async ({ saved, choices, before, stop: [name, chosen, next] }) => {
    await show(place, ownAppearance(saved));
    for (const choice of choices) {
      if (choice === "Återställ") {
        await page.getByRole("button", { name: choice }).click();
      } else {
        const [changed, to] = choice;
        await option(changed, to).click();
      }
    }
    await expect.element(option(name, chosen)).toBeChecked();
    (option(...before).element() as HTMLElement).focus();
    await userEvent.keyboard("{Tab}");
    await expect.element(option(name, chosen)).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(option(name, next)).toHaveFocus();
    await expect.element(option(name, next)).toBeChecked();
  });

  it("has one Tab stop in each group, on the value in force, also when another tab's values came while focus was elsewhere", async () => {
    const { updateMyAppearance } = await show(place);
    const content = document.getElementById("content");
    content?.focus();
    expect(document.activeElement).toBe(content);
    // Another tab saves, and this one reads the values when it gains focus.
    await updateMyAppearance({ ...DEFAULT_APPEARANCE, style: "sera", base: "olive", accent: "red", body: "lora" }, { idempotencyKey: "made-up" });
    window.dispatchEvent(new Event("focus"));
    await expect.element(option("Stil", "Sera")).toBeChecked();
    // Back into the switcher, whose controls Base UI takes out of the Tab order while focus is outside the panel.
    (page.getByRole("button", { name: "Återställ" }).element() as HTMLElement).focus();
    const those = (which: string) => groups().map((group) => [...group.querySelectorAll(`[role=radio]${which}`)].map((radio) => `${nameOf(group)}: ${nameOf(radio) || radio.textContent}`));
    await expect.poll(() => those('[tabindex="0"]')).toEqual(those("[aria-checked=true]"));
    expect(those('[tabindex="0"]')).toContainEqual(["Stil: Sera"]);
  });

  it.each<readonly [of: string, saved: Partial<AppearanceValues>, focused: Choice, other: Partial<AppearanceValues>, to: string]>([
    ["Hörn, which the style Lyra locks", { radius: "small" }, ["Hörn", "Små"], { style: "lyra" }, "Hörn"],
    ["Meny Accent, which a menu of glass locks", { menuAccent: "bold" }, ["Meny Accent", "Tydlig"], { menu: "default-translucent" }, "Meny Accent"],
    ["Temafärg, whose own grey goes with the base", {}, ["Temafärg", "Neutral"], { base: "olive", accent: "olive", chart: "olive" }, "Temafärg: Oliv"],
    ["Diagramfärger, whose own grey goes with the base", {}, ["Diagramfärger", "Neutral"], { base: "olive", accent: "olive", chart: "rose" }, "Diagramfärger: Ros"],
  ])("keeps focus in the setting when another tab's values take away the control that has it: %s", async (_of, saved, focused, other, to) => {
    const { updateMyAppearance } = await show(place, ownAppearance(saved));
    const radio = option(...focused).element() as HTMLElement;
    radio.focus();
    // Another tab has the window's focus: the window tells the control so, which stays the page's focused one.
    radio.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    await updateMyAppearance({ ...DEFAULT_APPEARANCE, ...saved, ...other }, { idempotencyKey: "made-up" });
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => radio.isConnected).toBe(false);
    /** What has focus: a setting, or a radio of one. */
    const at = () => {
      const now = document.activeElement;
      const group = now?.closest("[role=radiogroup]") ?? undefined;
      return now === null || now === document.body ? "the page" : group === undefined ? nameOf(now) : `${nameOf(group)}: ${nameOf(now)}`;
    };
    expect(at()).toBe(to);
  });

  it.each<readonly [of: string, saved: Partial<AppearanceValues>, focused: Choice, other: Partial<AppearanceValues>, to: Choice, next: string]>([
    ["Hörn, whose Stora the style Rhea bars", { radius: "large" }, ["Hörn", "Stora"], { style: "rhea" }, ["Hörn", "Stilens"], "Inga"],
    ["Meny Färg, whose inverted menus Mörkt bars", { menu: "inverted-translucent" }, ["Meny Färg", "Inverterat glas"], { mode: "dark" }, ["Meny Färg", "Glas"], "Standard"],
  ])("gives focus to the value in force, whose arrows move on, when another tab's values bar the option that has it: %s", async (_of, saved, focused, other, to, next) => {
    const { updateMyAppearance } = await show(place, ownAppearance(saved));
    const radio = option(...focused).element() as HTMLElement;
    radio.focus();
    radio.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    await updateMyAppearance({ ...DEFAULT_APPEARANCE, ...saved, ...other }, { idempotencyKey: "made-up" });
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => radio.getAttribute("aria-disabled")).toBe("true");
    await expect.element(option(...to)).toHaveFocus();
    await expect.element(option(...to)).toBeChecked();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(option(to[0], next)).toHaveFocus();
    await expect.element(option(to[0], next)).toBeChecked();
  });

  it("gives focus to the choices that come back when another tab's values take the lock away, and to nothing when focus had left the setting", async () => {
    const { updateMyAppearance } = await show(place, ownAppearance({ style: "lyra", radius: "small" }));
    /** Another tab saves the style, and this one reads the values when it gains focus. */
    const become = async (style: AppearanceValues["style"]) => {
      await updateMyAppearance({ ...DEFAULT_APPEARANCE, style, radius: "small" }, { idempotencyKey: "made-up" });
      window.dispatchEvent(new Event("focus"));
      await expect.element(style === "lyra" ? lockedSetting("Hörn") : setting("Hörn")).toBeVisible();
    };
    (lockedSetting("Hörn").element() as HTMLElement).focus();
    await expect.element(lockedSetting("Hörn")).toHaveFocus();
    await become("vega");
    await expect.element(option("Hörn", "Små")).toHaveFocus();
    (document.activeElement as HTMLElement).blur();
    await become("lyra");
    expect(document.activeElement).toBe(document.body);
  });

  it("names each swatch with its colour, and writes the chosen name beside the heading", async () => {
    await show(place, ownAppearance({ base: "stone", accent: "sky", chart: "rose" }));
    for (const [name, chosen, own] of [
      ["Basfärg", "Sten", undefined],
      ["Temafärg", "Himmelsblå", "Sten"],
      ["Diagramfärger", "Ros", "Sten"],
    ] as const) {
      const swatches = [...setting(name).element().querySelectorAll("[role=radio]")].map(nameOf);
      expect(swatches).toEqual(own === undefined ? BASE_COLOURS.map((colour) => word(`appearance.colour.${colour}`)) : [own, ...HUES.map((colour) => word(`appearance.colour.${colour}`))]);
      await expect.element(option(name, chosen)).toBeChecked();
      const heading = page.getByRole("heading", { name, exact: true }).element();
      expect(heading.parentElement?.textContent).toBe(`${name}${chosen}`);
    }
  });

  it("moves the theme colour and the charts to the new base's own grey when they have a grey, and keeps a hue", async () => {
    const { updateMyAppearance } = await show(place, ownAppearance({ accent: "neutral", chart: "green" }));
    await option("Basfärg", "Oliv").click();
    await expect.element(option("Temafärg", "Oliv")).toBeChecked();
    await expect.element(option("Diagramfärger", "Grön")).toBeChecked();
    expect(option("Temafärg", "Neutral").elements()).toEqual([]);
    await expect.poll(() => updateMyAppearance.mock.calls.length).toBe(1);
    // The choice is the base alone, and the saved grey shows as the base's own: so it takes no colour from another window (#253).
    expect(updateMyAppearance.mock.calls[0]?.[0]).toMatchObject({ base: "olive", accent: "neutral", chart: "green" });
  });

  it.each([
    ["Lyra", "Stilen Lyra har alltid raka hörn."],
    ["Sera", "Stilen Sera har alltid raka hörn."],
  ])("shows Raka hörn and its reason for Hörn in the style %s, and the saved value again when the lock goes", async (style, reason) => {
    const { updateMyAppearance } = await show(place, ownAppearance({ radius: "small" }));
    await expect.element(option("Hörn", "Små")).toBeChecked();
    await option("Stil", style).click();
    await expect.element(lockedSetting("Hörn")).toBeVisible();
    expect(setting("Hörn").elements()).toEqual([]);
    expect(lockedSetting("Hörn").getByText("Raka hörn").elements()).toHaveLength(1);
    expect(reasonOf(lockedSetting("Hörn").element())).toBe(reason);
    await option("Stil", "Vega").click();
    await expect.element(option("Hörn", "Små")).toBeChecked();
    await expect.poll(() => updateMyAppearance.mock.calls.at(-1)?.[0]).toMatchObject({ style: "vega", radius: "small" });
  });

  it("shows Stora in the style Rhea with its reason, but does not let it be picked, and shows the style's own in its place", async () => {
    await show(place, ownAppearance({ style: "rhea", radius: "large" }));
    await expect.element(option("Hörn", "Stilens")).toBeChecked();
    await expect.element(option("Hörn", "Stora")).toHaveAttribute("aria-disabled", "true");
    const reason = "Stilen Rhea tillåter inte stora radier.";
    expect(reasonOf(setting("Hörn").element())).toBe(reason);
    await expect.element(page.getByText(reason)).toBeVisible();
    await option("Hörn", "Stora").click({ force: true });
    await expect.element(option("Hörn", "Stilens")).toBeChecked();
    await option("Stil", "Nova").click();
    await expect.element(option("Hörn", "Stora")).toBeChecked();
    expect(reasonOf(setting("Hörn").element())).toBe("");
  });

  it.each([
    [16, 4, 4],
    [20, 3, 3],
    [24, 2, 2],
    [32, 2, 1],
  ])("shows each style's whole name and its shape inside its card with a default font of %i px in the browser, in fewer to a row as it grows", async (pixels, inPanel, onPage) => {
    await setDefaultFontSize(pixels);
    try {
      // The narrowest window beside the open menu: the page's column is at its least there.
      await page.viewport(place === "the panel" ? 1280 : 768, 800);
      await show(place);
      expect(getComputedStyle(document.documentElement).fontSize).toBe(`${String(pixels)}px`);
      const tiles = [...setting("Stil").element().querySelectorAll("[role=radio]")];
      const broken = tiles.flatMap((tile) => {
        const [card, line, , field, button] = tile.querySelectorAll("[aria-hidden] span");
        const name = tile.querySelector(":scope > .truncate");
        if (!card || !line || !field || !button || !name) {
          return ["the tile has other parts"];
        }
        const [box, drawn] = [card.getBoundingClientRect(), [line, field, button].map((part) => part.getBoundingClientRect())];
        const inside = drawn.every((part) => part.left >= box.left && part.right <= box.right && part.top >= box.top && part.bottom <= box.bottom);
        // The field is the drawing's widest part, as a form's is.
        const whole = field.getBoundingClientRect().width >= button.getBoundingClientRect().width;
        return [name.scrollWidth <= name.clientWidth ? [] : `${name.textContent} is cut`, inside && whole ? [] : `${name.textContent}'s drawing breaks`].flat();
      });
      expect(broken).toEqual([]);
      const lefts = new Set(tiles.map((tile) => Math.round(tile.getBoundingClientRect().left)));
      expect(lefts.size).toBe(place === "the panel" ? inPanel : onPage);
    } finally {
      await setDefaultFontSize(16);
    }
  });

  it.each([800, 360])("scrolls sideways nowhere in a window of %i px with a default font of 32 px in the browser", async (width) => {
    await setDefaultFontSize(32);
    try {
      await show(place);
      await page.viewport(width, 800);
      await expect.poll(() => document.documentElement.clientWidth).toBe(width);
      await motionEnded();
      const parts = place === "the panel" ? [panel().element(), ...panel().element().children] : [document.documentElement, ...document.querySelectorAll("#content")];
      expect(parts.length).toBeGreaterThan(1);
      const wide = () => parts.flatMap((part) => (part.scrollWidth > part.clientWidth ? [`${part.outerHTML.slice(0, 80)}: ${String(part.scrollWidth)} of ${String(part.clientWidth)}`] : []));
      await expect.poll(wide).toEqual([]);
    } finally {
      await setDefaultFontSize(16);
    }
  });

  it("bars Stora in the style Rhea, and says why, also when another value is saved", async () => {
    await show(place, ownAppearance({ style: "rhea" }));
    await expect.element(option("Hörn", "Stilens")).toBeChecked();
    await expect.element(option("Hörn", "Stora")).toHaveAttribute("aria-disabled", "true");
    expect(reasonOf(setting("Hörn").element())).toBe("Stilen Rhea tillåter inte stora radier.");
  });

  it("bars both inverted menus in Mörkt, and says why, also when another menu is saved", async () => {
    await show(place, ownAppearance({ mode: "dark" }));
    await expect.element(option("Meny Färg", "Standard")).toBeChecked();
    const barred = [...setting("Meny Färg").element().querySelectorAll("[role=radio][aria-disabled=true]")];
    expect(barred.map(nameOf)).toEqual(["Inverterad", "Inverterat glas"]);
    expect(reasonOf(setting("Meny Färg").element())).toBe("I mörkt läge visas menyn i standardfärg.");
  });

  it("shows the standard menu for an inverted one in Mörkt, whose two inverted choices cannot be picked, with the reason, and the saved one again in Ljust", async () => {
    await show(place, ownAppearance({ mode: "dark", menu: "inverted" }));
    const reason = "I mörkt läge visas menyn i standardfärg.";
    await expect.element(option("Meny Färg", "Standard")).toBeChecked();
    for (const [name, disabled] of [
      ["Standard", false],
      ["Inverterad", true],
      ["Glas", false],
      ["Inverterat glas", true],
    ] as const) {
      expect(option("Meny Färg", name).element().getAttribute("aria-disabled") === "true", name).toBe(disabled);
    }
    expect(reasonOf(setting("Meny Färg").element())).toBe(reason);
    await option("Läge", "Ljust").click();
    await expect.element(option("Meny Färg", "Inverterad")).toBeChecked();
    await expect.element(option("Meny Färg", "Inverterad")).not.toHaveAttribute("aria-disabled", "true");
    expect(page.getByText(reason).elements()).toEqual([]);
  });

  it("lets an inverted menu be picked in System, which may be light, with the reason under it while it is chosen", async () => {
    await show(place, ownAppearance({ mode: "system" }));
    const reason = "I mörkt läge visas menyn i standardfärg.";
    expect(reasonOf(setting("Meny Färg").element())).toBe("");
    await option("Meny Färg", "Inverterad").click();
    await expect.element(option("Meny Färg", "Inverterad")).toBeChecked();
    expect(reasonOf(setting("Meny Färg").element())).toBe(reason);
  });

  it.each(["Glas", "Inverterat glas"])("shows Diskret and its reason for Accent with the menu %s, and Tydlig again when the lock goes", async (glass) => {
    await show(place, ownAppearance({ menuAccent: "bold" }));
    await expect.element(option("Meny Accent", "Tydlig")).toBeChecked();
    await option("Meny Färg", glass).click();
    await expect.element(lockedSetting("Meny Accent")).toBeVisible();
    expect(setting("Meny Accent").elements()).toEqual([]);
    expect(lockedSetting("Meny Accent").getByText("Diskret", { exact: true }).elements()).toHaveLength(1);
    expect(reasonOf(lockedSetting("Meny Accent").element())).toBe("En meny av glas har alltid diskret markering.");
    await option("Meny Färg", "Standard").click();
    await expect.element(option("Meny Accent", "Tydlig")).toBeChecked();
  });

  it("says in the footer whose values they are, and gives the default back with Återställ", async () => {
    const { resetMyAppearance } = await show(place, ownAppearance({ style: "maia", accent: "blue" }));
    await expect.element(page.getByText("Egna inställningar")).toBeVisible();
    await page.getByRole("button", { name: "Återställ" }).click();
    await expect.element(option("Stil", "Nova")).toBeChecked();
    await expect.element(option("Temafärg", "Neutral")).toBeChecked();
    await expect.element(page.getByText("Följer företagets stil")).toBeVisible();
    expect(page.getByText("Egna inställningar").elements()).toEqual([]);
    expect(resetMyAppearance).toHaveBeenCalledTimes(1);
    await option("Temafärg", "Lila").click();
    await expect.element(page.getByText("Egna inställningar")).toBeVisible();
  });

  it("draws each choice of Diagramfärger in the shades that the look gives a chart, and not in others", async () => {
    // Gul's three lightest shades fail 3:1 on a card in light, so the look's differ from the theme data's.
    await show(place, ownAppearance({ chart: "yellow" }));
    const shades = () => [...option("Diagramfärger", "Gul").element().querySelectorAll("[data-slot=radio-swatch-fill] > span")].map((shade) => getComputedStyle(shade).backgroundColor);
    const charts = () => [1, 2, 3, 4, 5].map((at) => document.documentElement.style.getPropertyValue(`--chart-${String(at)}`));
    expect(shades()).toEqual(charts());
    expect(shades()).not.toContain(SHADCN_THEMES.yellow.light["chart-1"]);
    await option("Läge", "Mörkt").click();
    await expect.poll(shades).toEqual(charts());
  });

  it.each([
    ["Läge, whose place the button had", false],
    ["where the person moved it meanwhile", true],
  ])("shows the failure of a first read in place of the controls, and the controls once Försök igen has read the values, with focus on %s", async (_where, moves) => {
    let answer = deferred<MyAppearance>();
    const server = appearanceServer(undefined, { getMyAppearance: () => answer.promise });
    await renderApp(server.client, place === "the panel" ? "/" : PAGE);
    if (place === "the panel") {
      await chooseInUserMenu("Utseende");
      await expect.element(panel()).toBeVisible();
    }
    // Nothing is told before the values come: no control, and nobody's values in the footer.
    expect(groups()).toEqual([]);
    expect(page.getByRole("button", { name: "Återställ" }).elements()).toEqual([]);
    answer.reject(refusal(500, "internal-error", t("problem.internal-error")));
    const alert = page.getByRole("alert");
    await expect.element(alert.getByText(t("appearance.look-failed"))).toBeVisible();
    answer = deferred<MyAppearance>();
    const retry = alert.getByRole("button", { name: t("outside.retry") });
    await retry.click();
    await expect.element(retry).toHaveFocus();
    const start = page.getByRole("link", { name: t("start.title") });
    if (moves) {
      (start.element() as HTMLElement).focus();
    }
    answer.resolve(ownAppearance({ style: "mira", mode: "dark" }));
    await expect.element(option("Stil", "Mira")).toBeChecked();
    expect(page.getByRole("alert").elements()).toEqual([]);
    await expect.element(moves ? start : option("Läge", "Mörkt")).toHaveFocus();
  });
});

describe("the side panel", () => {
  it("opens at the right edge, 420 px wide, with focus on Stäng, and leaves the page beside it in use", async () => {
    await show("the panel");
    await motionEnded();
    const box = panel().element().getBoundingClientRect();
    expect([box.width, box.top, box.right, box.bottom]).toEqual([420, 0, 1280, 800]);
    await expect.element(closePanel()).toHaveFocus();
    expect(panel().element().getAttribute("aria-modal")).not.toBe("true");
    // Not modal: the page behind is neither dimmed, hidden nor out of reach.
    const start = page.getByRole("link", { name: t("start.title") });
    expect(coveredOrHidden(start.element())).toEqual([]);
    await page.getByRole("button", { name: t("frame.menu"), exact: true }).click();
    await expect.element(panel()).toBeVisible();
    expect(document.querySelector("[data-slot=sidebar]")?.getAttribute("data-state")).toBe("collapsed");
  });

  it.each([
    ["Swedish", texts],
    ["English", translator("en", en)],
  ] as const)("has its title and the button that closes it whole inside it in %s with a larger default font in the browser, also in the capitals of the style Sera", async (_language, words) => {
    const session: Session = { ...SESSION_IN_COMPANY, user: { ...SESSION_IN_COMPANY.user, language: words.language } };
    await renderApp(appearanceServer(ownAppearance({ style: "sera" }), { getSession: () => Promise.resolve(session), getMe: () => Promise.resolve(meIn(session, [])) }).client, "/");
    await expect.poll(() => document.documentElement.lang).toBe(words.language);
    await chooseInUserMenu(words.t("appearance.title"));
    const its = page.getByRole("dialog", { name: words.t("appearance.title"), exact: true });
    const close = its.getByRole("button", { name: words.t("dialog.close"), exact: true });
    await expect.element(close).toHaveFocus();
    await expect.poll(() => [...document.documentElement.classList]).toContain("style-sera");
    try {
      for (const [pixels, width] of [
        [24, 1280],
        [32, 1280],
        [32, 360],
        [24, 360],
      ] as const) {
        await setDefaultFontSize(pixels);
        await page.viewport(width, 900);
        await expect.poll(() => its.element().getBoundingClientRect().width).toBe(width === 360 ? 360 : 420);
        await expect.poll(() => getComputedStyle(document.documentElement).fontSize).toBe(`${String(pixels)}px`);
        await motionEnded();
        const box = its.element().getBoundingClientRect();
        for (const part of [its.getByRole("heading", { level: 2, name: words.t("appearance.title") }), close]) {
          const { left, right } = part.element().getBoundingClientRect();
          expect([left >= box.left, right <= box.right], `${part.element().textContent} at ${String(pixels)} px in ${String(width)} px: ${String(left)} to ${String(right)}`).toEqual([true, true]);
        }
      }
    } finally {
      await setDefaultFontSize(16);
    }
  });

  it.each(["Stäng", "Esc"])("closes with %s, and focus goes back to the user menu's button", async (how) => {
    await show("the panel");
    if (how === "Esc") {
      await userEvent.keyboard("{Escape}");
    } else {
      await closePanel().click();
    }
    await expect.element(panel()).not.toBeInTheDocument();
    await expect.element(userMenuButton()).toHaveFocus();
  });

  it("leaves focus where it is on the page when Esc closes it from there", async () => {
    await show("the panel");
    const start = page.getByRole("link", { name: t("start.title") });
    (start.element() as HTMLElement).focus();
    await userEvent.keyboard("{Escape}");
    await expect.element(panel()).not.toBeInTheDocument();
    await expect.element(start).toHaveFocus();
  });

  it("takes focus to Stäng when Utseende is chosen in the user menu while it is open already, also after a switch of company", async () => {
    const { client } = movingServer();
    await renderApp(client, "/");
    await openPanel();
    await chooseInUserMenu("Utseende");
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
    await expect.element(closePanel()).toHaveFocus();
    await switcher().click();
    await page.getByRole("option", { name: startOfName(COMPANY_B.name) }).click();
    await expect.element(switcher(COMPANY_B.name)).toHaveFocus();
    await chooseInUserMenu("Utseende");
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
    await expect.element(closePanel()).toHaveFocus();
    await expect.element(panel()).toBeVisible();
  });

  it("has a link that holds 4.5:1 on it in every mode, also in a theme colour whose link is lighter there than on the page (WCAG 2.2, 1.4.3)", async () => {
    await show("the panel", ownAppearance({ accent: "red", base: "olive" }));
    await motionEnded();
    const link = panel().getByRole("link", { name: "Öppna som sida" });
    expect(textContrast(link.element())).toBeGreaterThanOrEqual(4.5);
    await option("Läge", "Mörkt").click();
    await expect.poll(() => document.documentElement.classList.contains("dark")).toBe(true);
    await motionEnded();
    expect(textContrast(link.element())).toBeGreaterThanOrEqual(4.5);
  });

  it("lets Tab leave it at both ends, with no stop where no focus shows, and come back, and stays open", async () => {
    await show("the panel");
    await expect.element(closePanel()).toHaveFocus();
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    // The page's last control: Startsida has none in its content, so the top bar's toggle.
    await expect.element(page.getByRole("button", { name: t("frame.menu"), exact: true })).toHaveFocus();
    await userEvent.keyboard("{Tab}");
    await expect.element(closePanel()).toHaveFocus();
    // The panel is the last of the page: past "Återställ" Tab leaves the page for the browser's own controls, and comes
    // round to the page's first stop. Here the page is a frame of the test's own page, whose controls stand between.
    const reset = page.getByRole("button", { name: "Återställ" });
    const skip = page.getByRole("link", { name: t("outside.skip") });
    (reset.element() as HTMLElement).focus();
    /** Presses `keys` until a control of the page has focus again, and gives what had it after each press. */
    const round = async (keys: string) => {
      const stops: string[] = [];
      while (stops.length < 30 && (stops.length === 0 || stops.at(-1) === "no control")) {
        await userEvent.keyboard(keys);
        const now = document.activeElement;
        stops.push(now === null || now === document.body ? "no control" : `${now.tagName} ${now.textContent.slice(0, 40)}`);
      }
      return stops.at(-1);
    };
    expect(await round("{Tab}")).toBe(`A ${t("outside.skip")}`);
    await expect.element(skip).toHaveFocus();
    await expect.element(panel()).toBeVisible();
    // And the other way: from the page's first stop, past the browser's controls, to the panel's last one.
    expect(await round("{Shift>}{Tab}{/Shift}")).toBe("BUTTON Återställ");
    await expect.element(reset).toHaveFocus();
    await expect.element(panel()).toBeVisible();
    // So too when focus went straight from the panel to the page. Base UI then takes the panel's controls out of the Tab
    // order until it comes back, and what scrolls holds no control that Tab can reach.
    (skip.element() as HTMLElement).focus();
    expect(await round("{Shift>}{Tab}{/Shift}")).toBe("BUTTON Återställ");
    await expect.element(reset).toHaveFocus();
  });

  it("closes the menu that is open over the page with Esc before the panel", async () => {
    await show("the panel");
    await openUserMenu();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
    await expect.element(panel()).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(panel()).not.toBeInTheDocument();
  });

  it("closes Kortkommandon, which ? opens over it, with Esc before the panel, and gives focus back to it", async () => {
    await show("the panel");
    await userEvent.keyboard("?");
    const shortcuts = page.getByRole("dialog", { name: t("shortcuts.title") });
    await expect.element(shortcuts.getByRole("button", { name: t("dialog.close") })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(shortcuts).not.toBeInTheDocument();
    await expect.element(panel()).toBeVisible();
    await expect.element(closePanel()).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(panel()).not.toBeInTheDocument();
  });

  it("opens the page Mitt utseende with Öppna som sida: the panel closes, and focus goes to the page's content, with no page load", async () => {
    const { location } = await show("the panel");
    const loads = performance.getEntriesByType("navigation").length;
    await panel().getByRole("link", { name: "Öppna som sida" }).click();
    // The address counts once the page shows, and its settings take a busy machine a few seconds.
    await expect.poll(location, { timeout: 10_000 }).toBe(PAGE);
    await expect.element(panel()).not.toBeInTheDocument();
    await expect.element(page.getByRole("heading", { level: 1, name: "Mitt utseende" })).toBeVisible();
    await expect.element(setting("Läge")).toBeVisible();
    expect(document.activeElement?.id).toBe("content");
    expect(performance.getEntriesByType("navigation")).toHaveLength(loads);
    // Another page leaves the panel closed: it does not come back by itself.
    await page.getByRole("link", { name: t("start.title") }).click();
    await expect.poll(location).toBe("/");
    expect(panel().elements()).toEqual([]);
  });

  it("goes to the page's content in place of a second switcher when Utseende is chosen on Mitt utseende", async () => {
    await show("Mitt utseende");
    await chooseInUserMenu("Utseende");
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
    await expect.poll(() => document.activeElement?.id).toBe("content");
    expect(panel().elements()).toEqual([]);
  });

  it("covers the screen under 768 px as a modal sheet, whose header and footer stay in view while the settings scroll, with two tiles across", async () => {
    await page.viewport(360, 740);
    await show("the panel");
    await motionEnded();
    const box = panel().element().getBoundingClientRect();
    expect([box.left, box.top, box.width, box.height]).toEqual([0, 0, 360, 740]);
    // The sheet of the menu has closed: two modal dialogs never stack.
    expect(page.getByRole("navigation", { name: t("frame.menu") }).elements()).toEqual([]);
    await option("Typsnitt Rubriker", "Instrument Serif").click();
    expect(coveredOrHidden(closePanel().element())).toEqual([]);
    expect(coveredOrHidden(page.getByRole("button", { name: "Återställ" }).element())).toEqual([]);
    const lefts = new Set([...setting("Stil").element().querySelectorAll("[role=radio]")].map((tile) => Math.round(tile.getBoundingClientRect().left)));
    expect(lefts.size).toBe(2);
    expect(document.documentElement.scrollWidth).toBe(360);
    for (const part of [panel().element(), ...panel().element().children]) {
      expect(part.scrollWidth, part.outerHTML.slice(0, 80)).toBeLessThanOrEqual(part.clientWidth);
    }
    await closePanel().click();
    await expect.element(panel()).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: t("frame.open-menu") })).toHaveFocus();
  });

  it("becomes the sheet when the window goes under 768 px with focus in it, whose settings Tab still reaches, and the panel again", async () => {
    await show("the panel");
    (option("Läge", "Ljust").element() as HTMLElement).focus();
    await page.viewport(683, 768);
    await expect.poll(() => panel().element().getBoundingClientRect().width).toBe(683);
    await expect.element(option("Läge", "Ljust")).toHaveFocus();
    await userEvent.keyboard("{Tab}");
    await expect.element(option("Stil", "Nova")).toHaveFocus();
    await page.viewport(1280, 800);
    await expect.poll(() => panel().element().getBoundingClientRect().width).toBe(420);
    await userEvent.keyboard("{Tab}");
    await expect.element(option("Basfärg", "Neutral")).toHaveFocus();
  });

  it.each(["the page's content", "the menu's toggle"])("closes when the window goes under 768 px with focus on %s, which keeps it, so no sheet covers what the person uses", async (where) => {
    await show("the panel");
    const toggle = page.getByRole("button", { name: t("frame.menu"), exact: true });
    const used = where === "the menu's toggle" ? toggle.element() : document.getElementById("content");
    (used as HTMLElement).focus();
    await page.viewport(683, 768);
    await expect.element(panel()).not.toBeInTheDocument();
    expect(document.activeElement).toBe(used);
    expect(used?.closest("[aria-hidden=true], [inert]")).toBeNull();
    // It does not come back by itself, and opens as the sheet, whose settings Tab reaches.
    await page.viewport(1280, 800);
    await expect.element(userMenuButton()).toBeVisible();
    expect(panel().elements()).toEqual([]);
    await page.viewport(683, 768);
    // The frame hears of the width after the window has it: until then the user menu's button still stands in the sidebar.
    await expect.element(page.getByRole("button", { name: t("frame.open-menu"), exact: true })).toBeVisible();
    await openPanel();
    await expect.element(closePanel()).toHaveFocus();
    await userEvent.keyboard("{Tab}");
    await expect.element(option("Läge", "Ljust")).toHaveFocus();
  });

  /** Has the user menu end its closing `after` ms after a choice. */
  function slowMenu(after: number): void {
    const slow = new CSSStyleSheet();
    slow.replaceSync(`[data-slot=dropdown-menu-content][data-closed] { transition: opacity ${String(after)}ms !important; opacity: 0.5 !important; }`);
    document.adoptedStyleSheets.push(slow);
    onTestFinished(() => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== slow);
    });
  }

  it.each(
    ([320, 683] as const).flatMap((width) => ([120, 160, 200, 220, 240, 300] as const).flatMap((after) => (["the mouse", "the keyboard"] as const).map((by) => ({ width, after, by })))),
  )("goes to the page's content when Utseende is chosen on Mitt utseende with $by, also when the user menu goes $after ms later, before the menu's sheet or after it, at $width px (#264)", async ({ width, after, by }) => {
    await page.viewport(width, 768);
    slowMenu(after);
    await show("Mitt utseende");
    await openUserMenu();
    const menu = page.getByRole("menu").element();
    const sheet = document.querySelector("[data-slot=sidebar][data-mobile]");
    const entry = page.getByRole("menuitem", { name: startOfName("Utseende") });
    if (by === "the mouse") {
      await entry.click();
    } else {
      await expect.element(page.getByRole("menuitem", { name: startOfName(t("user-menu.nortfox-id")) })).toHaveFocus();
      await userEvent.keyboard("{ArrowDown}");
      await expect.element(entry).toHaveFocus();
      await userEvent.keyboard("{Enter}");
    }
    expect(sheet).not.toBeNull();
    // The end of each moves focus, if at all, right after it has gone.
    await expect.poll(() => [menu.isConnected, sheet?.isConnected]).toEqual([false, false]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(document.activeElement?.id).toBe("content");
  });

  it.each(
    ([[683, 50], [683, 300], [1280, 300]] as const).flatMap(([width, after]) => [t("appearance.title"), t("user-menu.shortcuts")].map((opens) => ({ opens, width, after }))),
  )("has focus on its Stäng, as Kortkommandon has, also when the user menu goes $after ms after the choice of $opens, once that has taken focus, at $width px (#264)", async ({ opens, width, after }) => {
    await page.viewport(width, 768);
    slowMenu(after);
    const focused: (string | null | undefined)[] = [];
    const listen = ({ target }: FocusEvent) => {
      focused.push(target instanceof Element ? (target.getAttribute("aria-label") ?? target.textContent) : undefined);
    };
    await renderApp(appearanceServer().client, "/");
    await openUserMenu();
    const menu = page.getByRole("menu").element();
    document.addEventListener("focusin", listen);
    onTestFinished(() => {
      document.removeEventListener("focusin", listen);
    });
    await page.getByRole("menuitem", { name: startOfName(opens) }).click();
    const close = page.getByRole("dialog", { name: opens, exact: true }).getByRole("button", { name: t("dialog.close"), exact: true });
    await expect.element(close).toHaveFocus();
    // The menu's end moves focus, if at all, right after the menu has gone.
    await expect.poll(() => menu.isConnected).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect.element(close).toHaveFocus();
    // Nor did it go to what opened the menus and back.
    const reached = focused.indexOf(t("dialog.close"));
    expect(focused.slice(reached).filter((name) => name !== t("dialog.close"))).toEqual([]);
  });

  it("closes when the window goes under 768 px while Kortkommandon is open over it, so no dialog stands under another", async () => {
    await show("the panel");
    await userEvent.keyboard("?");
    const shortcuts = page.getByRole("dialog", { name: t("shortcuts.title") });
    await expect.element(shortcuts.getByRole("button", { name: t("dialog.close") })).toHaveFocus();
    await page.viewport(683, 768);
    await expect.element(panel()).not.toBeInTheDocument();
    await expect.element(shortcuts.getByRole("button", { name: t("dialog.close") })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(shortcuts).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: t("frame.open-menu") })).toHaveFocus();
  });

  it("closes before Kortkommandon opens with ? under 768 px, where both are modal", async () => {
    await page.viewport(360, 740);
    await show("the panel");
    await userEvent.keyboard("?");
    const shortcuts = page.getByRole("dialog", { name: t("shortcuts.title") });
    await expect.element(shortcuts).toBeVisible();
    await expect.element(panel()).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await expect.element(shortcuts).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: t("frame.open-menu") })).toHaveFocus();
  });

  it("says Kräver anslutning while its first read waits for the connection, and shows the settings once it has come", async () => {
    let first = true;
    const read = deferred<MyAppearance>();
    const getMyAppearance = () => {
      const answer = first ? read.promise : Promise.resolve(ownAppearance({}));
      first = false;
      return answer;
    };
    await renderApp(appearanceServer(undefined, { getMyAppearance }).client, "/");
    await chooseInUserMenu("Utseende");
    await expect.element(panel()).toBeVisible();
    goOffline();
    read.reject(dropped());
    await expect.element(panel().getByText(t("outside.needs-connection"))).toBeVisible();
    expect(page.getByRole("alert").elements()).toEqual([]);
    goOnline();
    await expect.element(setting("Läge")).toBeVisible();
    expect(panel().getByText(t("outside.needs-connection")).elements()).toEqual([]);
  });

  /** A client whose session moves to COMPANY_B by the switcher, and to any session by another tab's news, and what the test gives beside. */
  function movingServer(more: Parameters<typeof appearanceServer>[1] = {}) {
    let session: Session = SESSION_IN_COMPANY;
    const server = appearanceServer(ownAppearance({ style: "vega" }), {
      getSession: () => Promise.resolve(session),
      getMe: () => Promise.resolve(meIn(session, [])),
      listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
      selectCompany: () => {
        session = SESSION_IN_B;
        return Promise.resolve(session);
      },
      ...more,
    });
    return {
      ...server,
      become: (next: Session) => {
        session = next;
        const other = new BroadcastChannel(TAB_CHANNEL);
        other.postMessage({ news: "company" });
        other.close();
      },
    };
  }

  it("stays open when the person switches company, and focus goes to the switcher", async () => {
    const { client } = movingServer();
    await renderApp(client, "/");
    await openPanel();
    await switcher().click();
    await page.getByRole("option", { name: startOfName(COMPANY_B.name) }).click();
    await expect.element(switcher(COMPANY_B.name)).toBeVisible();
    await expect.element(panel()).toBeVisible();
    await expect.element(option("Stil", "Vega")).toBeChecked();
    await expect.element(switcher(COMPANY_B.name)).toHaveFocus();
    // Closed and opened again in the new company, it works as before.
    await closePanel().click();
    await expect.element(panel()).not.toBeInTheDocument();
    await expect.element(userMenuButton()).toHaveFocus();
    await openPanel();
    await expect.element(closePanel()).toHaveFocus();
  });

  it("keeps focus inside under 768 px, where it is modal, when another tab switches company", async () => {
    await page.viewport(360, 740);
    const { client, become } = movingServer();
    await renderApp(client, "/");
    await openPanel();
    (option("Läge", "Ljust").element() as HTMLElement).focus();
    become(SESSION_IN_B);
    await expect.element(closePanel()).toHaveFocus();
    await closePanel().click();
    await expect.element(panel()).not.toBeInTheDocument();
    await page.getByRole("button", { name: t("frame.open-menu") }).click();
    await expect.element(switcher(COMPANY_B.name)).toBeVisible();
  });

  it("closes when another person signs in, and when the person leaves the frame for the company picker", async () => {
    const { client, become } = movingServer();
    await renderApp(client, "/");
    await openPanel();
    become(ANOTHER_IN_COMPANY);
    await expect.element(userMenuButton(ANOTHER_IN_COMPANY.user.name)).toBeVisible();
    await expect.element(panel()).not.toBeInTheDocument();
    // Nor does it come back with the first person.
    become(SESSION_IN_COMPANY);
    await expect.element(userMenuButton()).toBeVisible();
    expect(panel().elements()).toEqual([]);
    become(ANOTHER_IN_COMPANY);
    await expect.element(userMenuButton(ANOTHER_IN_COMPANY.user.name)).toBeVisible();
    await chooseInUserMenu("Utseende", ANOTHER_IN_COMPANY.user.name);
    await expect.element(panel()).toBeVisible();
    await switcher().click();
    await page.getByRole("link", { name: t("companies.all"), exact: true }).click();
    await expect.element(page.getByRole("heading", { level: 1, name: t("companies.title") })).toBeVisible();
    await expect.element(panel()).not.toBeInTheDocument();
    await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOfName(COMPANY_B.name) }).click();
    await expect.element(switcher(COMPANY_B.name)).toBeVisible();
    expect(panel().elements()).toEqual([]);
  });

  it("closes when the person leaves the frame for Hantera NortFox ID, and does not come back with the frame", async () => {
    await renderApp(movingServer({ getOperatorLinks: () => Promise.resolve(NO_LINKS), getLoginMethods: () => Promise.resolve(NO_METHODS) }).client, "/");
    await openPanel();
    await chooseInUserMenu(t("user-menu.nortfox-id"));
    await expect.element(page.getByRole("heading", { level: 1, name: "Hantera ditt NortFox ID" })).toBeVisible();
    await expect.element(panel()).not.toBeInTheDocument();
    await page.getByRole("link", { name: `Tillbaka till ${COMPANY.name}` }).click();
    await expect.element(userMenuButton()).toBeVisible();
    expect(panel().elements()).toEqual([]);
  });
});

describe("the page Mitt utseende", () => {
  it("shows the style tiles four across from 768 px, and two across under it, at the browser's normal font size", async () => {
    await show("Mitt utseende");
    const lefts = () => new Set([...setting("Stil").element().querySelectorAll("[role=radio]")].map((tile) => Math.round(tile.getBoundingClientRect().left))).size;
    expect(lefts()).toBe(4);
    await page.viewport(768, 800);
    await expect.poll(lefts).toBe(4);
    await page.viewport(360, 740);
    await expect.poll(lefts).toBe(2);
    expect(document.documentElement.scrollWidth).toBe(360);
  });

  it.each(
    ([
      ["the default look", "sv", {}, "style-nova"],
      ["Sera with JetBrains Mono", "sv", { style: "sera", body: "jetbrains-mono" }, "style-sera"],
      ["Sera with JetBrains Mono, in English", "en", { style: "sera", body: "jetbrains-mono" }, "style-sera"],
    ] as const).flatMap(([look, language, saved, className]) =>
      ([768, 780, 800] as const).flatMap((width) => (["in light mode", "in dark mode, after a save that failed"] as const).map((when) => ({ look, language, saved, className, width, when }))),
    ),
  )("scrolls sideways nowhere, and ends every word and control inside its column, beside the open menu at $width px with a default font of 32 px, in $look, $when (#252)", async ({ language, saved, className, width, when }) => {
    await setDefaultFontSize(32);
    try {
      const words = { sv, en }[language];
      const failed = when !== "in light mode";
      const server = appearanceServer(ownAppearance({ ...saved, mode: failed ? "dark" : "light" }), {
        getSession: () => Promise.resolve({ ...SESSION_IN_COMPANY, user: { ...SESSION_IN_COMPANY.user, language } }),
        ...(failed && { updateMyAppearance: () => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))) }),
      });
      await renderApp(server.client, PAGE);
      await expect.element(page.getByRole("radiogroup", { name: words["appearance.setting.mode"], exact: true })).toBeVisible();
      if (failed) {
        // The longest that the page says: why an inverted menu cannot be picked, and that the choice is not saved.
        await option(`${words["appearance.setting.tables"]} ${words["appearance.setting.density"]}`, words["appearance.density.standard"]).click();
        await expect.element(page.getByRole("status").getByText(words["appearance.save-failed"])).toBeVisible();
        await expect.element(page.getByText(words["appearance.lock.dark-inverted-menu"])).toBeVisible();
      }
      await page.viewport(width, 800);
      await expect.poll(() => document.documentElement.clientWidth).toBe(width);
      await expect.poll(() => document.documentElement.classList.contains(className), { timeout: 10_000 }).toBe(true);
      // The page's layout asks for its fonts, and then they load.
      document.body.getBoundingClientRect();
      await document.fonts.ready;
      await motionEnded();
      const content = document.querySelector<HTMLElement>("#content");
      expect([document.documentElement.scrollWidth, content?.scrollWidth]).toEqual([width, content?.clientWidth]);
      const edge = (content?.getBoundingClientRect().left ?? 0) + (content?.clientWidth ?? 0);
      const margin = Number.parseFloat(getComputedStyle(content ?? document.body).paddingRight);
      const outside = [...(content?.querySelectorAll("h2, h3, p, label, button, [role=radio]") ?? [])].flatMap((part) => {
        const words = document.createRange();
        words.selectNodeContents(part);
        const right = Math.max(part.getBoundingClientRect().right, words.getBoundingClientRect().right);
        // An amount never breaks, so Talformat's examples may go on into the page's margin.
        const end = part.querySelector("[data-slot=amount]") === null ? edge - margin : edge;
        return right > end + 0.5 ? [`${part.textContent || nameOf(part)}: ${String(Math.round(right - end))} px`] : [];
      });
      expect(outside).toEqual([]);
    } finally {
      await setDefaultFontSize(16);
    }
  });

  it.each<Pick<AppearanceValues, "style" | "body">>([
    { style: "nova", body: "jetbrains-mono" },
    { style: "luma", body: "jetbrains-mono" },
    { style: "maia", body: "geist-mono" },
    { style: "sera", body: "inter" },
    { style: "sera", body: "jetbrains-mono" },
  ])("scrolls sideways nowhere, and keeps each button's words inside it, where the browser's scrollbar takes 15 px of the content, from 768 to 780 px with a default font of 32 px, in $style with $body (#252)", async (look) => {
    onTestFinished(() => setDefaultFontSize(16));
    await setDefaultFontSize(32);
    await page.viewport(768, 800);
    await renderApp(appearanceServer(ownAppearance(look)).client, PAGE);
    await expect.element(setting("Läge")).toBeVisible();
    await expect.poll(() => document.documentElement.classList.contains(`style-${look.style}`), { timeout: 10_000 }).toBe(true);
    // The page's layout asks for its fonts, and then they load.
    document.body.getBoundingClientRect();
    await document.fonts.ready;
    const content = document.querySelector<HTMLElement>("#content") ?? document.body;
    // The test's browser hides its scrollbars, and a border takes the same room.
    content.style.borderRight = "15px solid";
    for (const width of [768, 770, 773, 780]) {
      await page.viewport(width, 800);
      await expect.poll(() => document.documentElement.clientWidth).toBe(width);
      await motionEnded();
      expect({ width, room: content.offsetWidth - content.clientWidth, sideways: content.scrollWidth - content.clientWidth, wordsPast: wordsPast(content) }).toEqual({ width, room: 15, sideways: 0, wordsPast: [] });
    }
  });

  it.each(["light", "dark"] as const)("keeps the swatches' own colours in a %s contrast theme, and rings the chosen one, whose tile has its check", async (scheme) => {
    await setColourScheme(scheme);
    await setForcedColours("active");
    try {
      await show("Mitt utseende", ownAppearance({ mode: "system", accent: "red" }));
      const swatch = (name: string) => option("Temafärg", name).element();
      const fill = (name: string) => getComputedStyle(swatch(name).querySelector("[data-slot=radio-swatch-fill] > span") ?? document.body).backgroundColor;
      expect([fill("Röd"), fill("Blå")]).toEqual([SHADCN_THEMES.red[scheme].primary, SHADCN_THEMES.blue[scheme].primary]);
      const ring = (name: string) => getComputedStyle(swatch(name)).borderTopColor;
      expect(ring("Grön")).toBe(ring("Blå"));
      expect(ring("Röd")).not.toBe(ring("Blå"));
      const check = getComputedStyle(option("Stil", "Nova").element().querySelector("[data-slot=radio-tile-check]") ?? document.body);
      expect(check.color).not.toBe(check.backgroundColor);
    } finally {
      await setForcedColours("none");
    }
  });

  it("has the settings as headings of the second level, and the panel as headings under its own title", async () => {
    await show("Mitt utseende");
    await expect.element(page.getByRole("heading", { level: 2, name: "Tabeller" })).toBeVisible();
    await expect.element(page.getByRole("heading", { level: 3, name: "Täthet" })).toBeVisible();
    await page.getByRole("link", { name: t("start.title") }).click();
    await openPanel();
    await expect.element(page.getByRole("heading", { level: 2, name: "Utseende" })).toBeVisible();
    await expect.element(page.getByRole("heading", { level: 3, name: "Tabeller" })).toBeVisible();
    await expect.element(page.getByRole("heading", { level: 4, name: "Täthet" })).toBeVisible();
  });

  it("paints its swatches in the colours of the mode that the page shows, the browser's in System", async () => {
    const values: Partial<AppearanceValues> = { mode: "system" };
    await setColourScheme("light");
    await show("Mitt utseende", ownAppearance(values));
    const fill = () => getComputedStyle(option("Temafärg", "Blå").element().querySelector("[data-slot=radio-swatch-fill] > span") ?? document.body).backgroundColor;
    const light = fill();
    await setColourScheme("dark");
    await expect.poll(fill).not.toBe(light);
    const dark = fill();
    await option("Läge", "Ljust").click();
    await expect.poll(fill).toBe(light);
    await option("Läge", "Mörkt").click();
    await expect.poll(fill).toBe(dark);
  });
});
