// SPDX-License-Identifier: AGPL-3.0-only

// The frame with the keyboard alone, through Caddy (issue #13, I37; plan
// 2.15; docs/design/rules.md, section 9). "Hoppa till innehållet" is the
// first Tab stop, and moves focus to the content. Every control that Tab
// reaches shows one ring of at least 2 px, in its full colour: outside the
// sidebar the global :focus-visible outline, solid, 2 px from the edge, in
// --ring; in the sidebar the sidebar's own ring, a box-shadow in
// --sidebar-ring, with no outline beside it. A fainter shadow that a style
// adds, such as Nova's ring at half its colour, does not count. The company
// switcher puts focus in its search, Down moves, Esc closes it, and focus
// goes back to the switcher; Enter chooses.

import { sv, translator } from "@nortfox/i18n";
import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixture.ts";
import { startOf } from "./support/frame.ts";
import { motionEnded } from "./support/motion.ts";
import { signIn, world } from "./support/people.ts";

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
    return {
      what: `${element.tagName.toLowerCase()} ${element.getAttribute("aria-label") ?? element.innerText.trim().slice(0, 40)}`,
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

test("puts the skip link first, and one ring of at least 2 px in its full colour on every control that Tab reaches (I37)", async ({ page }) => {
  const { alfa } = world();
  await signIn(page, "owner");
  await page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: startOf(alfa.name) }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  // A fresh load, so Tab starts at the top of the page.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
  const seen: string[] = [];
  const weak: string[] = [];
  let inSidebar = 0;
  // From the top of the page, each Tab stop in turn: the skip link is the first.
  for (let stop = 0; stop < 20; stop += 1) {
    await page.keyboard.press("Tab");
    if (stop === 0) {
      await expect(page.getByRole("link", { name: t("outside.skip") })).toBeFocused();
    }
    const now = await focused(page);
    // Past the last control, focus leaves the page, or comes round to the first again.
    if (now === undefined || seen.includes(now.what)) {
      break;
    }
    seen.push(now.what);
    inSidebar += now.inSidebar ? 1 : 0;
    const problem = ringProblem(now);
    if (problem !== undefined) {
      weak.push(`${now.what}: ${problem}`);
    }
  }
  // The skip link, the switcher, Startsida, the user menu and the toggle at least, three of them in the sidebar.
  expect(seen.length).toBeGreaterThanOrEqual(5);
  expect(inSidebar).toBeGreaterThanOrEqual(3);
  expect(weak).toEqual([]);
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
