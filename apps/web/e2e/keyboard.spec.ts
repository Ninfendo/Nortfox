// SPDX-License-Identifier: AGPL-3.0-only

// The frame with the keyboard alone, through Caddy (issue #13, I37; plan
// 2.15; docs/design/rules.md, section 9). "Hoppa till innehållet" is the
// first Tab stop, and moves focus to the content. Every control that Tab
// reaches, in the sidebar too, shows one ring of at least 2 px, in its full
// colour: the global :focus-visible outline, solid, 2 px from the edge, in
// --ring, with no second ring beside it that a box-shadow draws (#207). A
// fainter shadow that a style adds, such as Nova's ring at half its colour,
// does not count. So it is in
// the frame, on the login page, on the company picker's page, in the
// switcher's popover, in the side panel "Utseende" and on "Mitt utseende",
// where each setting is one Tab stop. The company switcher puts focus in its search, Down
// moves, Esc closes it, and focus goes back to the switcher; Enter chooses.
// Hantera NortFox ID, outside the frame, takes the Tab stops in the issue's
// order, on each of its sections, with that ring, which the page's top bar
// never covers, and a section that the keys choose gives its heading focus
// (issue #148, X6). So do the rows of Personuppgifter once they are open,
// and its dialogs, where Tab stays; Esc closes each, and focus goes back to
// what opened it; and so do the cards of Säkerhet, the dialog of its
// choice, the new authenticator app's secret, and the dialog of the new
// recovery code, which Esc closes only once its box is ticked, and the rows
// of Kopplade konton and the link page, with a made-up provider, and the
// dialog that deletes the NortFox ID. The link to the operator's site is the
// last stop of Avtal och villkor, and the last before the deletion of Data
// och integritet, and the last of the login page and the invitation page,
// also at phone width (issue #245).

import { sv, translator } from "@nortfox/i18n";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./support/fixture.ts";
import { deleteDialog, deleteOf, openPrivacy } from "./support/deletion.ts";
import { startOf, userMenuButton } from "./support/frame.ts";
import { invite, newAddress, ownerClient } from "./support/invite.ts";
import { BACK, BRAND, OWN, answerLinks, linkCancelOf, linkHeading, linkOf, linkPasswordOf, linksCard, offerMethods, offerProviders, startAgainOf, unlinkOf } from "./support/linked-accounts.ts";
import { motionEnded } from "./support/motion.ts";
import { noticeLink } from "./support/operator.ts";
import { roomFor } from "./support/pace.ts";
import { signIn, world } from "./support/people.ts";
import { MOBILE, addPinOf, changeOf, fieldOf, offerBankId, passwordOf, pinDialog, pinOf, saveOf, showsPersonal, statusOf, verification } from "./support/personal.ts";
import { PROFILE_SECTIONS, meTexts, sectionSelect, showsSection, sideMenu, wholeSideMenu, type ProfileSection } from "./support/profile.ts";
import { appCodeOf, cancelAppOf, changeAppOf, choiceOf, codeDialog, continueOf, copyCodeOf, makeCodeOf, newAppOf, newPasswordOf, oldPasswordOf, openSecurity, saveChoiceOf, savedOf, showMadeUpCode, showMadeUpSecret } from "./support/security.ts";
import { gotoAppearance, panel, setting, signInStylist } from "./support/switcher.ts";

const { t } = translator("sv", sv);

declare global {
  interface Window {
    /** The controls that have had focus since the page loaded, each with its number. */
    nortfoxFocused?: Map<Element, number>;
  }
}

