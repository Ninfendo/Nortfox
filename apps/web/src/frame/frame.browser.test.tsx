// SPDX-License-Identifier: AGPL-3.0-only

// The app's frame (issue #13, I23, I24 and the frame's half of I36; plan
// 2.6 and 2.15; docs/design/app-shell.md; D54): the sidebar with the
// company switcher on top and the menu, the top bar with the toggle, the
// page's title and the place for slice 3r, and a content area that scrolls
// on its own. It puts focus nowhere when it first shows. Under 768 px the
// sidebar is a sheet over the page, whose toggle is "Öppna menyn": focus
// goes to the company switcher, and choosing an item closes the sheet. Esc,
// the scrim or an item gives focus back to the toggle, also where a click
// gave the toggle no focus, as in Safari and in Firefox on macOS. From 768 px
// the toggle "Meny" collapses the sidebar to its icons: each entry's label
// shows as a tooltip, and so do the names on the company switcher's and the
// user menu's buttons, which stay inside the sidebar.
// The sidebar and the padding follow 768 px with a larger default font
// too, where Tailwind's md, 48rem, would move. With a font so large that the
// page has a phone's room for its text, under 30 rem of window, the content
// has a phone's padding from 768 px as well.
// The current entry is found as the routes match an address, with a
// trailing slash or in another letter case too, and stays marked in a
// contrast theme. A failed logout shows its
// look in full, under the top bar; chosen in the sheet, it closes the sheet,
// so nothing covers the look, and focus goes to the toggle. At 360 px the sheet
// is min(288px, 85%) wide. An entry whose operation's permission the
// session lacks is hidden, and its address shows the you-may-not look with
// the permission's label and that a system administrator of the company can
// grant it, naming no person; nothing of its page renders and none of its
// reads runs, neither then nor while the permissions load. A group shows
// when one of its entries does, with only the entries that the session
// may open. A choice of the company that the frame shows, in the switcher,
// on the picker's page or in another tab, reads the permissions again, and
// nothing that needs one shows until they come; it moves no focus when the
// frame next mounts. A read on the tab's return keeps them, and the page. On a phone held sideways, in the sheet, the switcher
// keeps its foot in view.

import type { Me, Session } from "@nortfox/client";
import { DEFAULT_APPEARANCE } from "@nortfox/engine";
import { sv, translator } from "@nortfox/i18n";
import { initialsOf } from "@nortfox/ui";
import { useQuery } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { COMPANY, COMPANY_B, MY_APPEARANCE, NO_LINKS, SESSION, SESSION_IN_COMPANY, choiceOf, companiesPage, deferred, fakeClient, madeUpCompanies, meIn, refusal } from "../../test/fake-client.ts";
import { setColourScheme } from "../../test/colour-scheme.ts";
import { motionEnded } from "../../test/contrast.ts";
import { setDefaultFontSize } from "../../test/font-size.ts";
import { setForcedColours } from "../../test/forced-colours.ts";
import { goOffline } from "../../test/online.ts";
import { renderApp } from "../../test/render-app.tsx";
import { coveredOrHidden } from "../../test/seen.ts";
import { chooseInUserMenu, userMenuButton } from "../../test/user-menu.ts";
import { TAB_CHANNEL } from "../app/tabs.ts";
import { StartPage } from "../start/start-page.tsx";
import type { MenuItem } from "./menu.ts";

const { t } = translator("sv", sv);

/**
 * A test entry that needs listUsers's permission, users:read, with a label
 * of its own, and a group called Inställningar with an entry that needs
 * only a sign-in and one that needs users:read too.
 */
const TEST_MENU: readonly MenuItem[] = [
  { id: "start", path: "/", label: "start.title", operation: null },
  { id: "users", path: "/test/users", label: "companies.all", operation: "listUsers" },
  {
    id: "settings",
    label: "menu.settings",
    entries: [
      { id: "own", path: "/test/own", label: "companies.title", operation: null },
      { id: "users-in-group", path: "/test/users-in-group", label: "companies.recent", operation: "listUsers" },
    ],
  },
];

/** The test entry's label, which is not the label of its permission. */
const USERS_LABEL = t("companies.all");

/** Each read of the test entry's page. */
const usersReads: string[] = [];

/** The test entry's page: a mark of its own, and a read of the data that its permission guards, which the test counts. */
function UsersPage() {
  useQuery({
    queryKey: ["made-up", "users"],
    queryFn: () => {
      usersReads.push("listUsers");
      return Promise.resolve({ users: [] });
    },
  });
  return <p data-testid="users-page">{t("permission.users:read")}</p>;
}

const TEST_PAGES = { start: <StartPage />, users: <UsersPage /> };

const usersPage = () => document.querySelector("[data-testid=users-page]");

/** Shows the app at `path`, in COMPANY, with the given permissions and the test menu. */
async function renderFrame(path: string, permissions: readonly string[], session: Session = SESSION_IN_COMPANY) {
  usersReads.length = 0;
  const client = fakeClient({ getSession: () => Promise.resolve(session), getMe: () => Promise.resolve(meIn(session, permissions)), getMyAppearance: () => Promise.resolve(MY_APPEARANCE) });
  return renderApp(client, path, { menu: TEST_MENU, pages: TEST_PAGES });
}

/**
 * A client in COMPANY whose getMe answers `before` until the server takes
 * the permissions anew, as it does at each choice of a company
 * (select-company.ts): at selectCompany, or at takeAnew() for another tab's.
 */
function rechoiceClient(before: readonly string[], after: readonly string[]) {
  usersReads.length = 0;
  let anew = false;
  const takeAnew = () => {
    anew = true;
  };
  const getMe = vi.fn<() => Promise<Me>>(() => Promise.resolve(meIn(SESSION_IN_COMPANY, anew ? after : before)));
  const client = fakeClient({
    getSession: () => Promise.resolve(SESSION_IN_COMPANY),
    getMe,
    getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
    listCompanies: () => Promise.resolve(companiesPage([COMPANY, COMPANY_B])),
    listRecentCompanies: () => Promise.resolve({ companies: [] }),
    selectCompany: () => {
      takeAnew();
      return Promise.resolve(SESSION_IN_COMPANY);
    },
  });
  return { client, getMe, takeAnew };
}

