// SPDX-License-Identifier: AGPL-3.0-only

import { sv, translator } from "@nortfox/i18n";
import { Component, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { setDefaultFontSize } from "../../test/font-size.ts";
import {
  NARROW_SCREEN,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "./sidebar.tsx";

// The texts come from the catalogue, as a screen's do. A test needs some
// text, not a particular one, so each is a key whose text suits its part.
const { t } = translator("sv", sv);
const MENU = t("frame.menu");
const MAIN = t("app.name");
const CURRENT = t("permission.vouchers.view");
const GROUP = t("scope.bookkeeping");
const ENTRY = t("permission.register.chart-of-accounts");

/** The frame's parts, with the given sidebar's options. */
function Frame({ collapsible }: { readonly collapsible?: "offcanvas" | "icon" | "none" }) {
  return (
    <>
      <Sidebar label={MAIN} collapsible={collapsible} className="border-r">
        <SidebarHeader />
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupLabel>{GROUP}</SidebarGroupLabel>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton isActive render={<a href="#start" aria-current="page" />}>
                  {CURRENT}
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton size="sm">{ENTRY}</SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter />
      </Sidebar>
      <SidebarInset>
        <SidebarTrigger label={MENU} />
      </SidebarInset>
    </>
  );
}

/** An entry that closes the sheet, as a link to a page does. */
function CloseEntry() {
  const { setOpenNarrow } = useSidebar();
  return (
    <SidebarMenuButton
      onClick={() => {
        setOpenNarrow(false);
      }}
    >
      {ENTRY}
    </SidebarMenuButton>
  );
}

/** A field that shows with focus once the sheet has closed, as a page that opens with focus in its field does. */
function FieldAfterSheet() {
  const { openNarrow } = useSidebar();
  const [opened, setOpened] = useState(false);
  if (openNarrow && !opened) {
    setOpened(true);
  }
  return opened && !openNarrow ? <input aria-label={CURRENT} autoFocus /> : null;
}

/** Shows the message of an error that its children throw while they render. */
class Catch extends Component<{ readonly children: ReactNode }, { readonly message?: string }> {
  override state: { readonly message?: string } = {};

  static getDerivedStateFromError(error: Error): { readonly message: string } {
    return { message: error.message };
  }

  override render(): ReactNode {
    return this.state.message === undefined ? this.props.children : <p role="alert">{this.state.message}</p>;
  }
}

const NEVER_NARROW = "(max-width: 1px)";
const ALWAYS_NARROW = "(min-width: 1px)";

// Each test starts on a wide screen with the browser's own font size, whichever test ran before it.
beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(async () => {
  await setDefaultFontSize(16);
  await page.viewport(1280, 800);
});

describe("Sidebar", () => {
  it("is open on a wide screen, and its trigger collapses it to its icons", async () => {
    const changed = vi.fn();
    const screen = await render(
      <SidebarProvider narrowQuery={NEVER_NARROW} onOpenChange={changed} className="bg-background">
        <Frame />
      </SidebarProvider>,
    );
    const sidebar = screen.container.querySelector("[data-slot=sidebar]");
    expect(sidebar?.getAttribute("data-state")).toBe("expanded");
    expect(sidebar?.getAttribute("data-collapsible")).toBe("");
    const trigger = page.getByRole("button", { name: MENU });
    await expect.element(trigger).toHaveAttribute("aria-expanded", "true");
    await trigger.click();
    expect(sidebar?.getAttribute("data-state")).toBe("collapsed");
    expect(sidebar?.getAttribute("data-collapsible")).toBe("icon");
    await expect.element(trigger).toHaveAttribute("aria-expanded", "false");
    expect(changed).toHaveBeenLastCalledWith(false);
    const wrapper = screen.container.querySelector<HTMLElement>("[data-slot=sidebar-wrapper]");
    expect(wrapper?.style.getPropertyValue("--sidebar-width")).toBe("16rem");
    expect(wrapper?.style.getPropertyValue("--sidebar-width-icon")).toBe("3.5rem");
  });

  it("lets a group's hidden label take no pointer when the sidebar is collapsed to its icons", async () => {
    await render(
      <SidebarProvider narrowQuery={NEVER_NARROW}>
        <Frame />
      </SidebarProvider>,
    );
    const label = page.getByText(GROUP).element();
    expect(getComputedStyle(label).pointerEvents).toBe("auto");
    await page.getByRole("button", { name: MENU }).click();
    await expect.poll(() => getComputedStyle(label).pointerEvents).toBe("none");
  });

  it("marks the current entry, and renders an entry as the link it is given", async () => {
    await render(
      <SidebarProvider narrowQuery={NEVER_NARROW}>
        <Frame />
      </SidebarProvider>,
    );
    const current = page.getByRole("link", { name: CURRENT });
    await expect.element(current).toHaveAttribute("aria-current", "page");
    await expect.element(current).toHaveAttribute("data-active");
    const entry = page.getByRole("button", { name: ENTRY });
    await expect.element(entry).not.toHaveAttribute("data-active");
    await expect.element(entry).toHaveAttribute("data-size", "sm");
  });

  it("shows the focus ring of every control on an entry from the keyboard, and no ring of the sidebar's own, also where the current entry stands right under it (plan 2.15, #207)", async () => {
    await render(
      <SidebarProvider narrowQuery={NEVER_NARROW}>
        <Sidebar label={MAIN}>
          <SidebarContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton>{ENTRY}</SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton isActive>{CURRENT}</SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarContent>
        </Sidebar>
      </SidebarProvider>,
    );
    const [entry, current] = [page.getByRole("button", { name: ENTRY }), page.getByRole("button", { name: CURRENT })];
    await userEvent.tab();
    await expect.element(entry).toHaveFocus();
    const { outlineStyle, outlineWidth, outlineOffset, outlineColor, boxShadow, zIndex, position } = getComputedStyle(entry.element());
    expect([outlineStyle, outlineWidth, outlineOffset, outlineColor]).toEqual(["solid", "2px", "2px", "oklch(0.7 0 0)"]);
    expect(boxShadow).not.toMatch(/[1-9]\d*px/u);
    // The entries of this style stand edge to edge, and the ring is 4 px outside its own: it lies over the next one's fill, not under it.
    expect(current.element().getBoundingClientRect().top - entry.element().getBoundingClientRect().bottom).toBeLessThan(4);
    expect([position, Number(zIndex) > 0]).toEqual(["relative", true]);
    expect(getComputedStyle(current.element()).zIndex).toBe("auto");
  });

  it("follows the open state that the caller holds", async () => {
    const screen = await render(
      <SidebarProvider narrowQuery={NEVER_NARROW} open={false} style={{ minHeight: "10rem" }}>
        <Frame collapsible="offcanvas" />
      </SidebarProvider>,
    );
    const sidebar = screen.container.querySelector("[data-slot=sidebar]");
    expect(sidebar?.getAttribute("data-state")).toBe("collapsed");
    expect(sidebar?.getAttribute("data-collapsible")).toBe("offcanvas");
    expect(screen.container.querySelector<HTMLElement>("[data-slot=sidebar-wrapper]")?.style.minHeight).toBe("10rem");
  });

  it("can stay put", async () => {
    const screen = await render(
      <SidebarProvider>
        <Frame collapsible="none" />
      </SidebarProvider>,
    );
    expect(screen.container.querySelector("[data-slot=sidebar]")?.getAttribute("data-state")).toBeNull();
  });

  it("is a sheet over the content on a narrow screen, named for a screen reader", async () => {
    await render(
      <SidebarProvider narrowQuery={ALWAYS_NARROW}>
        <Frame />
      </SidebarProvider>,
    );
    const trigger = page.getByRole("button", { name: MENU });
    await expect.element(trigger).toHaveAttribute("aria-expanded", "false");
    await trigger.click();
    const sheet = page.getByRole("dialog", { name: MAIN });
    await expect.element(sheet).toHaveAttribute("data-mobile", "true");
    await expect.element(page.getByRole("link", { name: CURRENT })).toBeVisible();
  });

  it("names no element without a role on a wide screen, and passes its other props on in both modes", async () => {
    const wide = await render(
      <SidebarProvider narrowQuery={NEVER_NARROW}>
        <Sidebar label={MAIN} data-probe="main" />
      </SidebarProvider>,
    );
    const container = wide.container.querySelector("[data-slot=sidebar-container]");
    expect(container?.getAttribute("data-probe")).toBe("main");
    expect(wide.container.querySelector("[aria-label]")).toBeNull();
    await wide.unmount();

    await render(
      <SidebarProvider narrowQuery={ALWAYS_NARROW}>
        <Sidebar label={MAIN} data-probe="main" />
        <SidebarTrigger label={MENU} />
      </SidebarProvider>,
    );
    await page.getByRole("button", { name: MENU }).click();
    await expect.element(page.getByRole("dialog", { name: MAIN })).toHaveAttribute("data-probe", "main");
  });

  it("turns into a sheet when the screen gets narrow, and back", async () => {
    const screen = await render(
      <SidebarProvider narrowQuery="(max-width: 599px)">
        <Frame />
      </SidebarProvider>,
    );
    expect(screen.container.querySelector("[data-slot=sidebar-container]")).not.toBeNull();
    await page.viewport(500, 800);
    await expect.poll(() => screen.container.querySelector("[data-slot=sidebar-container]")).toBeNull();
    await page.viewport(1280, 800);
    await expect.poll(() => screen.container.querySelector("[data-slot=sidebar-container]")).not.toBeNull();
  });

  it("is a sheet under 768 px by default, and beside the content from 768 px (app-shell.md, D54)", async () => {
    expect(NARROW_SCREEN).toBe("(max-width: 767.98px)");
    await page.viewport(767, 800);
    const screen = await render(
      <SidebarProvider>
        <Frame />
      </SidebarProvider>,
    );
    expect(screen.container.querySelector("[data-slot=sidebar-container]")).toBeNull();
    await page.viewport(768, 800);
    await expect.poll(() => screen.container.querySelector("[data-slot=sidebar-container]")).not.toBeNull();
  });

  it("shows the sidebar from 768 px and the sheet under it with a larger default font too, since the query alone decides (app-shell.md, D54)", async () => {
    // A person who sets the browser's font to Large: 20 px, so a rem is 20 px and Tailwind's md, 48rem, is 960 px.
    await setDefaultFontSize(20);
    await page.viewport(800, 800);
    expect(matchMedia("(min-width: 48rem)").matches).toBe(false);
    const screen = await render(
      <SidebarProvider>
        <Frame />
      </SidebarProvider>,
    );
    const shown = (slot: string) => {
      const element = screen.container.querySelector(`[data-slot=${slot}]`);
      return element !== null && getComputedStyle(element).display !== "none" && element.getBoundingClientRect().width > 0;
    };
    expect(shown("sidebar")).toBe(true);
    expect(shown("sidebar-container")).toBe(true);
    expect(page.getByRole("dialog").elements()).toEqual([]);
    await page.viewport(767, 800);
    await expect.poll(() => screen.container.querySelector("[data-slot=sidebar-container]")).toBeNull();
    await page.getByRole("button", { name: MENU }).click();
    await expect.element(page.getByRole("dialog", { name: MAIN })).toBeVisible();
  });

  it("opens the sheet again only from its toggle: one left open on a narrow screen is closed when the screen widens", async () => {
    await page.viewport(700, 800);
    const screen = await render(
      <SidebarProvider>
        <Frame />
      </SidebarProvider>,
    );
    const trigger = page.getByRole("button", { name: MENU });
    await trigger.click();
    await expect.element(page.getByRole("dialog", { name: MAIN })).toBeVisible();
    await page.viewport(1000, 800);
    await expect.poll(() => screen.container.querySelector("[data-slot=sidebar-container]")).not.toBeNull();
    expect(page.getByRole("dialog").elements()).toEqual([]);
    await expect.element(trigger).toHaveAttribute("aria-expanded", "true");
    await page.viewport(700, 800);
    await expect.poll(() => screen.container.querySelector("[data-slot=sidebar-container]")).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(page.getByRole("dialog").elements()).toEqual([]);
    expect(document.activeElement?.closest("[role=dialog]") ?? null).toBeNull();
    await expect.element(trigger).toHaveAttribute("aria-expanded", "false");
    await trigger.click();
    await expect.element(page.getByRole("dialog", { name: MAIN })).toBeVisible();
  });

  it("gives focus back to the toggle that opened the sheet when Esc closes it, also when the click gave the toggle no focus", async () => {
    await render(
      <SidebarProvider narrowQuery={ALWAYS_NARROW}>
        <Frame />
      </SidebarProvider>,
    );
    const trigger = page.getByRole("button", { name: MENU });
    await expect.element(trigger).toBeVisible();
    // Safari, and Firefox on macOS, give a button no focus when it is clicked or tapped.
    (trigger.element() as HTMLElement).click();
    await expect.element(page.getByRole("dialog", { name: MAIN })).toBeVisible();
    await expect.poll(() => document.activeElement?.closest("[role=dialog]") ?? null).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
    await expect.element(trigger).toHaveFocus();
  });

  it("leaves focus on a field of the page that took it as the sheet closed", async () => {
    await render(
      <SidebarProvider narrowQuery={ALWAYS_NARROW}>
        <Sidebar label={MAIN}>
          <SidebarContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <CloseEntry />
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarContent>
        </Sidebar>
        <SidebarInset>
          <SidebarTrigger label={MENU} />
          <FieldAfterSheet />
        </SidebarInset>
      </SidebarProvider>,
    );
    await page.getByRole("button", { name: MENU }).click();
    await page.getByRole("dialog", { name: MAIN }).getByRole("button", { name: ENTRY }).click();
    await expect.poll(() => page.getByRole("dialog").elements().length).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect.element(page.getByRole("textbox", { name: CURRENT })).toHaveFocus();
  });

  it.each([
    [360, 288],
    [320, 272],
    [700, 288],
  ])("makes the sheet min(288px, 85 percent) wide, whatever width the style gives a sheet: at %i px it is %i px", async (width, wanted) => {
    await page.viewport(width, 800);
    await render(
      <SidebarProvider>
        <Frame />
      </SidebarProvider>,
    );
    await page.getByRole("button", { name: MENU }).click();
    await expect.poll(() => page.getByRole("dialog", { name: MAIN }).element().getBoundingClientRect().width).toBe(wanted);
  });

  it("needs its provider", async () => {
    const Probe = () => {
      useSidebar();
      return null;
    };
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await render(
      <Catch>
        <Probe />
      </Catch>,
    );
    await expect.element(page.getByRole("alert")).toHaveTextContent("useSidebar must be used within a SidebarProvider.");
    logged.mockRestore();
  });
});