/** What has focus, and how its ring is drawn: its outline, its box-shadows, and --ring as the page computes it. */
interface Focused {
  readonly what: string;
  /** Its number on the page as it stands: two controls may have one name, as the toggles of two passwords do. */
  readonly number: number;
  readonly inSidebar: boolean;
  readonly outline: { readonly style: string; readonly width: number; readonly offset: string; readonly colour: string };
  readonly shadows: readonly { readonly colour: string; readonly spread: number }[];
  readonly ring: string;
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
    const numbers = (window.nortfoxFocused ??= new Map<Element, number>());
    const number = numbers.get(element) ?? numbers.size;
    numbers.set(element, number);
    return {
      number,
      what: `${element.tagName.toLowerCase()} ${group}${element.getAttribute("aria-label") ?? (label ?? element).innerText.trim().slice(0, 40)}`,
      inSidebar: element.closest("[data-sidebar=sidebar]") !== null,
      outline: { style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth), offset: style.outlineOffset, colour: style.outlineColor },
      shadows,
      ring: colourOf("--ring"),
    };
  });
}

/** What is wrong with a control's ring, or undefined when it is the app's one ring. */
function ringProblem({ outline, shadows, ring }: Focused): string | undefined {
  if (shadows.some((shadow) => shadow.spread >= 2 && shadow.colour === ring)) {
    return `a second ring in --ring (${ring}), of the shadows ${JSON.stringify(shadows)}`;
  }
  return outline.style === "solid" && outline.width >= 2 && outline.offset === "2px" && outline.colour === ring
    ? undefined
    : `the outline ${outline.style}, ${String(outline.width)} px, ${outline.offset} from the edge, in ${outline.colour}, and not a solid one of 2 px in --ring (${ring}), 2 px from the edge`;
}

/** What a walk over the Tab stops has met: each control, by its name and by its number, those of the sidebar, and each one whose ring is wrong. */
interface Walked {
  readonly seen: string[];
  readonly numbers: Set<number>;
  readonly weak: string[];
  inSidebar: number;
}

const newWalk = (): Walked => ({ seen: [], numbers: new Set(), weak: [], inSidebar: 0 });

/** Notes the control that has focus now, and says whether the walk goes on: past the last control, focus leaves the page, or comes round to one that it met. */
async function note(page: Page, walked: Walked): Promise<boolean> {
  const now = await focused(page);
  if (now === undefined || walked.numbers.has(now.number)) {
    return false;
  }
  walked.seen.push(now.what);
  walked.numbers.add(now.number);
  walked.inSidebar += now.inSidebar ? 1 : 0;
  const problem = ringProblem(now);
  if (problem !== undefined) {
    walked.weak.push(`${now.what}: ${problem}`);
  }
  return true;
}

/** Walks from the page's field that has focus at its start to its last Tab stop, which is `last`, and back to the first. */
async function walkBothWays(page: Page, field: Locator): Promise<Pick<Walked, "seen" | "weak"> & { readonly last: string | undefined }> {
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
  return { seen: [...new Set([...after.seen, ...before.seen])], weak: [...after.weak, ...before.weak], last: after.seen.at(-1) };
}

