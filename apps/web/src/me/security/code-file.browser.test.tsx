// SPDX-License-Identifier: AGPL-3.0-only

// "Ladda ner kodfil" of the recovery code's dialog (issue #148, S5; docs/
// design/screens/profile.md, section 2): a text file that the page makes in
// its memory and hands to the browser's download, with a line that says what
// it is and the code, and no personal data. The file's address is revoked in
// the next task, and also when the view closes before that, so the page
// keeps no copy. The file as the browser saves it is e2e/recovery-code.
// spec.ts's. The code is made up.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { CODES } from "../../../test/security-cards.ts";
import { renderInLanguage } from "../../../test/texts.tsx";
import { CodeFileButton } from "./code-file.tsx";

const [CODE] = CODES;

/** What the page did with its files, in order: each file made, each link pressed and each address revoked. */
type Step =
  | { readonly step: "made"; readonly url: string; readonly file: Blob }
  | { readonly step: "pressed"; readonly href: string; readonly download: string }
  | { readonly step: "revoked"; readonly url: string };

let steps: Step[];

const did = () => steps.map(({ step }) => step);
const made = () => steps.filter((one) => one.step === "made");
const button = (name = "Ladda ner kodfil") => page.getByRole("button", { name, exact: true });
/** Presses the button without the browser's own wait after a press. */
const press = () => {
  (button().element() as HTMLElement).click();
};

beforeEach(() => {
  steps = [];
  const make = URL.createObjectURL.bind(URL);
  const revoke = URL.revokeObjectURL.bind(URL);
  vi.spyOn(URL, "createObjectURL").mockImplementation((file) => {
    const url = make(file);
    steps.push({ step: "made", url, file: file as Blob });
    return url;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
    steps.push({ step: "revoked", url });
    revoke(url);
  });
  // The browser saves nothing here: the link is only noted.
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function press(this: HTMLAnchorElement) {
    steps.push({ step: "pressed", href: this.href, download: this.download });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Ladda ner kodfil", () => {
  it.each([
    ["sv", "Ladda ner kodfil", "nortfox-aterstallningskod.txt", "Återställningskod för ett NortFox ID:"],
    ["en", "Download code file", "nortfox-recovery-code.txt", "Recovery code for a NortFox ID:"],
  ] as const)("gives the browser a text file that holds a line of what it is, and the code, and nothing more (S5): %s", async (language, name, file, says) => {
    await renderInLanguage(language, <CodeFileButton code={CODE} />);
    await userEvent.click(button(name));
    await expect.poll(did).toEqual(["made", "pressed", "revoked"]);
    const [first] = made();
    expect(first?.file.type).toBe("text/plain;charset=utf-8");
    expect(await first?.file.text()).toBe(`${says}\n${CODE}\n`);
    expect(steps[1]).toEqual({ step: "pressed", href: first?.url, download: file });
    expect(first?.url).toMatch(/^blob:/u);
  });

  it("revokes the file's address in the next task, once the browser has the link, and no link and no address stay on the page (S5)", async () => {
    await renderInLanguage("sv", <CodeFileButton code={CODE} />);
    expect(document.querySelectorAll("a")).toHaveLength(0);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    // The press does both before it returns.
    press();
    expect(did()).toEqual(["made", "pressed"]);
    // The timers that are due at once, and none that waits longer: the next task has come.
    vi.advanceTimersByTime(0);
    vi.useRealTimers();
    await expect.poll(did).toEqual(["made", "pressed", "revoked"]);
    expect(steps[2]).toEqual({ step: "revoked", url: made()[0]?.url });
    await expect.poll(() => document.querySelectorAll("a").length).toBe(0);
    expect(document.documentElement.outerHTML).not.toContain("blob:");
    expect(document.documentElement.outerHTML).not.toContain(CODE);
  });

  it("the link holds the file's address and no code, and stands beside the button, hidden, where no key and no reader meets it", async () => {
    const links: { readonly html: string; readonly inButton: boolean; readonly shows: boolean }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function look(this: HTMLAnchorElement) {
      links.push({ html: this.outerHTML, inButton: this.closest("button") !== null, shows: this.checkVisibility() });
    });
    await renderInLanguage("sv", <CodeFileButton code={CODE} />);
    press();
    await expect.poll(() => links).toHaveLength(1);
    expect(links[0]).toMatchObject({ inButton: false, shows: false });
    expect(links[0]?.html).not.toContain(CODE);
  });

  it("revokes the address when the view closes before that, as when the browser leaves the page, and only once", async () => {
    const view = await renderInLanguage("sv", <CodeFileButton code={CODE} />);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    // The press does both before it returns. A wait of vitest's would let the next task run.
    press();
    expect(did()).toEqual(["made", "pressed"]);
    await view.unmount();
    expect(did()).toEqual(["made", "pressed", "revoked"]);
    expect(vi.getTimerCount()).toBe(0);
    vi.runAllTimers();
    vi.useRealTimers();
    expect(did()).toEqual(["made", "pressed", "revoked"]);
  });

  it("makes the file anew at each press, and revokes each address", async () => {
    await renderInLanguage("sv", <CodeFileButton code={CODE} />);
    for (const count of [1, 2]) {
      press();
      await expect.poll(did).toHaveLength(3 * count);
    }
    expect(did()).toEqual(["made", "pressed", "revoked", "made", "pressed", "revoked"]);
    expect(new Set(made().map(({ url }) => url)).size).toBe(2);
  });
});