/** The lines of the tooltip that shows, such as the two names of a button of the collapsed sidebar; none while no tooltip shows. */
const tooltipLines = () => [...(document.querySelector("[data-slot=tooltip-content]")?.querySelectorAll("span") ?? [])].map((line) => line.textContent);

/** Shows the app with its sidebar collapsed to its icons. */
async function renderCollapsed() {
  await page.viewport(1280, 800);
  await renderApp(rechoiceClient([], []).client, "/");
  await toggle(t("frame.menu")).click();
  await expect.poll(() => document.querySelector("[data-slot=sidebar-container]")?.getBoundingClientRect().width).toBe(56);
}

const toggle = (name: string) => page.getByRole("button", { name, exact: true });
const switcher = () => page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) });
const menu = () => page.getByRole("navigation", { name: t("frame.menu") });

/**
 * A row of the picker's page, once the page shows: the frame may stay on
 * screen while the page's file loads, and its switcher has the same name.
 */
async function pickerRow(name: string) {
  await expect.element(page.getByRole("heading", { level: 1, name: t("companies.title") })).toBeVisible();
  return page.getByRole("region", { name: t("companies.all") }).getByRole("button", { name: new RegExp(`^${name}`) });
}

beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(async () => {
  await setDefaultFontSize(16);
  await page.viewport(1280, 800);
});