/** The link "Integritetsmeddelande" as a Tab stop (issue #245). */
const NOTICE_STOP = startOf(`a ${t("outside.privacy-notice")}`);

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
  // The check sees a lost outline, a second ring beside it, and a ring at half its colour, in the sidebar and outside it: each fails it.
  const outside = page.getByRole("button", { name: t("frame.menu"), exact: true });
  const inside = page.locator("[data-sidebar=footer]").getByRole("button");
  for (const [control, property, value] of [
    [outside, "outline-style", "none"],
    [inside, "outline-style", "none"],
    [inside, "box-shadow", "0 0 0 2px var(--sidebar-ring)"],
    [inside, "outline-color", "color-mix(in oklab, var(--ring) 50%, transparent)"],
  ] as const) {
    await control.evaluate((element: HTMLElement) => {
      element.focus();
    });
    // First its own ring, which the walk found.
    const before = await focused(page);
    expect(before?.what).toBeDefined();
    expect(before === undefined ? "nothing has focus" : ringProblem(before)).toBeUndefined();
    await control.evaluate(
      (element: HTMLElement, [name, set]) => {
        element.style.setProperty(name, set);
      },
      [property, value] as const,
    );
    const after = await focused(page);
    expect(after === undefined ? undefined : ringProblem(after)).toBeDefined();
    await control.evaluate((element: HTMLElement, name) => {
      element.style.removeProperty(name);
    }, property);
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
  // The link to the privacy notice comes with an answer of the server, later than the form.
  await expect(noticeLink(page)).toBeVisible();
  const login = await walkBothWays(page, page.getByLabel(t("login.identifier")));
  // The skip link, the two fields, the password's toggle, Logga in and the link at least.
  expect(login.seen.length).toBeGreaterThanOrEqual(6);
  expect(login.last).toMatch(NOTICE_STOP);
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

test("reaches the link to the privacy notice last, with that ring, on the login page and on the invitation page at 320 and 360 px (issue #245)", async ({ page }) => {
  const link = await invite(await ownerClient(), world().alfa, "Ylva Strand", newAddress("ylva.strand"));
  await page.goto("/login");
  await expect(noticeLink(page)).toBeVisible();
  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 740 });
    const field = page.getByLabel(t("login.identifier"));
    await field.focus();
    const login = await walkBothWays(page, field);
    expect(login.seen.length, String(width)).toBeGreaterThanOrEqual(6);
    expect(login.last, String(width)).toMatch(NOTICE_STOP);
    expect(login.weak, String(width)).toEqual([]);
  }
  await roomFor(1);
  await page.goto(new URL(link).pathname);
  await page.getByRole("radio", { name: t("invitation.new-identity") }).click();
  await expect(noticeLink(page)).toBeVisible();
  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 740 });
    const field = page.getByLabel(t("invitation.first-name"), { exact: true });
    await field.focus();
    const invitation = await walkBothWays(page, field);
    // The skip link, the choice, the three fields, the password's toggle, Skapa NortFox ID and the link.
    expect(invitation.seen.length, String(width)).toBeGreaterThanOrEqual(8);
    expect(invitation.last, String(width)).toMatch(NOTICE_STOP);
    expect(invitation.weak, String(width)).toEqual([]);
  }
});

test("shows that ring on every control of the side panel Utseende and of Mitt utseende, each setting one Tab stop (I37)", async ({ page }) => {
  await signInStylist(page);
  // Opened with the keyboard, from the user menu's second entry: focus is on "Stäng", with its ring.
  await userMenuButton(page, world().stylist.name).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: t("user-menu.nortfox-id"), exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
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

/**
 * What covers the control that has focus, or its ring, and where: the
 * control itself at its middle and just inside each of its sides, and its
 * ring, 2 px from the edge and 2 px wide, by a part of the page that stays
 * in place while the control scrolls, as a top bar that sticks does. What
 * stands in the same dialog or bar as the control moves with it.
 */
async function covered(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const focus = document.activeElement;
    if (!(focus instanceof HTMLElement)) {
      return ["nothing has focus"];
    }
    const { left, right, top, bottom } = focus.getBoundingClientRect();
    const [x, y] = [(left + right) / 2, (top + bottom) / 2];
    const sides = (out: number) => [
      { side: "above", at: document.elementFromPoint(x, top - out) },
      { side: "below", at: document.elementFromPoint(x, bottom + out) },
      { side: "left", at: document.elementFromPoint(left - out, y) },
      { side: "right", at: document.elementFromPoint(right + out, y) },
    ];
    const stays = (element: Element | null): boolean => element?.contains(focus) === false && (["sticky", "fixed"].includes(getComputedStyle(element).position) || stays(element.parentElement));
    const middle = document.elementFromPoint(x, y);
    return [
      ...(focus.contains(middle) ? [] : [`the control is under ${middle?.outerHTML.slice(0, 80) ?? "nothing: it is outside the window"}`]),
      ...sides(-1).flatMap(({ side, at }) => (at === null || focus.contains(at) ? [] : [`the control's side ${side} is under ${at.outerHTML.slice(0, 80)}`])),
      ...sides(3).flatMap(({ side, at }) => (at !== null && !at.contains(focus) && !focus.contains(at) && stays(at) ? [`the ring ${side} is under ${at.outerHTML.slice(0, 80)}`] : [])),
    ];
  });
}

