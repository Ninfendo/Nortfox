// SPDX-License-Identifier: AGPL-3.0-only

// The theme switcher through Caddy (issue #13: I4, I5, and the halves of I9,
// I35 and I38 that are the switcher's; F1; plan 2.10 and 2.18; docs/design/
// theming.md). A change in the side panel "Utseende" applies at once, with
// no navigation, and is back after a new sign-in, a fixed Talformat too. A
// choice made right before a reload is saved as well: the browser sends it
// on after the page has gone. "Återställ" brings the default look back. On
// "Mitt utseende" each of the 26 fonts and each of the 8 styles loads from
// the install, one after another: the fixture fails the test on a request
// to another origin and on a violation of the CSP (G1). axe finds nothing
// on the panel and on the page, in light and in dark, also in a hue on a
// tinted base and with the reasons on them of square corners, the glass
// menu's accent, the number font and, in dark, the inverted menu. With no
// saved Talformat, amounts have the form of the browser's language, which
// comes from Playwright's locale here. The stylist is a person of its own
// (support/global-setup.ts), so no other spec sees what these save.

import AxeBuilder from "@axe-core/playwright";
import { sv, translator } from "@nortfox/i18n";
import type { Page } from "@playwright/test";
import { resetAppearance, saveAppearance, savedAppearance } from "./support/appearance.ts";
import { expect, test } from "./support/fixture.ts";
import { chooseInUserMenu } from "./support/frame.ts";
import { motionEnded } from "./support/motion.ts";
import { signIn, world } from "./support/people.ts";
import { examples, gotoAppearance, intoAlfa, openPanel, panel, setting, shownAs, signInStylist } from "./support/switcher.ts";

const { t } = translator("sv", sv);
const STYLE = t("appearance.setting.style");
const MODE = t("appearance.setting.mode");
const FORMAT = t("appearance.setting.number-format");
const BODY = `${t("appearance.setting.fonts")} ${t("appearance.setting.body")}`;

/** The look on the page: the classes of its style and its mode, and the font of its text. */
async function look(page: Page) {
  return page.evaluate(() => {
    const root = document.documentElement;
    return {
      style: [...root.classList].filter((name) => name.startsWith("style-")).join(" "),
      dark: root.classList.contains("dark"),
      font: (getComputedStyle(document.body).fontFamily.split(",")[0] ?? "").replaceAll('"', "").replace(/ Variable$/u, ""),
    };
  });
}

const DEFAULT_LOOK = { style: "style-nova", dark: false, font: "Inter" };

