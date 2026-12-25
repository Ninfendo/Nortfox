// SPDX-License-Identifier: AGPL-3.0-only

// The frame with the keyboard alone, through Caddy (issue #13, I37; plan
// 2.15; docs/design/rules.md, section 9). "Hoppa till innehållet" is the
// first Tab stop, and moves focus to the content. Every control that Tab
// reaches shows one ring of at least 2 px, in its full colour: outside the
// sidebar the global :focus-visible outline, solid, 2 px from the edge, in
// --ring; in the sidebar the sidebar's own ring, a box-shadow in
// --sidebar-ring, with no outline beside it. A fainter shadow that a style
// adds, such as Nova's ring at half its colour, does not count. So it is in
// the frame, on the login page, on the company picker's page, in the
// switcher's popover, in the side panel "Utseende" and on "Mitt utseende",
// where each setting is one Tab stop. The company switcher puts focus in its search, Down
// moves, Esc closes it, and focus goes back to the switcher; Enter chooses.

import { sv, translator } from "@nortfox/i18n";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./support/fixture.ts";
import { startOf, userMenuButton } from "./support/frame.ts";
import { motionEnded } from "./support/motion.ts";
import { signIn, world } from "./support/people.ts";
import { gotoAppearance, panel, setting, signInStylist } from "./support/switcher.ts";

const { t } = translator("sv", sv);

/** What has focus, and how its ring is drawn: its outline, its box-shadows, and --ring and --sidebar-ring as the page computes them. */
interface Focused {
  readonly what: string;
  readonly inSidebar: boolean;
  readonly outline: { readonly style: string; readonly width: number; readonly offset: string; readonly colour: string };
  readonly shadows: readonly { readonly colour: string; readonly spread: number }[];
  readonly ring: string;
  readonly sidebarRing: string;
}

/** What has focus, once its ring has stopped moving, or undefined when it is the body. */
async function focused(page: Page): Promise<Focused | undefined> {
  await motionEnded(page);
  return page.evaluate(() => {
    const element = document.activeElement;
    if (!(element instanceof HTMLElement) || element === document.body) {
      return undefined;
    }
    /** A token's colour as the page computes it, as an outline's or a shadow's colour of var(token) is. */
    const colourOf = (token: string) => {
      const probe = document.createElement("span");
      probe.style.color = `var(${token})`;
      document.body.append(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    };
    const style = getComputedStyle(element);
    // The shadows, split at the commas between them: "<colour> <x> <y> <blur> <spread>".
    const parts: string[] = [];
    let depth = 0;
    let part = "";
    for (const sign of style.boxShadow === "none" ? "" : style.boxShadow) {
      depth += sign === "(" ? 1 : sign === ")" ? -1 : 0;
      if (sign === "," && depth === 0) {
        parts.push(part.trim());
        part = "";
      } else {
        part += sign;
      }
    }
    parts.push(part.trim());
    const shadows = parts
      .map((one) => /^(.+?)\s+0px\s+0px\s+0px\s+([\d.]+)px$/u.exec(one))
      .filter((match) => match !== null)
      .map((match) => ({ colour: match[1] ?? "", spread: Number(match[2]) }));
    // A field shows no text of its own: its label names it. A radio of the theme switcher is named with its setting too: many have the same name.
    const label = element instanceof HTMLInputElement ? element.labels?.[0] : (element.closest("label") ?? undefined);
    const group = (element.closest("[role=radiogroup]")?.getAttribute("aria-labelledby") ?? "")
      .split(" ")
      .map((id) => document.getElementById(id)?.innerText ?? "")
      .join(" ");
    return {
      what: `${element.tagName.toLowerCase()} ${group}${element.getAttribute("aria-label") ?? (label ?? element).innerText.trim().slice(0, 40)}`,
      inSidebar: element.closest("[data-sidebar=sidebar]") !== null,
      outline: { style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth), offset: style.outlineOffset, colour: style.outlineColor },
      shadows,
      ring: colourOf("--ring"),
      sidebarRing: colourOf("--sidebar-ring"),
    };
  });
}