/** Presses `key` until focus leaves the page, and gives each control that it met, with what is wrong with its ring. */
async function tabStops(page: Page, key: "Tab" | "Shift+Tab"): Promise<{ readonly stops: string[]; readonly wrong: string[] }> {
  const walked = newWalk();
  const wrong: string[] = [];
  for (let stop = 0; stop < 30; stop += 1) {
    await page.keyboard.press(key);
    if (!(await note(page, walked))) {
      break;
    }
    wrong.push(...(await covered(page)).map((where) => `${String(walked.seen.at(-1))}: ${where}`));
  }
  return { stops: walked.seen, wrong: [...walked.weak, ...wrong] };
}

/** Notes the control that has focus and each one that Tab then reaches in `place`, which Tab leaves or goes round in. Gives them as tabStops does. */
async function stopsIn(page: Page, place: Locator): Promise<{ readonly stops: string[]; readonly wrong: string[] }> {
  const walked = newWalk();
  const wrong: string[] = [];
  while ((await place.locator(":focus").count()) === 1 && (await note(page, walked))) {
    wrong.push(...(await covered(page)).map((where) => `${String(walked.seen.at(-1))}: ${where}`));
    await page.keyboard.press("Tab");
  }
  return { stops: walked.seen, wrong: [...walked.weak, ...wrong] };
}

/** The sections' names, in the side menu's order. */
const names = PROFILE_SECTIONS.map(({ name }) => name);

/** The Tab stops of the profile page's top bar. */
const bar = [`a ${t("outside.skip")}`, `a ${meTexts.t("me.page.back-to-picker")}`, `button ${meTexts.t("me.page.logout")}`];

/** The Tab stops of a section: its own, its link to the operator's site, whose whole name also says that it opens in a new tab, and those after it. */
const stopsOf = ({ stops = [], link, after = [] }: ProfileSection): unknown[] => [...stops, ...(link === undefined ? [] : [expect.stringMatching(startOf(`a ${link}`))]), ...after];

// A test for each section, so none comes near the 30 seconds that a test has.
for (const section of PROFILE_SECTIONS) {
  test(`the profile page ${section.name} with the keyboard alone, in the issue's order, with a ring that the top bar never covers (X6)`, async ({ page }) => {
    // A window so low that the page scrolls under the keys.
    await page.setViewportSize({ width: 1280, height: 240 });
    await signIn(page, "owner");
    await page.goto(section.path);
    await showsSection(page, section);
    await wholeSideMenu(page);
    // The top bar, the side menu, and the section's own Tab stops and link.
    const down = await tabStops(page, "Tab");
    expect(down.stops).toEqual([...bar, ...names.map((name) => `a ${name}`), ...stopsOf(section)]);
    expect(down.wrong).toEqual([]);
    // From the page's end back to its top, where a top bar that stuck would cover what the keys scroll to.
    await page.goto(section.path);
    await showsSection(page, section);
    await wholeSideMenu(page);
    await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
    });
    const up = await tabStops(page, "Shift+Tab");
    expect(up.stops).toEqual(down.stops.toReversed());
    expect(up.wrong).toEqual([]);
  });
}