/** What axe finds, by the tags of WCAG 2.2 AA, each as its rule and its nodes, once the page's motion has ended. */
async function violations(page: Page): Promise<string[]> {
  await page.waitForLoadState("networkidle");
  await motionEnded(page);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  return results.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`);
}

test("a change applies without a navigation and is back after a new sign-in (I4, F1)", async ({ page }) => {
  await signInStylist(page);
  await expect.poll(() => look(page)).toEqual(DEFAULT_LOOK);
  await openPanel(page);
  let loads = 0;
  const moves: string[] = [];
  page.on("load", () => {
    loads += 1;
  });
  page.on("framenavigated", (frame) => moves.push(frame.url()));
  // The browser's language is English here (playwright.config.ts): the fixed Swedish form is the person's own.
  expect(await shownAs(examples(page).first())).toEqual(["-1,234.50"]);
  await setting(page, MODE).getByRole("radio", { name: t("appearance.mode.dark") }).click();
  await setting(page, STYLE).getByRole("radio", { name: t("appearance.style.vega") }).click();
  await setting(page, BODY).getByRole("radio", { name: t("appearance.font.lora"), exact: true }).click();
  await setting(page, FORMAT).getByRole("radio").nth(1).click();
  const chosen = { style: "style-vega", dark: true, font: "Lora" };
  await expect.poll(() => look(page)).toEqual(chosen);
  await expect(panel(page).getByRole("status").filter({ hasText: t("appearance.saved") })).toBeVisible();
  await expect.poll(async () => savedAppearance(page)).toMatchObject({ source: "own", values: { mode: "dark", style: "vega", body: "lora", numberFormat: "space-comma" } });
  expect(loads).toBe(0);
  expect(moves).toEqual([]);
  await panel(page).getByRole("button", { name: t("dialog.close") }).click();
  await chooseInUserMenu(page, world().stylist.name, t("session.logout"));
  // The login page has the default look, and nothing of the person's.
  await expect(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
  await expect.poll(() => look(page)).toEqual(DEFAULT_LOOK);
  await signIn(page, "stylist");
  await intoAlfa(page);
  await expect.poll(() => look(page)).toEqual(chosen);
  await openPanel(page);
  await expect(setting(page, FORMAT).getByRole("radio").nth(1)).toBeChecked();
  await expect(panel(page).getByText(t("appearance.source.own"))).toBeVisible();
  await resetAppearance(page);
});

test("a choice made right before a reload is saved (D33)", async ({ page }) => {
  await signInStylist(page);
  await gotoAppearance(page);
  expect((await savedAppearance(page)).source).toBe("company");
  await setting(page, MODE).getByRole("radio", { name: t("appearance.mode.dark") }).click();
  // The page goes before the 400 ms of the save have passed.
  await page.reload();
  await expect.poll(async () => savedAppearance(page)).toMatchObject({ source: "own", values: { mode: "dark" } });
  await resetAppearance(page);
});

test("Återställ brings the default back (I5)", async ({ page }) => {
  await signInStylist(page);
  // No saved values: the default look.
  await expect.poll(() => look(page)).toEqual(DEFAULT_LOOK);
  expect((await savedAppearance(page)).source).toBe("company");
  await saveAppearance(page, { mode: "dark", style: "lyra", body: "geist", numberFormat: "space-comma" });
  await gotoAppearance(page);
  await expect.poll(() => look(page)).toEqual({ style: "style-lyra", dark: true, font: "Geist" });
  await expect(page.locator("#content").getByText(t("appearance.source.own"))).toBeVisible();
  await page.getByRole("button", { name: t("appearance.reset") }).click();
  await expect.poll(() => look(page)).toEqual(DEFAULT_LOOK);
  await expect(page.locator("#content").getByText(t("appearance.source.company"))).toBeVisible();
  await expect(setting(page, STYLE).getByRole("radio", { name: t("appearance.style.nova") })).toBeChecked();
  await expect(setting(page, FORMAT).getByRole("radio").first()).toBeChecked();
  await expect.poll(async () => (await savedAppearance(page)).source).toBe("company");
  await page.reload();
  await expect(setting(page, MODE).getByRole("radio", { name: t("appearance.mode.light") })).toBeChecked();
  await expect.poll(() => look(page)).toEqual(DEFAULT_LOOK);
});

test("each font loads, and each style, from the install's own origin (I9, I38)", async ({ page }) => {
  test.setTimeout(180_000);
  await signInStylist(page);
  await gotoAppearance(page);
  const failed: string[] = [];
  page.on("response", (answer) => {
    if (["font", "stylesheet"].includes(answer.request().resourceType()) && !answer.ok()) {
      failed.push(`${String(answer.status())} ${answer.url()}`);
    }
  });
  const fonts = setting(page, BODY).getByRole("radio");
  await expect(fonts).toHaveCount(26);
  const families: string[] = [];
  for (const font of (await fonts.all()).toReversed()) {
    await font.click();
    await expect(font).toBeChecked();
    const name = await font.evaluate((radio) => (radio.closest("label")?.textContent ?? "").trim());
    // The text has the font, and the file of its face has loaded: a face that did not would leave the text in the next font of the list.
    await expect.poll(async () => (await look(page)).font, { message: name }).toBe(name);
    await expect
      .poll(() => page.evaluate((family) => [...document.fonts].some((face) => face.family.replaceAll('"', "").replace(/ Variable$/u, "") === family && face.status === "loaded"), name), { message: `the face of ${name}` })
      .toBe(true);
    families.push(name);
  }
  expect(new Set(families).size).toBe(26);
  const styles = setting(page, STYLE).getByRole("radio");
  await expect(styles).toHaveCount(8);
  const corners = new Set<string>();
  for (const style of (await styles.all()).toReversed()) {
    await style.click();
    await expect(style).toBeChecked();
    const name = ((await style.textContent()) ?? "").trim().toLowerCase();
    await expect.poll(async () => (await look(page)).style).toBe(`style-${name}`);
    // The style's own sheet is on the page and in use: the button's height and corners are its.
    corners.add(await page.getByRole("button", { name: t("appearance.reset") }).evaluate((button) => `${getComputedStyle(button).height} ${getComputedStyle(button).borderRadius} ${getComputedStyle(button).fontSize}`));
  }
  expect(corners.size).toBeGreaterThan(3);
  expect(failed).toEqual([]);
  await resetAppearance(page);
});

for (const mode of ["light", "dark"] as const) {
  test(`has no violation that axe finds on the side panel and on Mitt utseende (I35, ${mode})`, async ({ page }) => {
    // Four runs of axe over every control, each after a load.
    test.setTimeout(90_000);
    await signInStylist(page);
    // The default look, and then a hue on a tinted base, whose shades the contrast check moves, with four settings that
    // the look decides: each has its reason on the page.
    const reasons = [
      t("appearance.lock.lyra-square-corners"),
      t("appearance.lock.translucent-menu-accent"),
      t("appearance.numbers-in-inter", { font: t("appearance.font.raleway") }),
      ...(mode === "dark" ? [t("appearance.lock.dark-inverted-menu")] : []),
    ];
    for (const { values, shown } of [
      { values: { mode }, shown: [] },
      { values: { mode, base: "olive", accent: "red", style: "lyra", menu: "inverted-translucent", body: "raleway" }, shown: reasons },
    ] as const) {
      await saveAppearance(page, values);
      await page.goto("/");
      await expect.poll(async () => (await look(page)).dark).toBe(mode === "dark");
      await openPanel(page);
      await expect(setting(page, FORMAT)).toBeVisible();
      for (const reason of shown) {
        await expect(panel(page).getByText(reason, { exact: true })).toBeVisible();
      }
      expect(await violations(page), `the side panel with ${JSON.stringify(values)}`).toEqual([]);
      await gotoAppearance(page);
      await expect.poll(async () => (await look(page)).dark).toBe(mode === "dark");
      for (const reason of shown) {
        await expect(page.locator("#content").getByText(reason, { exact: true })).toBeVisible();
      }
      expect(await violations(page), `Mitt utseende with ${JSON.stringify(values)}`).toEqual([]);
    }
    await resetAppearance(page);
  });
}

for (const [locale, shown] of [
  ["sv-SE", "-1 234,50"],
  ["en-US", "-1,234.50"],
] as const) {
  test.describe(`in a browser in ${locale}`, () => {
    test.use({ locale });

    test(`the browser's language picks the form: ${shown} with no saved value (F1, ${locale})`, async ({ page }) => {
      await signInStylist(page);
      expect((await savedAppearance(page)).source).toBe("company");
      await openPanel(page);
      await expect(setting(page, FORMAT).getByRole("radio").first()).toBeChecked();
      expect(await shownAs(examples(page))).toEqual([shown, "-1 234,50", "-1,234.50"]);
    });
  });
}