/** What is wrong with a control's ring, or undefined when it is the one ring that its place asks for. */
function ringProblem({ inSidebar, outline, shadows, ring, sidebarRing }: Focused): string | undefined {
  const outlined = outline.style !== "none" && outline.colour !== "rgba(0, 0, 0, 0)";
  if (inSidebar) {
    const rings = shadows.filter((shadow) => shadow.spread >= 2 && shadow.colour === sidebarRing);
    if (outlined) {
      return `an outline, ${outline.style} in ${outline.colour}, beside the sidebar's ring`;
    }
    return rings.length === 1 ? undefined : `${String(rings.length)} rings of 2 px or more in --sidebar-ring (${sidebarRing}), and the shadows ${JSON.stringify(shadows)}`;
  }
  return outline.style === "solid" && outline.width >= 2 && outline.offset === "2px" && outline.colour === ring
    ? undefined
    : `the outline ${outline.style}, ${String(outline.width)} px, ${outline.offset} from the edge, in ${outline.colour}, and not a solid one of 2 px in --ring (${ring}), 2 px from the edge`;
}

/** What a walk over the Tab stops has met: each control, those of the sidebar, and each one whose ring is wrong. */
interface Walked {
  readonly seen: string[];
  readonly weak: string[];
  inSidebar: number;
}

const newWalk = (): Walked => ({ seen: [], weak: [], inSidebar: 0 });

/** Notes the control that has focus now, and says whether the walk goes on: past the last control, focus leaves the page, or comes round to one that it met. */
async function note(page: Page, walked: Walked): Promise<boolean> {
  const now = await focused(page);
  if (now === undefined || walked.seen.includes(now.what)) {
    return false;
  }
  walked.seen.push(now.what);
  walked.inSidebar += now.inSidebar ? 1 : 0;
  const problem = ringProblem(now);
  if (problem !== undefined) {
    walked.weak.push(`${now.what}: ${problem}`);
  }
  return true;
}

/** Walks from the page's field that has focus at its start to its last Tab stop, and back to the first. */
async function walkBothWays(page: Page, field: Locator): Promise<Walked> {
  await expect(field).toBeFocused();
  const after = newWalk();
  for (let stop = 0; stop < 30 && (await note(page, after)); stop += 1) {
    await page.keyboard.press("Tab");
  }
  await field.focus();
  await page.keyboard.press("Shift+Tab");
  const before = newWalk();
  for (let stop = 0; stop < 30 && (await note(page, before)); stop += 1) {
    await page.keyboard.press("Shift+Tab");
  }
  return { seen: [...new Set([...after.seen, ...before.seen])], weak: [...after.weak, ...before.weak], inSidebar: 0 };
}

test("puts the skip link first, and one ring of at least 2 px in its full colour on every control that Tab reaches (I37)", async ({ page }) => {
  const { alfa } = world();
  await signIn(page, "owner");
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(alfa.name) }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  // A fresh load, so Tab starts at the top of the page.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  const walked = newWalk();
  // From the top of the page, each Tab stop in turn: the skip link is the first.
  for (let stop = 0; stop < 20; stop += 1) {
    await page.keyboard.press("Tab");
    if (stop === 0) {
      await expect(page.getByRole("link", { name: t("outside.skip") })).toBeFocused();
    }
    if (!(await note(page, walked))) {
      break;
    }
  }
  // The skip link, the switcher, Startsida, Mitt utseende, the user menu and the toggle at least, four of them in the sidebar.
  expect(walked.seen.length).toBeGreaterThanOrEqual(6);
  expect(walked.inSidebar).toBeGreaterThanOrEqual(4);
  expect(walked.weak).toEqual([]);
  // The check sees a lost outline outside the sidebar, and a sidebar ring at half its colour: each fails it.
  for (const [control, lose] of [
    [page.getByRole("button", { name: t("frame.menu"), exact: true }), "outline"],
    [page.locator("[data-sidebar=footer]").getByRole("button"), "shadow"],
  ] as const) {
    await control.evaluate((element: HTMLElement) => {
      element.focus();
    });
    // First its own ring, which the walk found.
    const before = await focused(page);
    expect(before?.what).toBeDefined();
    expect(before === undefined ? "nothing has focus" : ringProblem(before)).toBeUndefined();
    await control.evaluate((element: HTMLElement, how) => {
      if (how === "outline") {
        element.style.outlineStyle = "none";
      } else {
        element.style.boxShadow = "0 0 0 2px color-mix(in oklab, var(--sidebar-ring) 50%, transparent)";
      }
    }, lose);
    const after = await focused(page);
    expect(after === undefined ? undefined : ringProblem(after)).toBeDefined();
    await control.evaluate((element: HTMLElement) => {
      element.style.removeProperty("outline-style");
      element.style.removeProperty("box-shadow");
    });
  }
  // The skip link moves focus to the content.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: t("outside.skip") })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#content")).toBeFocused();
});