test("the rows and the dialogs of Personuppgifter with the keyboard alone, in the issue's order and focus moves, with that ring (X6)", async ({ page }) => {
  // A window so low that the page scrolls under the keys, and a dialog on its own.
  await page.setViewportSize({ width: 1280, height: 240 });
  await signIn(page, "owner");
  await offerBankId(page);
  await page.goto("/me");
  await showsPersonal(page);
  const p = meTexts.t;
  const [name, email, mobile] = [p("me.personal.name"), p("me.personal.email"), p("me.personal.mobile")];
  const [cancel, save] = [`button ${p("me.verify.cancel")}`, `button ${p("me.personal.save")}`];
  const secret = [`input ${t("login.password")}`, `button ${t("login.show-password")}`];

  // Enter on "Ändra" opens a row on its first field, Tab goes through it, and Esc closes it, with focus back on "Ändra".
  for (const { row, fields } of [
    { row: name, fields: [t("invitation.first-name"), t("invitation.last-name")] },
    { row: email, fields: [email] },
    { row: mobile, fields: [mobile] },
  ]) {
    const [first = ""] = fields;
    await changeOf(page, row).focus();
    await page.keyboard.press("Enter");
    await expect(fieldOf(page, row, first)).toBeFocused();
    expect(await stopsIn(page, page.getByRole("form")), row).toEqual({ stops: [...fields.map((field) => `input ${field}`), cancel, save], wrong: [] });
    await fieldOf(page, row, first).focus();
    await page.keyboard.press("Escape");
    await expect(changeOf(page, row)).toBeFocused();
  }

  // Enter in the field opens the verification dialog on "Lösenord". Tab goes round in it, and Esc closes it alone, with focus on "Spara".
  await page.keyboard.press("Enter");
  await expect(fieldOf(page, mobile, mobile)).toBeFocused();
  await page.keyboard.type(MOBILE);
  await page.keyboard.press("Enter");
  await expect(passwordOf(page)).toBeFocused();
  expect(await stopsIn(page, verification(page))).toEqual({ stops: [...secret, cancel, `button ${t("recovery.verify")}`], wrong: [] });
  await expect(passwordOf(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(verification(page)).toHaveCount(0);
  await expect(saveOf(page, mobile)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(changeOf(page, mobile)).toBeFocused();

  // "Lägg till personnummer" has its own field first, and focus goes back to its button.
  await addPinOf(page).focus();
  await page.keyboard.press("Enter");
  await expect(pinOf(page)).toBeFocused();
  expect(await stopsIn(page, pinDialog(page))).toEqual({ stops: [`input ${p("me.personal.pin")}`, ...secret, cancel, `button ${p("me.personal.pin-save")}`], wrong: [] });
  await expect(pinOf(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(pinDialog(page)).toHaveCount(0);
  await expect(addPinOf(page)).toBeFocused();
});

test("the cards of Säkerhet with the keyboard alone, with the arrows in the choice and in the issue's focus moves, with that ring (X6)", async ({ page }) => {
  // A window so low that the page scrolls under the keys, and a dialog on its own.
  await page.setViewportSize({ width: 1280, height: 240 });
  await signIn(page, "owner");
  await openSecurity(page);

  // Enter in a field sends its form: what is missing shows, and the first such field has the focus.
  await newPasswordOf(page).focus();
  await page.keyboard.press("Enter");
  await expect(oldPasswordOf(page)).toBeFocused();
  await expect(oldPasswordOf(page)).toHaveAccessibleDescription(meTexts.t("me.security.old-password-missing"));

  // The arrows move in the choice, which is one Tab stop, and "Spara" is the next: no longer unavailable, it opens the dialog on "Lösenord".
  await choiceOf(page, "new_device_90_days").focus();
  await page.keyboard.press("ArrowDown");
  await expect(choiceOf(page, "every_login")).toBeFocused();
  await expect(choiceOf(page, "every_login")).toBeChecked();
  await page.keyboard.press("Tab");
  await expect(saveChoiceOf(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(passwordOf(page)).toBeFocused();
  // Tab goes round in the dialog, and Esc closes it, with focus on "Spara" and the choice as it was.
  const stops = [`input ${t("login.password")}`, `button ${t("login.show-password")}`, `button ${meTexts.t("me.verify.cancel")}`, `button ${t("recovery.verify")}`];
  expect(await stopsIn(page, verification(page))).toEqual({ stops, wrong: [] });
  await expect(passwordOf(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(verification(page)).toHaveCount(0);
  await expect(saveChoiceOf(page)).toBeFocused();
  await expect(choiceOf(page, "every_login")).toBeChecked();
});

test("the new authenticator app's secret with the keyboard alone, in the issue's order and focus moves, with that ring (X6)", async ({ page }) => {
  // A window so low that the page scrolls under the keys.
  await page.setViewportSize({ width: 1280, height: 240 });
  await signIn(page, "owner");
  await openSecurity(page);
  const p = meTexts.t;

  // Esc closes the dialog, with focus back on its button.
  await changeAppOf(page).focus();
  await page.keyboard.press("Enter");
  await expect(passwordOf(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(verification(page)).toHaveCount(0);
  await expect(changeAppOf(page)).toBeFocused();

  // The secret's heading has the focus as it shows. Tab goes from there to "Kopiera", the code, "Avbryt" and "Bekräfta", and then to the card below.
  await showMadeUpSecret(page);
  await page.keyboard.press("Tab");
  const stops = [`button ${p("me.security.app-copy")}`, `input ${t("login.code")}`, `button ${p("me.verify.cancel")}`, `button ${p("me.security.app-confirm")}`, `button ${p("me.security.recovery-new")}`];
  expect(await stopsIn(page, page.getByRole("main"))).toEqual({ stops, wrong: [] });

  // Enter in the field sends the code: a missing one is said on it. Esc closes no secret, which would not show again. "Avbryt" does, with focus on the button that stands there then.
  await appCodeOf(page).focus();
  await page.keyboard.press("Enter");
  await expect(appCodeOf(page)).toHaveAccessibleDescription(t("recovery.email-code-missing"));
  await expect(appCodeOf(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(newAppOf(page)).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(cancelAppOf(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(changeAppOf(page)).toBeFocused();
  await expect(newAppOf(page)).toHaveCount(0);
});

test("the new recovery code's dialog with the keyboard alone, in the issue's order and focus moves, with that ring (X6)", async ({ page }) => {
  // A window so low that the dialog scrolls under the keys.
  await page.setViewportSize({ width: 1280, height: 240 });
  await signIn(page, "owner");
  await openSecurity(page);
  const p = meTexts.t;

  // The dialog's heading has the focus as it opens. Tab goes from there through all that it holds, and round.
  await showMadeUpCode(page);
  await page.keyboard.press("Tab");
  const stops = [`button ${p("me.security.recovery-copy")}`, `button ${p("me.security.recovery-file")}`, `span ${p("me.security.recovery-saved").slice(0, 40)}`, `button ${t("recovery.back")}`, `button ${t("recovery.continue")}`];
  expect(await stopsIn(page, codeDialog(page))).toEqual({ stops, wrong: [] });
  await expect(copyCodeOf(page)).toBeFocused();

  // Esc closes nothing while the box is clear, and "Fortsätt" leads to the box. Space ticks it, and "Fortsätt" then closes the dialog, with focus on the card's button.
  await page.keyboard.press("Escape");
  await continueOf(page).focus();
  await page.keyboard.press("Enter");
  await expect(savedOf(page)).toBeFocused();
  await expect(savedOf(page)).toHaveAccessibleDescription(p("me.security.recovery-not-saved"));
  await page.keyboard.press("Space");
  await expect(savedOf(page)).toBeChecked();
  await continueOf(page).focus();
  await page.keyboard.press("Enter");
  await expect(codeDialog(page)).toHaveCount(0);
  await expect(makeCodeOf(page)).toBeFocused();

  // With the box ticked Esc closes it too.
  await showMadeUpCode(page);
  await savedOf(page).focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("Escape");
  await expect(codeDialog(page)).toHaveCount(0);
  await expect(makeCodeOf(page)).toBeFocused();
});

test("the rows of Kopplade konton with the keyboard alone, in the issue's order and focus moves, with that ring (X6)", async ({ page }) => {
  // A window so low that the page scrolls under the keys.
  await page.setViewportSize({ width: 1280, height: 240 });
  await signIn(page, "owner");
  await answerLinks(page, await offerProviders(page));
  await openSecurity(page);
  // The card waits for the login methods too: a Tab before it shows would leave the page.
  await expect(linksCard(page)).toBeVisible();
  const p = meTexts.t;

  // The card is the section's last: Tab goes from "Återställning" to one button for each row.
  await makeCodeOf(page).focus();
  await page.keyboard.press("Tab");
  await expect(linkOf(page, BRAND)).toBeFocused();
  expect(await stopsIn(page, page.getByRole("main"))).toEqual({ stops: [`button ${p("me.security.link-named", { name: BRAND })}`, `button ${p("me.security.unlink-named", { name: OWN })}`], wrong: [] });

  // Enter on "Koppla bort" opens the dialog on "Lösenord". Tab goes round in it, and Esc closes it, with focus back on the row's button.
  await unlinkOf(page, OWN).focus();
  await page.keyboard.press("Enter");
  await expect(passwordOf(page)).toBeFocused();
  const stops = [`input ${t("login.password")}`, `button ${t("login.show-password")}`, `button ${p("me.verify.cancel")}`, `button ${t("recovery.verify")}`];
  expect(await stopsIn(page, verification(page))).toEqual({ stops, wrong: [] });
  await expect(passwordOf(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(verification(page)).toHaveCount(0);
  await expect(unlinkOf(page, OWN)).toBeFocused();

  // Enter in the field sends the unlink, which the spec answers. The row's button has the focus then too, with its new words.
  await page.keyboard.press("Enter");
  await expect(passwordOf(page)).toBeFocused();
  await page.keyboard.type("a made-up password of nobody's");
  await page.keyboard.press("Enter");
  await expect(statusOf(page, p("me.notice.unlinked", { name: OWN }))).toBeVisible();
  await expect(verification(page)).toHaveCount(0);
  await expect(linkOf(page, OWN)).toBeFocused();
});

test("the link page with the keyboard alone, in the issue's order and focus moves, with that ring (X6)", async ({ page }) => {
  // A window so low that the page scrolls under the keys.
  await page.setViewportSize({ width: 1280, height: 240 });
  await signIn(page, "owner");
  await offerMethods(page);
  const p = meTexts.t;

  // The heading has the focus as the page opens, and "Lösenord" is the next stop. From the top: the skip link, the person's own logout, and the form.
  await page.goto(BACK);
  await expect(linkHeading(page)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(linkPasswordOf(page)).toBeFocused();
  await page.getByRole("link", { name: t("outside.skip"), exact: true }).focus();
  const stops = [`a ${t("outside.skip")}`, `button ${t("session.logout")}`, `input ${t("login.password")}`, `button ${t("login.show-password")}`, `button ${p("me.verify.cancel")}`, `button ${p("me.security.link")}`];
  expect(await stopsIn(page, page.locator("body"))).toEqual({ stops, wrong: [] });

  // Enter in the empty field says what is missing, and keeps the focus there. With a password it sends the link, which the server refuses, since it has no such provider: that text takes the focus.
  await linkPasswordOf(page).focus();
  await page.keyboard.press("Enter");
  await expect(linkPasswordOf(page)).toHaveAccessibleDescription(p("me.verify.password-missing"));
  await expect(linkPasswordOf(page)).toBeFocused();
  await page.keyboard.type("a made-up password of nobody's");
  await page.keyboard.press("Enter");
  const refusal = page.getByRole("alert").filter({ hasText: p("me.refusal.oidc-not-configured") });
  await expect(refusal).toBeFocused();

  // "Börja om" is the one stop after it, and leads to the card's heading.
  await page.keyboard.press("Tab");
  expect(await stopsIn(page, page.getByRole("main"))).toEqual({ stops: [`button ${p("me.link.again")}`], wrong: [] });
  await startAgainOf(page).focus();
  await page.keyboard.press("Enter");
  await expect(linksCard(page).getByRole("heading", { level: 3, name: p("me.security.links"), exact: true })).toBeFocused();

  // "Avbryt" leads to the section's heading.
  await page.goto(BACK);
  await expect(linkHeading(page)).toBeFocused();
  await linkCancelOf(page).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 2, name: p("me.sections.security"), exact: true })).toBeFocused();
});

test("Radera NortFox ID and its dialog with the keyboard alone, in the issue's order and focus moves, with that ring (X6)", async ({ page }) => {
  // A window so low that the page scrolls under the keys, and the dialog on its own.
  await page.setViewportSize({ width: 1280, height: 240 });
  await signIn(page, "owner");
  await openPrivacy(page);

  // Enter on the button opens the dialog on "Lösenord". Tab goes round in it.
  await deleteOf(page).focus();
  await page.keyboard.press("Enter");
  await expect(passwordOf(page)).toBeFocused();
  const stops = [`input ${t("login.password")}`, `button ${t("login.show-password")}`, `button ${meTexts.t("me.verify.cancel")}`, `button ${meTexts.t("me.privacy.delete")}`];
  expect(await stopsIn(page, deleteDialog(page))).toEqual({ stops, wrong: [] });

  // Enter in the field sends the form: with no password it says so there, and nothing goes. Esc closes the dialog, with focus back on the button.
  await expect(passwordOf(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(passwordOf(page)).toHaveAccessibleDescription(meTexts.t("me.verify.password-missing"));
  await expect(passwordOf(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(deleteDialog(page)).toHaveCount(0);
  await expect(deleteOf(page)).toBeFocused();
});

test("a section that the keys choose on the profile page gives its heading focus, from the side menu and from Avsnitt (X6)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 240 });
  await signIn(page, "owner");
  await page.goto("/me/about");
  await wholeSideMenu(page);
  // Enter on a section of the side menu shows it, with focus on its heading: the last one shows now, so each is a move.
  const heading = (section: ProfileSection) => page.getByRole("heading", { level: 2, name: section.heading, exact: true });
  for (const section of PROFILE_SECTIONS) {
    await sideMenu(page).getByRole("link", { name: section.name, exact: true }).focus();
    await page.keyboard.press("Enter");
    await showsSection(page, section);
    await expect(heading(section)).toBeFocused();
  }

  // The skip link leads past the top bar and the side menu to the section.
  await page.goto("/me/about");
  await expect(page.getByRole("heading", { level: 2, name: meTexts.t("me.sections.about"), exact: true })).toBeVisible();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.locator("#content")).toBeFocused();

  // At phone width "Avsnitt" takes the side menu's place: Enter opens it, Down and Enter choose, and Esc closes it.
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/me");
  const select = sectionSelect(page);
  await expect(select).toBeVisible();
  const [personal] = PROFILE_SECTIONS;
  if (personal === undefined) {
    throw new Error("Hantera NortFox ID has no section.");
  }
  await showsSection(page, personal);
  const narrow = await tabStops(page, "Tab");
  expect(narrow.stops).toEqual([...bar, `button ${personal.name}`, ...stopsOf(personal)]);
  expect(narrow.wrong).toEqual([]);
  await select.focus();
  await page.keyboard.press("Enter");
  // Avtal och villkor comes with an answer of the server: the keys step through the whole list.
  await expect(page.getByRole("option")).toHaveText(names);
  await expect(page.getByRole("option", { name: names[0] ?? "", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(select).toBeFocused();
  for (const [before, section] of PROFILE_SECTIONS.slice(1).entries()) {
    await select.focus();
    await page.keyboard.press("Enter");
    // The list opens on the section that shows, and Down moves from there: a key before that moves nowhere.
    await expect(page.getByRole("option", { name: names[before] ?? "", exact: true })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("option", { name: section.name, exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await showsSection(page, section);
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(heading(section)).toBeFocused();
  }
});

test("the keys reach the link of Data och integritet and then its Radera NortFox ID, and the link of Avtal och villkor last, with that ring, at 320 and 360 px (issue #245)", async ({ page }) => {
  await signIn(page, "owner");
  const withLinks = PROFILE_SECTIONS.filter(({ link }) => link !== undefined);
  expect(withLinks).toHaveLength(2);
  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 740 });
    for (const section of withLinks) {
      await page.goto(section.path);
      await showsSection(page, section);
      const { stops, wrong } = await tabStops(page, "Tab");
      expect(stops, `${section.path} at ${String(width)} px`).toEqual([...bar, `button ${section.name}`, ...stopsOf(section)]);
      expect(wrong, `${section.path} at ${String(width)} px`).toEqual([]);
    }
  }
});