describe("the frame", () => {
  it("has its regions: the sidebar with the company switcher on top, the top bar, and the content that scrolls on its own", async () => {
    await renderFrame("/", []);
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    await expect.element(switcher()).toBeVisible();
    await expect.element(menu().getByRole("link", { name: t("start.title") })).toBeVisible();
    const sidebar = document.querySelector("[data-slot=sidebar-container]");
    const bar = document.querySelector("header");
    const main = document.querySelector("main");
    expect(sidebar?.contains(switcher().element())).toBe(true);
    expect(bar?.getBoundingClientRect().height).toBe(52);
    expect(bar?.contains(toggle(t("frame.menu")).element())).toBe(true);
    expect(main?.id).toBe("content");
    expect(main?.tabIndex).toBe(-1);
    expect(getComputedStyle(main as Element).overflowY).toBe("auto");
    expect(sidebar?.getBoundingClientRect().width).toBe(256);
  });

  it("has no logout in the top bar, whose controls are the toggle alone, and the user menu at the bottom of the sidebar (app-shell.md)", async () => {
    await renderFrame("/", []);
    await expect.element(userMenuButton()).toBeVisible();
    const bar = page.getByRole("banner");
    expect(bar.getByRole("button", { name: t("session.logout") }).elements()).toEqual([]);
    expect(bar.getByRole("button").elements()).toEqual([toggle(t("frame.menu")).element()]);
    const footer = document.querySelector("[data-sidebar=footer]");
    expect(footer?.contains(userMenuButton().element())).toBe(true);
  });

  it("marks the current entry with aria-current and the menu accent's active colours (I24)", async () => {
    await renderFrame("/test/own", []);
    const current = menu().getByRole("link", { name: t("companies.title") });
    await expect.element(current).toHaveAttribute("aria-current", "page");
    await expect.element(current).toHaveAttribute("data-active");
    const other = menu().getByRole("link", { name: t("start.title") });
    expect(other.element().getAttribute("aria-current")).toBeNull();
    await expect.element(page.getByRole("heading", { level: 1, name: t("companies.title") })).toBeVisible();
    // The look has put its tokens on the page. Colours that no other token has show which entry takes the menu
    // accent's active pair.
    const root = document.documentElement.style;
    const kept = ["--nav-active-bg", "--nav-active-fg"].map((name) => [name, root.getPropertyValue(name)] as const);
    root.setProperty("--nav-active-bg", "rgb(1, 2, 3)");
    root.setProperty("--nav-active-fg", "rgb(4, 5, 6)");
    try {
      await expect.poll(() => getComputedStyle(current.element()).backgroundColor).toBe("rgb(1, 2, 3)");
      await expect.poll(() => getComputedStyle(current.element()).color).toBe("rgb(4, 5, 6)");
      expect(getComputedStyle(other.element()).backgroundColor).not.toBe("rgb(1, 2, 3)");
      expect(getComputedStyle(other.element()).color).not.toBe("rgb(4, 5, 6)");
    } finally {
      for (const [name, value] of kept) {
        root.setProperty(name, value);
      }
    }
  });

  it.each([
    ["light", "subtle"],
    ["light", "bold"],
    ["dark", "subtle"],
    ["dark", "bold"],
  ] as const)("marks the current entry in a %s contrast theme too, which takes a background's colour away, with the menu accent %s", async (scheme, menuAccent) => {
    await setColourScheme(scheme);
    await setForcedColours("active");
    try {
      const client = fakeClient({
        getSession: () => Promise.resolve(SESSION_IN_COMPANY),
        getMe: () => Promise.resolve(meIn(SESSION_IN_COMPANY, [])),
        getMyAppearance: () => Promise.resolve({ source: "own", values: { ...DEFAULT_APPEARANCE, mode: "system", menuAccent } }),
      });
      await renderApp(client, "/", { menu: TEST_MENU, pages: TEST_PAGES });
      const current = menu().getByRole("link", { name: t("start.title") });
      const other = menu().getByRole("link", { name: t("companies.title") });
      await expect.element(current).toHaveAttribute("aria-current", "page");
      const looks = (entry: typeof current) => {
        const { backgroundColor, color } = getComputedStyle(entry.element());
        return { backgroundColor, color };
      };
      /** The system's own colours, as the browser computes them. */
      const system = document.body.appendChild(document.createElement("i"));
      const colourOf = (name: string) => {
        system.style.color = name;
        return getComputedStyle(system).color;
      };
      const [highlight, on] = [colourOf("Highlight"), colourOf("HighlightText")];
      await expect.poll(() => looks(current)).toEqual({ backgroundColor: highlight, color: on });
      expect(highlight).not.toBe(colourOf("Canvas"));
      system.remove();
      expect(looks(other).backgroundColor).not.toBe(highlight);
      // A pointer over it leaves it marked, and focus is the ring around it, not the mark.
      await current.hover();
      expect(looks(current)).toEqual({ backgroundColor: highlight, color: on });
      expect(getComputedStyle(current.element()).outlineStyle).toBe("none");
      (current.element() as HTMLElement).focus();
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}{Tab}");
      await expect.element(current).toHaveFocus();
      const { outlineStyle, outlineWidth, outlineOffset, boxShadow } = getComputedStyle(current.element());
      expect([outlineStyle, outlineWidth, outlineOffset]).toEqual(["solid", "2px", "2px"]);
      // One ring: the style's own is a shadow, which a contrast theme takes away, but not from what keeps its colours.
      expect(boxShadow).not.toMatch(/[1-9]\d*px/u);
    } finally {
      await setForcedColours("none");
      await setColourScheme("light");
    }
  });

  it("holds Startsida and, under Inställningar, Mitt utseende, whose page opens for a person with no permission in the company", async () => {
    const { location } = await renderApp(rechoiceClient([], []).client, "/");
    await expect.element(menu()).toBeVisible();
    expect(menu().getByRole("link").elements().map((link) => link.textContent)).toEqual(["Startsida", "Mitt utseende"]);
    const mine = menu().getByRole("group", { name: "Inställningar" }).getByRole("link", { name: "Mitt utseende" });
    expect(mine.element().getAttribute("href")).toBe("/settings/appearance");
    await mine.click();
    // The address counts once the page shows, and its settings take a busy machine a few seconds.
    await expect.poll(location, { timeout: 10_000 }).toBe("/settings/appearance");
    await expect.element(page.getByRole("heading", { level: 1, name: "Mitt utseende" })).toBeVisible();
    await expect.element(mine).toHaveAttribute("aria-current", "page");
    await expect.element(page.getByRole("radiogroup", { name: "Läge" })).toBeVisible();
  });

  it.each(["/test/own/", "/TEST/OWN"])("marks the current entry and shows its title at %s, as the routes match it", async (path) => {
    await renderFrame(path, []);
    await expect.element(page.getByRole("heading", { level: 1, name: t("companies.title") })).toBeVisible();
    await expect.element(menu().getByRole("link", { name: t("companies.title") })).toHaveAttribute("aria-current", "page");
  });

  it("pads the content and the top bar by the sidebar's own query, from 768 px and under it, with a larger default font too (app-shell.md)", async () => {
    // A rem of 20 px puts Tailwind's md, 48rem, at 960 px; the frame's 768 px stay 768 px.
    await setDefaultFontSize(20);
    await page.viewport(800, 800);
    await renderFrame("/", []);
    await expect.element(switcher()).toBeVisible();
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    expect(rem).toBe(20);
    const padding = (selector: string) => getComputedStyle(document.querySelector(selector) ?? document.body).paddingLeft;
    // 24 px and 16 px at the browser's own font size, as app-shell.md gives them.
    expect(padding("main")).toBe(`${String(1.5 * rem)}px`);
    expect(padding("header")).toBe(`${String(rem)}px`);
    await page.viewport(767, 800);
    await expect.element(toggle(t("frame.open-menu"))).toBeVisible();
    await expect.poll(() => padding("main")).toBe(`${String(rem)}px`);
    expect(padding("header")).toBe(`${String(0.5 * rem)}px`);
  });

  it("pads the content and the offline bar as under 768 px in a wider window with a font so large that it is under 30 rem wide (app-shell.md, #252)", async () => {
    await setDefaultFontSize(32);
    await page.viewport(960, 800);
    await renderFrame("/", []);
    await expect.element(switcher()).toBeVisible();
    onTestFinished(() => {
      vi.restoreAllMocks();
      window.dispatchEvent(new Event("online"));
    });
    goOffline();
    await expect.element(page.getByText(t("frame.offline"))).toBeVisible();
    const paddings = () => ["main", "[data-look=offline]"].map((selector) => getComputedStyle(document.querySelector(selector) ?? document.body).paddingLeft);
    expect(paddings()).toEqual(["48px", "48px"]);
    for (const width of [959, 768]) {
      await page.viewport(width, 800);
      await expect.poll(paddings, { message: `${String(width)} px` }).toEqual(["32px", "32px"]);
    }
  });

  it("collapses the sidebar to its icons with Meny from 768 px (D54)", async () => {
    await page.viewport(768, 800);
    await renderFrame("/", []);
    const menuToggle = toggle(t("frame.menu"));
    await expect.element(menuToggle).toHaveAttribute("aria-expanded", "true");
    await menuToggle.click();
    await expect.element(menuToggle).toHaveAttribute("aria-expanded", "false");
    await expect.poll(() => document.querySelector("[data-slot=sidebar]")?.getAttribute("data-collapsible")).toBe("icon");
    await expect.poll(() => document.querySelector("[data-slot=sidebar-container]")?.getBoundingClientRect().width).toBe(56);
    expect(page.getByRole("dialog").elements()).toEqual([]);
  });

  it.each([768, 1280])("keeps the company switcher inside the collapsed sidebar at %i px, so Meny takes its whole box", async (width) => {
    await page.viewport(width, 800);
    await renderFrame("/", []);
    const menuToggle = toggle(t("frame.menu"));
    await menuToggle.click();
    await expect.poll(() => document.querySelector("[data-slot=sidebar-container]")?.getBoundingClientRect().width).toBe(56);
    const sidebar = document.querySelector("[data-slot=sidebar-container]")?.getBoundingClientRect();
    // The switcher keeps its name for a screen reader, and paints nothing outside the sidebar.
    const button = switcher().element();
    expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(sidebar?.right ?? 0);
    expect(button.scrollWidth).toBeLessThanOrEqual(button.clientWidth);
    const box = menuToggle.element().getBoundingClientRect();
    for (const x of [box.left + 1, box.left + box.width / 2, box.right - 1]) {
      expect(menuToggle.element().contains(document.elementFromPoint(x, box.top + box.height / 2))).toBe(true);
    }
  });

  it("keeps the user menu's button in the collapsed sidebar with the person's initials alone, and its name and company for a screen reader (app-shell.md)", async () => {
    await page.viewport(1280, 800);
    await renderFrame("/", []);
    await toggle(t("frame.menu")).click();
    await expect.poll(() => document.querySelector("[data-slot=sidebar-container]")?.getBoundingClientRect().width).toBe(56);
    const button = userMenuButton();
    await expect.element(button).toBeVisible();
    await expect.element(button).toHaveAccessibleName(new RegExp(COMPANY.name, "u"));
    const sidebar = document.querySelector("[data-slot=sidebar-container]")?.getBoundingClientRect();
    const box = button.element().getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(sidebar?.left ?? 0);
    expect(box.right).toBeLessThanOrEqual(sidebar?.right ?? 0);
    expect(button.element().scrollWidth).toBeLessThanOrEqual(button.element().clientWidth);
    // The initials show whole; the name and the company take no room.
    const initials = [...button.element().children].find((part) => part.textContent === initialsOf(SESSION.user.name));
    expect(initials?.getBoundingClientRect().width).toBe(32);
    expect(initials?.checkVisibility()).toBe(true);
    expect(button.getByText(SESSION.user.name).element().parentElement?.getBoundingClientRect().width).toBe(1);
    await button.click();
    await expect.element(page.getByRole("menu")).toBeVisible();
  });

  it("shows each entry's label as a tooltip when the sidebar is collapsed to its icons, and none beside the labels", async () => {
    await renderFrame("/", []);
    const start = menu().getByRole("link", { name: t("start.title") });
    await start.hover();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(document.querySelector("[data-slot=tooltip-content]")).toBeNull();
    await toggle(t("frame.menu")).click();
    await expect.poll(() => document.querySelector("[data-slot=sidebar-container]")?.getBoundingClientRect().width).toBe(56);
    await start.hover();
    await expect.poll(() => document.querySelector("[data-slot=tooltip-content]")?.textContent).toBe(t("start.title"));
  });

  it.each([
    ["the company switcher", () => page.getByRole("button", { name: new RegExp(`^${COMPANY.name}`, "u") }), "dialog", [COMPANY.name, COMPANY.organizationNumber]],
    ["the user menu", () => userMenuButton(), "menu", [SESSION.user.name, COMPANY.name]],
  ] as const)("shows the names of %s's button as a tooltip when the sidebar is collapsed to its icons, and none beside the names or while it is open (app-shell.md)", async (_which, control, opens, names) => {
    await page.viewport(1280, 800);
    const tooltip = () => document.querySelector("[data-slot=tooltip-content]");
    await renderApp(rechoiceClient([], []).client, "/");
    await expect.element(control()).toBeVisible();
    await control().hover();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(tooltip()).toBeNull();
    await toggle(t("frame.menu")).click();
    await expect.poll(() => document.querySelector("[data-slot=sidebar-container]")?.getBoundingClientRect().width).toBe(56);
    await control().hover();
    await expect.poll(() => [...(tooltip()?.querySelectorAll("span") ?? [])].map((line) => line.textContent)).toEqual(names);
    // Beside the button, not over it, once it has come to rest.
    await motionEnded();
    expect(tooltip()?.getBoundingClientRect().left).toBeGreaterThanOrEqual(control().element().getBoundingClientRect().right);
    expect(tooltip()?.getBoundingClientRect().right).toBeLessThanOrEqual(1280);
    // What the button opens names the same: no tooltip stands beside it.
    await control().click();
    await expect.element(page.getByRole(opens)).toBeVisible();
    await expect.poll(tooltip).toBeNull();
    // Also when the pointer leaves the button and comes back to it.
    await page.getByRole(opens).hover();
    await control().hover({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(tooltip()).toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole(opens)).not.toBeInTheDocument();
    // In the sheet the names always show, also after the sidebar was collapsed.
    await page.viewport(767, 800);
    await toggle(t("frame.open-menu")).click();
    await expect.element(control()).toBeVisible();
    await expect.poll(tooltip).toBeNull();
    await control().hover();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(tooltip()).toBeNull();
  });

  it.each([
    ["the company switcher", () => switcher(), "dialog", [COMPANY.name, COMPANY.organizationNumber]],
    ["the user menu", () => userMenuButton(), "menu", [SESSION.user.name, COMPANY.name]],
  ] as const)("shows the names of %s's button again when Esc closes what it opened, by a click and by Enter: focus is back on it (app-shell.md)", async (_which, control, opens, names) => {
    await renderCollapsed();
    for (const open of [() => control().click(), () => userEvent.keyboard("{Enter}")]) {
      await open();
      await expect.element(page.getByRole(opens)).toBeVisible();
      await expect.poll(tooltipLines).toEqual([]);
      await userEvent.keyboard("{Escape}");
      await expect.element(control()).toHaveFocus();
      await expect.poll(tooltipLines).toEqual(names);
    }
  });

  it("shows the names of the user menu's button again when Shift+Tab closes the menu, by a click, Enter and ArrowDown: focus is on the button before the menu has closed (app-shell.md)", async () => {
    await renderCollapsed();
    for (const open of [() => userMenuButton().click(), () => userEvent.keyboard("{Enter}"), () => userEvent.keyboard("{ArrowDown}")]) {
      await open();
      await expect.element(page.getByRole("menu")).toBeVisible();
      await expect.poll(tooltipLines).toEqual([]);
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
      await expect.element(userMenuButton()).toHaveFocus();
      await expect.poll(tooltipLines).toEqual([SESSION.user.name, COMPANY.name]);
    }
  });

  it.each([
    ["Esc", () => userEvent.keyboard("{Escape}")],
    ["Enter", () => userEvent.keyboard("{Enter}")],
    ["a click on the button", () => switcher().click()],
  ] as const)("shows the names of the company switcher's button once %s has closed the switcher, when Shift+Tab took focus to the button before that (app-shell.md)", async (_how, closes) => {
    await renderCollapsed();
    for (const open of [() => switcher().click(), () => userEvent.keyboard("{Enter}")]) {
      await open();
      await expect.element(page.getByRole("dialog")).toBeVisible();
      await expect.poll(tooltipLines).toEqual([]);
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      await expect.element(switcher()).toHaveFocus();
      // The switcher is still open, and names the company: no tooltip beside it.
      await new Promise((resolve) => setTimeout(resolve, 100));
      await expect.element(page.getByRole("dialog")).toBeVisible();
      expect(tooltipLines()).toEqual([]);
      await closes();
      await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
      await expect.element(switcher()).toHaveFocus();
      await expect.poll(tooltipLines).toEqual([COMPANY.name, COMPANY.organizationNumber]);
    }
  });

  it("leaves no names standing when ArrowDown opened the user menu from its button, whose names showed, and Tab took focus on to Meny", async () => {
    await renderCollapsed();
    await userMenuButton().click();
    await expect.element(page.getByRole("menu")).toBeVisible();
    await page.getByRole("heading", { name: t("start.title"), level: 1 }).hover({ force: true });
    await userEvent.keyboard("{Escape}");
    await expect.poll(tooltipLines).toEqual([SESSION.user.name, COMPANY.name]);
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(page.getByRole("menu")).toBeVisible();
    await expect.poll(tooltipLines).toEqual([]);
    await userEvent.keyboard("{Tab}");
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
    await expect.element(toggle(t("frame.menu"))).toHaveFocus();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(tooltipLines()).toEqual([]);
  });

  it.each([
    ["the company switcher", () => switcher(), "dialog"],
    ["the user menu", () => userMenuButton(), "menu"],
  ] as const)("shows no names when a click on %s's button closes what it opened, though the pointer is on the button: a press takes a tooltip away", async (_which, control, opens) => {
    await renderCollapsed();
    await control().click();
    await expect.element(page.getByRole(opens)).toBeVisible();
    // The pointer comes to the button while what it opened is open.
    await page.getByRole(opens).hover();
    await control().hover({ force: true });
    await control().click({ force: true });
    await expect.element(page.getByRole(opens)).not.toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(tooltipLines()).toEqual([]);
  });

  // The switcher's tooltip lies over Meny, which stands beside the collapsed sidebar.
  it.each([
    ["the pointer comes from the switcher", () => switcher().hover()],
    [
      "Esc closed the switcher, so focus is back on it",
      async () => {
        await switcher().click();
        await expect.element(page.getByRole("dialog")).toBeVisible();
        await page.getByRole("heading", { name: t("start.title"), level: 1 }).hover();
        await userEvent.keyboard("{Escape}");
        await expect.element(switcher()).toHaveFocus();
      },
    ],
  ] as const)("opens the collapsed sidebar at the first click on Meny while the switcher's names show as a tooltip: %s", async (_when, showNames) => {
    await page.viewport(1280, 800);
    await renderApp(rechoiceClient([], []).client, "/");
    const menuToggle = toggle(t("frame.menu"));
    await menuToggle.click();
    await expect.poll(() => document.querySelector("[data-slot=sidebar-container]")?.getBoundingClientRect().width).toBe(56);
    await showNames();
    await expect.poll(() => document.querySelector("[data-slot=tooltip-content]")?.textContent).toBe(`${COMPANY.name}${COMPANY.organizationNumber}`);
    await motionEnded();
    await menuToggle.click({ timeout: 2000 });
    await expect.element(menuToggle).toHaveAttribute("aria-expanded", "true");
    await expect.poll(() => document.querySelector("[data-slot=tooltip-content]")).toBeNull();
  });

  it.each([360, 1280])("shows a failed logout of the user menu in full at the top of the content area at %i px, and Försök igen sends it again", async (width) => {
    await page.viewport(width, 740);
    let fail = true;
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION_IN_COMPANY),
      getMe: () => Promise.resolve(meIn(SESSION_IN_COMPANY, [])),
      getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
      getLoginMethods: () => Promise.resolve({ bankId: false, oidcProviders: [], logos: [] }),
      getOperatorLinks: () => Promise.resolve(NO_LINKS),
      logout: () => (fail ? Promise.reject(refusal(500, "internal-error", t("problem.internal-error"), { errorId: "0c0ffee0-0000-4000-8000-0000000000e1" })) : Promise.resolve()),
    });
    await renderApp(client, "/", { menu: TEST_MENU });
    const bar = page.getByRole("banner");
    await chooseInUserMenu(t("session.logout"));
    const text = page.getByText(t("session.logout-failed"));
    await expect.element(text).toBeVisible();
    const header = bar.element();
    const look = page.getByRole("alert").filter({ hasText: t("session.logout-failed") }).element();
    // Under 768 px the sheet closed when the logout was chosen in it: nothing covers the look or hides it, and focus is on Öppna menyn.
    await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
    expect(coveredOrHidden(look)).toEqual([]);
    if (width < 768) {
      await expect.element(toggle(t("frame.open-menu"))).toHaveFocus();
    }
    expect(header.contains(look)).toBe(false);
    expect(document.querySelector("#content")?.contains(look)).toBe(true);
    for (const box of [text.element().getBoundingClientRect(), look.getBoundingClientRect()]) {
      expect(box.top).toBeGreaterThanOrEqual(header.getBoundingClientRect().bottom);
      expect(box.bottom).toBeLessThanOrEqual(740);
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(width);
    }
    expect(header.getBoundingClientRect().height).toBe(52);
    expect(header.scrollWidth).toBeLessThanOrEqual(header.clientWidth);
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    fail = false;
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(page.getByRole("button", { name: t("login.submit") })).toBeVisible();
  });

  it("is a sheet under 768 px: Öppna menyn, focus on the company switcher, Esc back to the toggle (I36, D54)", async () => {
    await page.viewport(767, 800);
    await renderFrame("/", []);
    const open = toggle(t("frame.open-menu"));
    await expect.element(open).toHaveAttribute("aria-expanded", "false");
    expect(document.querySelector("[data-slot=sidebar-container]")).toBeNull();
    await open.click();
    const sheet = page.getByRole("dialog", { name: t("frame.menu") });
    await expect.element(sheet).toBeVisible();
    // The modal sheet hides the page behind it from the accessibility tree, the toggle too.
    expect(document.querySelector("[data-slot=sidebar-trigger]")?.getAttribute("aria-expanded")).toBe("true");
    await expect.element(sheet.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
    await expect.element(open).toHaveFocus();
  });

  it.each(["Esc", "the scrim", "an item"])(
    "gives focus back to Öppna menyn when %s closes the sheet, also where a click gives the toggle no focus (I36, D54)",
    async (how) => {
      await page.viewport(360, 740);
      await renderFrame("/", []);
      const open = toggle(t("frame.open-menu"));
      await expect.element(open).toBeVisible();
      // Safari, and Firefox on macOS, give a button no focus when it is clicked or tapped.
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      (open.element() as HTMLElement).click();
      const sheet = page.getByRole("dialog", { name: t("frame.menu") });
      await expect.element(sheet.getByRole("button", { name: new RegExp(`^${COMPANY.name}`) })).toHaveFocus();
      if (how === "Esc") {
        await userEvent.keyboard("{Escape}");
      } else if (how === "the scrim") {
        const scrim = document.querySelector("[data-slot=sheet-overlay]");
        if (scrim === null) {
          throw new Error("The sheet has no scrim.");
        }
        await page.elementLocator(scrim).click({ position: { x: 340, y: 400 } });
      } else {
        (sheet.getByRole("link", { name: t("companies.title") }).element() as HTMLElement).click();
      }
      await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
      await expect.element(open).toHaveFocus();
    },
  );

  it("puts focus nowhere when it first shows", async () => {
    await renderFrame("/", []);
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    await expect.element(switcher()).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(document.activeElement).toBe(document.body);
  });

  it("closes the sheet when an item is chosen", async () => {
    await page.viewport(360, 740);
    const app = await renderFrame("/", []);
    await toggle(t("frame.open-menu")).click();
    await page.getByRole("dialog").getByRole("link", { name: t("companies.title") }).click();
    await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
    // The move renders in a transition, which may come after the sheet has closed.
    await expect.poll(() => app.location()).toBe("/test/own");
  });

  it("makes the sheet min(288px, 85%) wide: 288 px at 360 px, 85 % at 320 px (I36)", async () => {
    for (const [width, wanted] of [
      [360, 288],
      [320, 272],
    ] as const) {
      await page.viewport(width, 740);
      const app = await renderFrame("/", []);
      await toggle(t("frame.open-menu")).click();
      await expect.poll(() => page.getByRole("dialog").element().getBoundingClientRect().width).toBe(wanted);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      await app.shown.unmount();
    }
  });

  it("hides an entry whose permission the session lacks, and shows it to one that has it (I23)", async () => {
    const without = await renderFrame("/", []);
    await expect.element(menu().getByRole("link", { name: t("start.title") })).toBeVisible();
    expect(menu().getByRole("link", { name: USERS_LABEL }).elements()).toEqual([]);
    await without.shown.unmount();
    await renderFrame("/", ["users:read"]);
    await expect.element(menu().getByRole("link", { name: USERS_LABEL })).toBeVisible();
  });

  it("shows the you-may-not look at the address of an entry whose permission the session lacks, with no person named (I23, D44)", async () => {
    const app = await renderFrame("/test/users", ["vouchers.view"]);
    const look = page.getByRole("main");
    // The page by its entry's label, and what it needs by the permission's own label, which differs from it.
    expect(USERS_LABEL).not.toBe(t("permission.users:read"));
    await expect.element(look.getByText(t("not-allowed.page", { page: USERS_LABEL }))).toBeVisible();
    await expect.element(look.getByText(t("not-allowed.needs", { permission: t("permission.users:read") }))).toBeVisible();
    expect(look.element().querySelector("[data-look=not-allowed]")).not.toBeNull();
    expect(look.getByRole("button").elements()).toEqual([]);
    const text = look.element().textContent;
    expect(text).not.toContain(SESSION_IN_COMPANY.user.name);
    expect(text).not.toContain(SESSION_IN_COMPANY.user.email);
    expect(text).not.toMatch(/@/);
    expect(app.location()).toBe("/test/users");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(usersPage()).toBeNull();
    expect(usersReads).toEqual([]);
  });

  it("shows the page of an entry whose permission the session has", async () => {
    await renderFrame("/test/users", ["users:read"]);
    await expect.element(page.getByRole("heading", { level: 1, name: USERS_LABEL })).toBeVisible();
    await expect.element(page.getByTestId("users-page")).toBeVisible();
    expect(document.querySelector("[data-look=not-allowed]")).toBeNull();
    await expect.poll(() => usersReads).toEqual(["listUsers"]);
  });

  it("shows a group when one of its entries shows, whatever permission has the group's name (plan 2.6)", async () => {
    // Bokföring's permission "Inställningar" is vouchers.settings, which this member lacks.
    expect(t("permission.vouchers.settings")).toBe(t("menu.settings"));
    await renderFrame("/", ["vouchers.view"]);
    const group = menu().getByRole("group", { name: t("menu.settings") });
    await expect.element(group).toBeVisible();
    await expect.element(group.getByRole("link", { name: t("companies.title") })).toBeVisible();
  });

  it("keeps in a group only the entries that the session may open (plan 2.6, I23)", async () => {
    const without = await renderFrame("/", ["vouchers.view"]);
    const group = menu().getByRole("group", { name: t("menu.settings") });
    await expect.element(group.getByRole("link", { name: t("companies.title") })).toBeVisible();
    expect(group.getByRole("link").elements().map((link) => link.textContent)).toEqual([t("companies.title")]);
    await without.shown.unmount();
    await renderFrame("/", ["users:read"]);
    await expect.element(group.getByRole("link", { name: t("companies.recent") })).toBeVisible();
    expect(group.getByRole("link").elements().map((link) => link.textContent)).toEqual([t("companies.title"), t("companies.recent")]);
  });

  it.each([
    ["in the switcher", "loses", ["users:read"], []],
    ["in the switcher", "gains", [], ["users:read"]],
    ["in another tab", "loses", ["users:read"], []],
    ["in another tab", "gains", [], ["users:read"]],
  ] as const)(
    "reads the permissions again when the current company is chosen again %s, and the member who %s users:read sees it at once (plan 2.6)",
    async (where, _change, before, after) => {
      const { client, getMe, takeAnew } = rechoiceClient(before, after);
      await renderApp(client, "/test/users", { menu: TEST_MENU, pages: TEST_PAGES });
      const allowed = before.length > 0;
      if (allowed) {
        await expect.element(page.getByTestId("users-page")).toBeVisible();
      } else {
        await expect.poll(() => document.querySelector("[data-look=not-allowed]")).not.toBeNull();
      }
      const reads = getMe.mock.calls.length;
      let other: BroadcastChannel | undefined;
      if (where === "in the switcher") {
        await switcher().click();
        await page.getByRole("option", { name: new RegExp(`^${COMPANY.name}`) }).click();
      } else {
        // Another tab chose the company that this tab shows: the server took the permissions anew.
        takeAnew();
        other = new BroadcastChannel(TAB_CHANNEL);
        other.postMessage({ news: "company" });
      }
      await expect.poll(() => getMe.mock.calls.length).toBe(reads + 1);
      if (allowed) {
        await expect.poll(() => document.querySelector("[data-look=not-allowed]")).not.toBeNull();
        expect(usersPage()).toBeNull();
        expect(menu().getByRole("link", { name: USERS_LABEL }).elements()).toEqual([]);
      } else {
        await expect.element(page.getByTestId("users-page")).toBeVisible();
        expect(document.querySelector("[data-look=not-allowed]")).toBeNull();
        await expect.element(menu().getByRole("link", { name: USERS_LABEL })).toBeVisible();
      }
      other?.close();
    },
  );

  it("shows nothing of an entry that needs a permission while the permissions are read again after the current company is chosen again", async () => {
    const { client, getMe } = rechoiceClient(["users:read"], ["users:read"]);
    await renderApp(client, "/test/users", { menu: TEST_MENU, pages: TEST_PAGES });
    await expect.element(page.getByTestId("users-page")).toBeVisible();
    const me = deferred<Me>();
    getMe.mockImplementation(() => me.promise);
    await switcher().click();
    await page.getByRole("option", { name: new RegExp(`^${COMPANY.name}`) }).click();
    await expect.poll(() => usersPage()).toBeNull();
    expect(menu().getByRole("link", { name: USERS_LABEL }).elements()).toEqual([]);
    expect(document.querySelector("[data-look=not-allowed]")).toBeNull();
    me.resolve(meIn(SESSION_IN_COMPANY, ["users:read"]));
    await expect.element(page.getByTestId("users-page")).toBeVisible();
  });

  it.each(["gains focus", "becomes visible"])(
    "keeps the permissions, the menu and the page when the tab %s and its read finds the same company: no choice is known then (D41)",
    async (how) => {
      usersReads.length = 0;
      const getSession = vi.fn(() => Promise.resolve(SESSION_IN_COMPANY));
      const getMe = vi.fn(() => Promise.resolve(meIn(SESSION_IN_COMPANY, ["users:read"])));
      await renderApp(fakeClient({ getSession, getMe, getMyAppearance: () => Promise.resolve(MY_APPEARANCE) }), "/test/users", { menu: TEST_MENU, pages: TEST_PAGES });
      await expect.element(page.getByTestId("users-page")).toBeVisible();
      const shown = usersPage();
      const [reads, permissionReads] = [getSession.mock.calls.length, getMe.mock.calls.length];
      if (how === "gains focus") {
        window.dispatchEvent(new Event("focus"));
      } else {
        document.dispatchEvent(new Event("visibilitychange"));
      }
      await expect.poll(() => getSession.mock.calls.length).toBe(reads + 1);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(getMe).toHaveBeenCalledTimes(permissionReads);
      expect(usersPage()).toBe(shown);
      await expect.element(menu().getByRole("link", { name: USERS_LABEL })).toBeVisible();
    },
  );

  it("shows none of the old permissions when the current company is chosen again on the picker's page", async () => {
    const { client, getMe } = rechoiceClient(["users:read"], []);
    const app = await renderApp(client, "/", { menu: TEST_MENU, pages: TEST_PAGES });
    await expect.element(menu().getByRole("link", { name: USERS_LABEL })).toBeVisible();
    await switcher().click();
    await page.getByRole("dialog").getByRole("link", { name: t("companies.all") }).click();
    await expect.poll(() => app.location()).toBe("/companies");
    const me = deferred<Me>();
    getMe.mockImplementation(() => me.promise);
    await (await pickerRow(COMPANY.name)).click();
    await expect.poll(() => app.location()).toBe("/");
    await expect.element(menu().getByRole("link", { name: t("start.title") })).toBeVisible();
    // The new frame shows no entry of the permissions that the server took away at the choice, while it reads them.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(menu().getByRole("link", { name: USERS_LABEL }).elements()).toEqual([]);
    me.resolve(meIn(SESSION_IN_COMPANY, []));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(menu().getByRole("link", { name: USERS_LABEL }).elements()).toEqual([]);
  });

  it("puts focus nowhere when the frame next shows in the company that the switcher chose again", async () => {
    const { client } = rechoiceClient([], []);
    const app = await renderApp(client, "/", { menu: TEST_MENU, pages: TEST_PAGES });
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    // The current company, chosen again: the frame stays, and the popover gives focus back to its button.
    await switcher().click();
    await page.getByRole("option", { name: new RegExp(`^${COMPANY.name}`) }).click();
    await expect.element(switcher()).toHaveFocus();
    // The picker's page, and the same company there: a new frame, which the tab's own switch did not make.
    await switcher().click();
    await page.getByRole("dialog").getByRole("link", { name: t("companies.all") }).click();
    await expect.poll(() => app.location()).toBe("/companies");
    await (await pickerRow(COMPANY.name)).click();
    await expect.poll(() => app.location()).toBe("/");
    await expect.element(switcher()).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(document.activeElement).toBe(document.body);
  });

  it("keeps the switcher's search, count line and Alla företag on a phone held sideways, 568 x 320 px, in the sheet", async () => {
    await page.viewport(568, 320);
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION_IN_COMPANY),
      getMe: () => Promise.resolve(meIn(SESSION_IN_COMPANY, [])),
      getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
      listCompanies: (input) => Promise.resolve(companiesPage([COMPANY, ...madeUpCompanies(20)].slice(0, input?.limit ?? 100), 21)),
      listRecentCompanies: () => Promise.resolve({ companies: [choiceOf(COMPANY_B), ...madeUpCompanies(2, 50).map((one) => choiceOf(one))] }),
    });
    await renderApp(client, "/", { menu: TEST_MENU, pages: TEST_PAGES });
    await toggle(t("frame.open-menu")).click();
    await page.getByRole("dialog", { name: t("frame.menu") }).getByRole("button", { name: new RegExp(`^${COMPANY.name}`) }).click();
    const popover = page.getByRole("dialog", { name: t("companies.switch") });
    await expect.poll(() => popover.getByRole("option").elements().length).toBe(15);
    const shown = [
      popover.getByRole("combobox", { name: t("companies.search") }),
      popover.getByText(t("companies.count-search-more", { shown: 12, total: 21 })),
      popover.getByRole("link", { name: t("companies.all") }),
    ];
    for (const one of shown) {
      const box = one.element().getBoundingClientRect();
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.bottom).toBeLessThanOrEqual(320);
      expect(one.element().contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))).toBe(true);
    }
  });

  it("hides a group none of whose entries shows", async () => {
    const hidden: readonly MenuItem[] = [
      { id: "start", path: "/", label: "start.title", operation: null },
      { id: "settings", label: "menu.settings", entries: [{ id: "users", path: "/test/users", label: "permission.users:read", operation: "listUsers" }] },
    ];
    const client = fakeClient({ getSession: () => Promise.resolve(SESSION_IN_COMPANY), getMe: () => Promise.resolve(meIn(SESSION_IN_COMPANY, [])), getMyAppearance: () => Promise.resolve(MY_APPEARANCE) });
    await renderApp(client, "/", { menu: hidden });
    await expect.element(menu().getByRole("link", { name: t("start.title") })).toBeVisible();
    expect(menu().getByRole("group").elements()).toEqual([]);
  });

  it("sends an address that the menu lacks to Startsida", async () => {
    const app = await renderFrame("/no-such-page", []);
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    expect(app.location()).toBe("/");
  });

  it("shows nothing of an entry that needs a permission while the permissions load", async () => {
    usersReads.length = 0;
    const me = deferred<Me>();
    const client = fakeClient({ getSession: () => Promise.resolve(SESSION_IN_COMPANY), getMe: () => me.promise, getMyAppearance: () => Promise.resolve(MY_APPEARANCE) });
    await renderApp(client, "/test/users", { menu: TEST_MENU, pages: TEST_PAGES });
    await expect.element(page.getByRole("heading", { level: 1, name: USERS_LABEL })).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(document.querySelector("[data-look=not-allowed]")).toBeNull();
    expect(usersPage()).toBeNull();
    expect(usersReads).toEqual([]);
    me.resolve(meIn(SESSION_IN_COMPANY, []));
    await expect.poll(() => document.querySelector("[data-look=not-allowed]")).not.toBeNull();
    expect(usersPage()).toBeNull();
    expect(usersReads).toEqual([]);
  });

  it("shows the server-failed look when the permissions cannot be read, and Försök igen reads them again", async () => {
    let fail = true;
    const client = fakeClient({
      getSession: () => Promise.resolve(SESSION_IN_COMPANY),
      getMe: () => (fail ? Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))) : Promise.resolve(meIn(SESSION_IN_COMPANY, ["users:read"]))),
      getMyAppearance: () => Promise.resolve(MY_APPEARANCE),
    });
    await renderApp(client, "/", { menu: TEST_MENU });
    await expect.element(page.getByRole("alert").getByText(t("frame.me-failed"))).toBeVisible();
    fail = false;
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(menu().getByRole("link", { name: USERS_LABEL })).toBeVisible();
  });

  it("keeps the look of a failed read of the permissions while Försök igen runs, busy with its focus, and after it fails again (rules.md, section 5)", async () => {
    let me = deferred<Me>();
    const getMe = vi.fn(() => me.promise);
    await renderApp(fakeClient({ getSession: () => Promise.resolve(SESSION_IN_COMPANY), getMe, getMyAppearance: () => Promise.resolve(MY_APPEARANCE) }), "/", { menu: TEST_MENU });
    me.reject(refusal(500, "internal-error", t("problem.internal-error")));
    const look = page.getByRole("alert").filter({ hasText: t("frame.me-failed") });
    const retry = look.getByRole("button", { name: t("outside.retry") });
    await expect.element(retry).toBeVisible();
    me = deferred<Me>();
    (retry.element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(retry).toHaveAttribute("aria-busy", "true");
    await expect.element(retry).toHaveTextContent(t("outside.retry"));
    await expect.element(retry).toHaveFocus();
    expect(getMe).toHaveBeenCalledTimes(2);
    me.reject(refusal(500, "internal-error", t("problem.internal-error")));
    await expect.poll(() => retry.element().getAttribute("aria-busy")).toBeNull();
    await expect.element(look).toBeVisible();
    await expect.element(retry).toHaveFocus();
    me = deferred<Me>();
    await userEvent.keyboard("{Enter}");
    await expect.element(retry).toHaveAttribute("aria-busy", "true");
    me.resolve(meIn(SESSION_IN_COMPANY, []));
    await expect.element(look).not.toBeInTheDocument();
  });
});
