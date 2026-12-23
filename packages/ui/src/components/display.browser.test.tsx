// SPDX-License-Identifier: AGPL-3.0-only

import { sv, translator } from "@nortfox/i18n";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { addedElements } from "../../test/added-elements.ts";
import "../theme/theme.css";
import { Alert, AlertAction, AlertDescription, AlertTitle, Badge, ScrollArea, ScrollBar, Separator, Skeleton } from "./display.tsx";
import { Initials, initialsOf } from "./initials.tsx";
import { UiProvider } from "./provider.tsx";

// The texts come from the catalogue, as a screen's do. A test needs some
// text, not a particular one, so each is a key whose text suits its part.
const { t } = translator("sv", sv);
const TITLE = t("health.unreachable");
const TEXT = t("problem.internal-error");
const ACTION = t("permission.supplier-invoices.save");
const ROLE = t("scope.users");
const ROWS = Array.from({ length: 40 }, (_, index) => `Rad ${String(index + 1)}`);

describe("Alert", () => {
  it("is read aloud with its title, its text and its action", async () => {
    await render(
      <Alert variant="destructive" className="max-w-md">
        <AlertTitle>{TITLE}</AlertTitle>
        <AlertDescription>{TEXT}</AlertDescription>
        <AlertAction>
          <button type="button">{ACTION}</button>
        </AlertAction>
      </Alert>,
    );
    const alert = page.getByRole("alert");
    await expect.element(alert).toHaveTextContent(`${TITLE}${TEXT}${ACTION}`);
    await expect.element(alert).toHaveClass("cn-alert", "cn-alert-variant-destructive", "max-w-md");
  });

  it("has the plain look by default", async () => {
    await render(<Alert>{TEXT}</Alert>);
    await expect.element(page.getByRole("alert")).toHaveClass("cn-alert-variant-default");
  });
});

describe("Badge, Separator and Skeleton", () => {
  it("show what they are", async () => {
    const screen = await render(
      <>
        <Badge variant="secondary" className="ml-2">
          {ROLE}
        </Badge>
        <Badge>{ROLE}</Badge>
        <Separator orientation="vertical" className="h-4" />
        <Separator />
        <Skeleton className="h-4 w-24" />
      </>,
    );
    const badges = screen.container.querySelectorAll("[data-slot=badge]");
    expect(badges[0]?.className).toContain("cn-badge-variant-secondary");
    expect(badges[1]?.className).toContain("cn-badge-variant-default");
    const separators = screen.container.querySelectorAll("[data-slot=separator]");
    expect(separators[0]?.getAttribute("aria-orientation")).toBe("vertical");
    expect(separators[0]?.className).toContain("h-4");
    expect(separators[1]?.getAttribute("data-orientation")).toBe("horizontal");
    const skeleton = screen.container.querySelector("[data-slot=skeleton]");
    expect(skeleton?.getAttribute("aria-hidden")).toBe("true");
    expect(skeleton?.className).toContain("animate-pulse");
  });
});

describe("ScrollArea under UiProvider", () => {
  it("puts no <style> element on the page, and theme.css hides the native scroll bar", async () => {
    const before = document.querySelectorAll("style").length;
    const screen = await render(
      <UiProvider>
        <ScrollArea className="h-32 w-48">
          {ROWS.map((row) => (
            <p key={row}>{row}</p>
          ))}
          <ScrollBar orientation="horizontal" className="h-2" />
        </ScrollArea>
      </UiProvider>,
    );
    const viewport = screen.container.querySelector<HTMLElement>("[data-slot=scroll-area-viewport]");
    expect(viewport).not.toBeNull();
    expect(document.querySelectorAll("style").length).toBe(before);
    await expect.poll(() => (viewport === null ? "" : getComputedStyle(viewport).scrollbarWidth)).toBe("none");
  });

  it("would put one there without it, so the provider is what keeps it off", async () => {
    const before = document.querySelectorAll("style").length;
    await render(
      <ScrollArea>
        <p>{TEXT}</p>
      </ScrollArea>,
    );
    await expect.poll(() => document.querySelectorAll("style").length).toBeGreaterThan(before);
    // The setup fails a test that adds a <style>, so this one takes the list of added elements itself:
    // Base UI's one <style>, and nothing else.
    const added = addedElements();
    expect(added).toHaveLength(1);
    expect(added[0]?.localName).toBe("style");
    expect(added[0]?.getAttribute("data-href")).toBe("base-ui-disable-scrollbar");
  });
});

describe("Initials", () => {
  it.each([
    ["Elin Sten Kilvant", "EK"],
    ["åsa öberg", "ÅÖ"],
    ["  Zorbex  ", "Z"],
    ["Åsa Berg", "ÅB"],
    ["", ""],
  ])("of %j are %j", (name, initials) => {
    expect(initialsOf(name)).toBe(initials);
  });

  it("are skipped by a screen reader, since the name is on the screen", async () => {
    const screen = await render(<Initials name="Elin Kilvant" size="sm" className="size-6" />);
    const avatar = screen.container.querySelector("[data-slot=avatar]");
    expect(avatar?.getAttribute("aria-hidden")).toBe("true");
    expect(avatar?.getAttribute("data-size")).toBe("sm");
    expect(avatar?.className).toContain("size-6");
    expect(avatar?.textContent).toBe("EK");
  });

  it("have the default size by default", async () => {
    const screen = await render(<Initials name="Elin Kilvant" />);
    expect(screen.container.querySelector("[data-slot=avatar]")?.getAttribute("data-size")).toBe("default");
  });

  // Firefox has Intl.Segmenter only from 125. The build's target, Firefox
  // 128 and later (deploy/README.md, The browsers), has it, but Vite's
  // default target before #169 went back to Firefox 114. The company picker
  // and the switcher show initials on the first pages after the sign-in, so
  // the module loads, and the initials are the same, in a browser older
  // than the target that lacks it.
  describe("in a browser with no Intl.Segmenter", () => {
    let putBack: (() => void) | undefined;
    afterEach(() => {
      putBack?.();
      putBack = undefined;
    });
    const takeAway = () => {
      const held = Object.getOwnPropertyDescriptor(Intl, "Segmenter");
      if (held === undefined || !Reflect.deleteProperty(Intl, "Segmenter") || "Segmenter" in Intl) {
        throw new Error("The test cannot take Intl.Segmenter away.");
      }
      putBack = () => {
        Object.defineProperty(Intl, "Segmenter", held);
      };
    };

    it.each([
      ["Elin Sten Kilvant", "EK"],
      ["åsa öberg", "ÅÖ"],
      ["Åsa Berg", "ÅB"],
      ["éva öberg", "ÉÖ"],
      ["  Zorbex  ", "Z"],
      ["", ""],
    ])("of %j are %j", (name, initials) => {
      takeAway();
      expect(initialsOf(name)).toBe(initials.normalize("NFC"));
    });

    it("loads the module", async () => {
      takeAway();
      // The query makes Vite load the module anew, here with no Intl.Segmenter (test/fresh-module.d.ts).
      const fresh: unknown = await import("./initials.tsx?fresh");
      expect(fresh).toHaveProperty("initialsOf");
      expect((fresh as { readonly initialsOf: (name: string) => string }).initialsOf("Elin Sten Kilvant")).toBe("EK");
    });
  });
});