test("shows that ring on every control that Tab reaches on the login page, on the company picker's page and in the switcher's popover (I37)", async ({ page }) => {
  const { alfa } = world();
  await page.goto("/login");
  const login = await walkBothWays(page, page.getByLabel(t("login.identifier")));
  // The skip link, the two fields, the password's toggle and Logga in at least.
  expect(login.seen.length).toBeGreaterThanOrEqual(5);
  expect(login.weak).toEqual([]);
  await signIn(page, "owner");
  const row = page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(alfa.name) });
  await expect(row).toBeVisible();
  const picker = await walkBothWays(page, page.getByRole("searchbox", { name: t("companies.search") }));
  // The skip link, the logout, the search, a row and its menu at least.
  expect(picker.seen.length).toBeGreaterThanOrEqual(5);
  expect(picker.weak).toEqual([]);
  await row.click();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  await page.getByRole("button", { name: startOf(alfa.name) }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("option").first()).toBeVisible();
  const popover = newWalk();
  await expect(page.getByRole("combobox", { name: t("companies.search") })).toBeFocused();
  await note(page, popover);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("dialog", { name: t("companies.switch") }).getByRole("link", { name: t("companies.all") })).toBeFocused();
  await note(page, popover);
  expect(popover.seen).toHaveLength(2);
  expect(popover.weak).toEqual([]);
});

test("shows that ring on every control of the side panel Utseende and of Mitt utseende, each setting one Tab stop (I37)", async ({ page }) => {
  await signInStylist(page);
  // Opened with the keyboard, as "Utseende" is the user menu's first entry: focus is on "Stäng", with its ring.
  await userMenuButton(page, world().stylist.name).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: startOf(t("appearance.title")) })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(setting(page, t("appearance.setting.mode"))).toBeVisible();
  await expect(panel(page).getByRole("button", { name: t("dialog.close") })).toBeFocused();
  const inPanel = newWalk();
  // From "Stäng" to the panel's last control: thirteen settings, the link to the page and "Återställ".
  while (await panel(page).evaluate((element) => element.contains(document.activeElement))) {
    expect(await note(page, inPanel)).toBe(true);
    await page.keyboard.press("Tab");
  }
  expect(inPanel.seen).toHaveLength(16);
  expect(inPanel.weak).toEqual([]);
  // Tab goes on from "Återställ" to the page's first stop, the skip link: the panel is not modal. No control has focus
  // only where the browser puts its own controls between the page's end and its start.
  while (await page.evaluate(() => document.activeElement === document.body)) {
    await page.keyboard.press("Tab");
  }
  await expect(page.getByRole("link", { name: t("outside.skip") })).toBeFocused();
  await expect(panel(page)).toBeVisible();
  await gotoAppearance(page);
  await page.locator("#content").focus();
  const onPage = newWalk();
  await page.keyboard.press("Tab");
  while (await page.locator("#content").evaluate((element) => element.contains(document.activeElement))) {
    expect(await note(page, onPage)).toBe(true);
    await page.keyboard.press("Tab");
  }
  expect(onPage.seen).toHaveLength(14);
  expect(onPage.weak).toEqual([]);
});

test("puts focus in the switcher's search, moves with Down, closes with Esc back to the switcher, and chooses with Enter (I37)", async ({ page }) => {
  const { alfa, beta } = world();
  await signIn(page, "owner");
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(alfa.name) }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  const switcher = page.getByRole("button", { name: startOf(alfa.name) });
  await switcher.focus();
  await page.keyboard.press("Enter");
  const search = page.getByRole("combobox", { name: t("companies.search") });
  await expect(search).toBeFocused();
  await expect(page.getByRole("option").first()).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(search).toHaveAttribute("aria-activedescendant", /.+/u);
  await page.keyboard.press("Escape");
  await expect(search).toBeHidden();
  await expect(switcher).toBeFocused();
  // Enter on the row of Beta switches to it.
  await page.keyboard.press("Enter");
  await expect(search).toBeFocused();
  await page.keyboard.type(beta.organizationNumber);
  // The search's own answer: Beta alone, the one company with that number.
  await expect(page.getByRole("option")).toHaveCount(1);
  await expect(page.getByRole("option", { name: startOf(beta.name) })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(search).toHaveAttribute("aria-activedescendant", /.+/u);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: startOf(beta.name) })).toBeVisible();
  await expect(page.getByRole("button", { name: startOf(beta.name) })).toBeFocused();
});
