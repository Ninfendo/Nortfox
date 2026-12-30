// SPDX-License-Identifier: AGPL-3.0-only

// An amount that a person types (issue #13, F2, and F3's half of a field;
// plan 2.2, D48; docs/design/rules.md, section 1, Input parsing). The field
// reads the screen's number form alone, when it loses focus. While it has
// focus it holds the digits with no group sign, -1234,50 or -1234.50; when
// it does not, it shows the amount as Amount does, over an input whose value
// is the same amount, so a screen reader reads that value and the name, and
// a click or Tab opens it. A text that is no amount, or that the two forms
// would read as two amounts, stays as typed with its error under it, until
// the form gives another amount. One line stands under the field: an error,
// or else the help text. The field grows with an amount that is wider than
// it, so no digit and no minus is cut, and a click that leaves it reaches
// what it was made on, though the line under it or its own width changes. A
// click on a digit of the shown amount puts the caret there, and the
// currency's code stays in its place while a person types.
// The copies go through the browser's own clipboard, which another file's
// test must not write meanwhile (test/clipboard.ts).

import { sv, translator, type NumberForm } from "@nortfox/i18n";
import { useState } from "react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { takeClipboard } from "../test/clipboard.ts";
import { withFonts, withLook } from "../test/look.ts";
import { mouse, tap } from "../test/mouse.ts";
import { AmountField, type AmountFieldError } from "./amount-field.tsx";
import { NumberFormProvider } from "./amount.tsx";
import { Field, FieldError, FieldGroup, FieldLabel, Label } from "./components/field.tsx";

const { t } = translator("sv", sv);
const NAME = t("scope.profile");
/** A text for each error, as a screen gives them. */
const ERRORS: Readonly<Record<AmountFieldError, string>> = { "bad-format": t("scope.users"), "too-many-decimals": t("problem.email-taken"), ambiguous: t("problem.last-system-administrator") };
/** A help text of several lines in the field's 144 px, so an error of one line in its place moves what stands under it. */
const HINT = t("appearance.number-format.note");

interface Told {
  readonly value: bigint | undefined;
  readonly error: AmountFieldError | undefined;
}

interface FormProps {
  readonly form: NumberForm;
  readonly start?: bigint | undefined;
  readonly currency?: string;
  readonly allSek?: boolean;
  readonly hint?: string | undefined;
  readonly tell?: (told: Told) => void;
  /** Hears a click on the button under the field. */
  readonly send?: () => void;
}

/** A form with an amount between two buttons and a field that something is pasted into; the form keeps what the field tells it. */
function Form({ form, start, currency = "SEK", allSek = true, hint, tell, send }: FormProps) {
  const [value, setValue] = useState(start);
  const [made, setMade] = useState(0);
  return (
    <NumberFormProvider value={form}>
      <button type="button" data-testid="before" className="block size-6" />
      <Label htmlFor="amount">{NAME}</Label>
      <AmountField
        key={made}
        id="amount"
        value={value}
        currency={currency}
        allSek={allSek}
        onValueChange={(next, error) => {
          setValue(next);
          tell?.({ value: next, error });
        }}
        errorText={(code) => ERRORS[code]}
        hint={hint}
      />
      <button type="button" data-testid="after" className="block size-6" onClick={send} />
      <button
        type="button"
        data-testid="other"
        className="block size-6"
        onClick={() => {
          setValue(700n);
        }}
      />
      <button
        type="button"
        data-testid="none"
        className="block size-6"
        onClick={() => {
          setValue(undefined);
        }}
      />
      <button
        type="button"
        data-testid="new"
        className="block size-6"
        onClick={() => {
          setMade((times) => times + 1);
        }}
      />
      <textarea data-testid="paste" />
    </NumberFormProvider>
  );
}

const input = () => page.getByRole("textbox", { name: NAME });
const field = () => input().element() as HTMLInputElement;
const after = () => page.getByTestId("after");
/** The box that the field draws around the input. */
const groupOf = (one: Element) => one.closest("[data-slot=input-group]") ?? one;
const boxOf = (one: Element) => groupOf(one).getBoundingClientRect();
/** The amount that shows over the input; null while the input shows its own text. */
const shown = () => [...document.querySelectorAll("[data-slot=amount-field] [data-slot=amount]")].find((one) => getComputedStyle(one).visibility === "visible") ?? null;
const seenInput = () => getComputedStyle(field()).opacity;

/** The currency's code that stands beside the input while it shows its own text; undefined while the amount shows, with its own. */
const codeBeside = () => [...document.querySelectorAll("[data-slot=amount-field] [data-slot=amount-code]")].find((one) => getComputedStyle(one).visibility === "visible")?.textContent.trim();
/** Where the character at `at` of the shown amount stands, or of another element. */
function characterAt(at: number, of: Element | null = shown()): DOMRect {
  const texts = document.createTreeWalker(of ?? document.body, NodeFilter.SHOW_TEXT);
  let left = at;
  for (let node = texts.nextNode(); node !== null; node = texts.nextNode()) {
    const { length } = node as Text;
    if (left < length) {
      const range = document.createRange();
      range.setStart(node, left);
      range.setEnd(node, left + 1);
      return range.getBoundingClientRect();
    }
    left -= length;
  }
  throw new Error(`The amount has no character ${String(at)}.`);
}
/** Clicks in the field's box, `x` px from the window's left edge. */
async function clickAt(x: number): Promise<void> {
  const box = boxOf(field());
  await page.elementLocator(groupOf(field())).click({ position: { x: x - box.left, y: box.height / 2 } });
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** The texts of the amount 1 234 567,89 in the two number forms, and where each of its digits stands: in the shown amount, and in the text that opens. */
const DIGITS = (
  [
    ["space-comma", "1234567,89"],
    ["comma-point", "1,234,567.89"],
  ] as const
).map(([form, text]) => {
  const signs = form === "comma-point" ? "," : " ";
  const digits = Array.from(text).flatMap((character, at) => (/[0-9]/u.test(character) ? [{ at, before: Array.from(text.slice(0, at)).filter((one) => one !== signs).length }] : []));
  return [form, text, digits] as const;
});
/** What the open field has selected, or where its caret stands. */
const selected = () => [field().selectionStart, field().selectionEnd];

/** Types `text` in place of what the field holds, and leaves it. */
async function enter(text: string): Promise<void> {
  await input().fill(text);
  await after().click();
}

afterEach(async () => {
  await page.viewport(1280, 800);
});

/** What a paste gives, in both flavours. */
async function pasted(): Promise<{ readonly plain: string; readonly html: string }> {
  const area = page.getByTestId("paste").element() as HTMLTextAreaElement;
  const flavours = new Promise<{ readonly plain: string; readonly html: string }>((resolve) => {
    area.addEventListener(
      "paste",
      (event) => {
        resolve({ plain: event.clipboardData?.getData("text/plain") ?? "", html: event.clipboardData?.getData("text/html") ?? "" });
      },
      { once: true },
    );
  });
  area.focus();
  await userEvent.keyboard("{Control>}v{/Control}");
  return flavours;
}

/** Selects what `node` holds on the page, and copies it with the keys. */
async function copy(node: Node): Promise<void> {
  const range = document.createRange();
  range.selectNodeContents(node);
  getSelection()?.removeAllRanges();
  getSelection()?.addRange(range);
  await userEvent.keyboard("{Control>}c{/Control}");
}

describe("AmountField", () => {
  it.each([
    ["space-comma", "1234,5", "1234,50"],
    ["space-comma", "1234.5", "1234,50"],
    ["space-comma", "1 234,50", "1234,50"],
    ["comma-point", "1234.5", "1,234.50"],
    ["comma-point", "1,234.50", "1,234.50"],
  ] as const)("reads in %s the text %s as 1234.5 when it loses focus, and shows it as an amount (F2)", async (form, text, copied) => {
    const tell = vi.fn<(told: Told) => void>();
    await render(<Form form={form} tell={tell} />);
    await input().fill(text);
    expect(tell).not.toHaveBeenCalled();
    await after().click();
    expect(tell.mock.calls).toEqual([[{ value: 123450n, error: undefined }]]);
    await expect.poll(() => shown()?.textContent).toBe(copied);
    expect(document.querySelectorAll("[data-slot=amount] > span")).toHaveLength(form === "space-comma" ? 1 : 0);
    await expect.element(input()).not.toHaveAttribute("aria-invalid", "true");
  });

  it.each([
    ["comma-point", "SEK", "1234,5", "bad-format"],
    ["space-comma", "SEK", "1,234.50", "bad-format"],
    ["space-comma", "SEK", "1234,505", "too-many-decimals"],
    ["space-comma", "KWD", "1,234", "ambiguous"],
    ["comma-point", "KWD", "1,234", "ambiguous"],
  ] as const)("keeps in %s and %s the text %s as typed, with the error %s under it, and tells the form that it has no amount (F2)", async (form, currency, text, code) => {
    const tell = vi.fn<(told: Told) => void>();
    await render(<Form form={form} currency={currency} start={500n} tell={tell} />);
    await enter(text);
    expect(tell.mock.calls).toEqual([[{ value: undefined, error: code }]]);
    expect(field().value).toBe(text);
    expect(seenInput()).toBe("1");
    expect(shown()).toBeNull();
    await expect.element(page.getByRole("alert")).toHaveTextContent(ERRORS[code]);
    await expect.element(input()).toHaveAttribute("aria-invalid", "true");
    await expect.element(input()).toHaveAccessibleDescription(currency === "SEK" ? ERRORS[code] : `${currency} ${ERRORS[code]}`);
    // A new text is read when the field is left, not before (rules.md, section 3): the error goes then.
    await input().fill("1");
    await expect.element(page.getByRole("alert")).toHaveTextContent(ERRORS[code]);
    await after().click();
    await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
    expect(tell.mock.calls.at(-1)?.[0].error).toBeUndefined();
    await expect.poll(() => shown()?.textContent.startsWith("1")).toBe(true);
  });

  it.each([
    ["the digits while it has focus, the gap by layout when not", "space-comma", "-1234,50", "-1234,50"],
    ["in comma-point, -1234.50 while it has focus, and -1,234.50 shown and copied when not", "comma-point", "-1234.50", "-1,234.50"],
  ] as const)("%s (F2, D48)", async (_name, form, held, seen) => {
    await render(<Form form={form} start={-123450n} />);
    // Without focus: the amount shows, its name and its value are the input's, and the shown one is for the eye alone.
    await expect.element(input()).toHaveValue(held);
    await expect.element(input()).toHaveAccessibleName(NAME);
    await expect.poll(() => shown()?.textContent).toBe(seen);
    expect(shown()?.closest("[aria-hidden=true]")).not.toBeNull();
    expect(seenInput()).toBe("0");
    // The same amount, whatever the form writes between the digits.
    expect(shown()?.textContent.replaceAll(form === "comma-point" ? "," : " ", "")).toBe(held);
    await input().click();
    await expect.element(input()).toHaveFocus();
    await expect.element(input()).toHaveValue(held);
    expect(shown()).toBeNull();
    expect(seenInput()).toBe("1");
    await after().click();
    await expect.poll(() => shown()?.textContent).toBe(seen);
  });

  it.each([
    ["space-comma", "SEK", true, "1234567,89"],
    ["space-comma", "SEK", false, "1234567,89 SEK"],
    ["comma-point", "SEK", true, "1,234,567.89"],
    ["comma-point", "EUR", false, "1,234,567.89 EUR"],
  ] as const)("opens in %s and %s, all in SEK %s, with the caret on the side of the digit that was clicked, for each digit (#252)", async (form, currency, allSek, text) => {
    await render(<Form form={form} currency={currency} allSek={allSek} start={123456789n} />);
    expect(shown()?.textContent).toBe(text);
    // The digits stand still once their font has loaded.
    await document.fonts.ready;
    const placed: string[] = [];
    const wanted: string[] = [];
    /** How many of the digits and the decimal sign, which the open field holds, stand before the character. */
    let before = 0;
    for (const [at, character] of Array.from(text).entries()) {
      if (/[0-9]/u.test(character)) {
        const { left, right } = characterAt(at);
        for (const [side, x] of [["left", left + 0.5], ["middle", (left + right) / 2], ["right", right - 0.5]] as const) {
          await clickAt(x);
          await expect.element(input()).toHaveFocus();
          // The caret stands there once the press is over, and nothing is selected.
          await expect.poll(() => field().selectionStart === field().selectionEnd).toBe(true);
          const caret = (field().selectionStart ?? -1) - before;
          placed.push(`${character} ${side}: ${side === "middle" && (caret === 0 || caret === 1) ? "beside" : String(caret)}`);
          wanted.push(`${character} ${side}: ${{ left: "0", middle: "beside", right: "1" }[side]}`);
          field().blur();
          await expect.poll(() => shown()?.textContent).toBe(text);
        }
      }
      before += character === (form === "comma-point" ? "," : " ") ? 0 : 1;
    }
    expect(wanted).toHaveLength(9 * 3);
    expect(placed).toEqual(wanted);
  });

  it("puts the caret by a click also where the text was selected whole when the field was left, as Tab selects it", async () => {
    await render(<Form form="space-comma" start={123456789n} />);
    (page.getByTestId("before").element() as HTMLElement).focus();
    await userEvent.keyboard("{Tab}");
    await expect.element(input()).toHaveFocus();
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, "1234567,89".length]);
    await userEvent.keyboard("{Tab}");
    await expect.poll(() => shown()?.textContent).toBe("1234567,89");
    await clickAt(characterAt(0).right - 0.5);
    await expect.element(input()).toHaveFocus();
    await expect.poll(() => [field().selectionStart, field().selectionEnd]).toEqual([1, 1]);
  });

  it.each([
    ["space-comma", "1234567,89"],
    ["comma-point", "1,234,567.89"],
  ] as const)("puts the caret on the side of the digit that was clicked in %s also by the click that brings the window back to the field, whose focus comes before the press (#252)", async (form, text) => {
    await render(<Form form={form} start={123456789n} />);
    await document.fonts.ready;
    await input().click();
    const placed: number[] = [];
    const wanted: number[] = [];
    let before = 0;
    for (const [at, character] of Array.from(text).entries()) {
      if (/[0-9]/u.test(character)) {
        // Another window takes the focus, and the field stays the page's active element.
        field().dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
        await expect.poll(() => shown()?.textContent).toBe(text);
        expect(document.activeElement).toBe(field());
        // The browser gives the focus back right before it tells of the press.
        window.addEventListener(
          "mousedown",
          () => {
            field().dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
          },
          { capture: true, once: true },
        );
        await clickAt(characterAt(at).right - 0.5);
        expect(shown()).toBeNull();
        await new Promise((resolve) => setTimeout(resolve));
        placed.push(field().selectionStart ?? -1);
        wanted.push(before + 1);
      }
      before += character === (form === "comma-point" ? "," : " ") ? 0 : 1;
    }
    expect(wanted).toHaveLength(9);
    expect(placed).toEqual(wanted);
  });

  it.each(DIGITS.flatMap(([form, text, digits]) => [30, 130, 300].map((ms) => [form, ms, { text, digits }] as const)))(
    "puts the caret after the digit that a finger taps at its right edge in %s, also by the tap that brings the window back to the field, whose focus comes as the finger lands, %i ms before the mouse's press that the browser makes of it (#252)",
    async (form, ms, { text, digits }) => {
      await render(<Form form={form} start={123456789n} />);
      await document.fonts.ready;
      field().focus();
      const box = boxOf(field());
      const placed: (number | null)[][] = [];
      // The digits before a gap or a comma, which the open field does not have.
      const last = digits.filter((_digit, index) => index % 3 === 0 && index < 7);
      for (const { at } of last) {
        // A tap soon after another is the second half of a double tap, which selects.
        await wait(500);
        // Another window takes the focus, and the field stays the page's active element.
        field().dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
        await expect.poll(() => shown()?.textContent).toBe(text);
        window.addEventListener(
          "pointerdown",
          () => {
            field().dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
          },
          { capture: true, once: true },
        );
        await tap(characterAt(at).right - 1, box.top + box.height / 2, ms);
        await wait(20);
        placed.push(selected());
      }
      expect(placed).toEqual([1, 4, 7].map((caret) => [caret, caret]));
    },
  );

  it.each([
    ["the window's return opened a while ago, as with a key", 300, ["pointerdown", "mousedown", "mouseup"]],
    ["the window's return opened a while ago, when an assistive tool makes the press, with no pointer", 300, ["mousedown", "mouseup"]],
    ["the window's return opened a while ago, when an assistive tool makes the press, with no pointer, after a click before the return", 300, ["mousedown", "mouseup"]],
    ["something else than the window's return opened just before", 0, ["pointerdown", "mousedown", "mouseup"]],
  ] as const)("leaves the caret to the browser in a press on a field that %s (#252)", async (opened, after, press) => {
    await render(<Form form="space-comma" start={123456789n} />);
    if (opened.endsWith("after a click before the return")) {
      await input().click();
    }
    field().focus();
    if (after > 0) {
      field().dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
      await expect.poll(shown).not.toBeNull();
      field().dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    }
    await new Promise((resolve) => setTimeout(resolve, after));
    expect(shown()).toBeNull();
    const put = vi.spyOn(HTMLInputElement.prototype, "setSelectionRange");
    onTestFinished(() => {
      put.mockRestore();
    });
    for (const part of press) {
      field().dispatchEvent(new PointerEvent(part, { bubbles: true, clientX: boxOf(field()).right - 40 }));
    }
    await wait(50);
    expect(put).not.toHaveBeenCalled();
  });

  it("selects what a press drags over from the closed field too, as any field does", async () => {
    await render(<Form form="space-comma" start={123456789n} />);
    const box = boxOf(field());
    const y = box.height / 2;
    await userEvent.dragAndDrop(page.elementLocator(groupOf(field())), page.elementLocator(groupOf(field())), {
      sourcePosition: { x: characterAt("1234".length).left - box.left, y },
      targetPosition: { x: characterAt("1234567,8".length).right - box.left, y },
    });
    await expect.element(input()).toHaveFocus();
    const { selectionStart, selectionEnd, value } = field();
    expect(selectionEnd).toBe(value.length);
    expect(value.slice(selectionStart ?? 0)).toMatch(/^4?567,89$/u);
  });

  it.each(DIGITS.flatMap(([form, text]) => [0, 80].map((pause) => [form, pause, text] as const)))(
    "selects the digits that a press on the closed field drags over in %s, also when it begins on the right part of a digit, %i ms before the mouse moves (#252)",
    async (form, pause, text) => {
      await render(<Form form={form} start={123456789n} />);
      await document.fonts.ready;
      const { top, height } = boxOf(field());
      const y = top + height / 2;
      const seen: string[] = [];
      const wanted: string[] = [];
      for (const [digit, share] of [["1", 0.8], ["1", 1], ["2", 0.6], ["2", 0.8], ["3", 0.8], ["4", 0.8]] as const) {
        const { left, width } = characterAt(text.indexOf(digit));
        const to = characterAt(text.indexOf("7")).right - 0.5;
        // A whole pixel, as a mouse gives one: between two, Chromium selects nothing where a digit's halves meet, in a plain input too.
        const from = Math.floor(left + width * share);
        await mouse("down", from, y);
        await wait(pause);
        for (const part of [0.3, 0.7, 1]) {
          await mouse("move", from + (to - from) * part, y);
        }
        await mouse("up", to, y);
        await wait(20);
        seen.push(field().value.slice(field().selectionStart ?? 0, field().selectionEnd ?? 0));
        wanted.push("1234567".slice("1234567".indexOf(digit)));
        // The next press begins on no selected text, which the browser would drag.
        field().setSelectionRange(0, 0);
        field().blur();
        await expect.poll(() => shown()?.textContent).toBe(text);
      }
      expect(seen).toEqual(wanted);
    },
  );

  it("gives the amount that the person meant when they drag over digits of the closed field and type (#252)", async () => {
    const tell = vi.fn();
    await render(<Form form="space-comma" start={123456789n} tell={tell} />);
    await document.fonts.ready;
    const { top, height } = boxOf(field());
    const y = top + height / 2;
    const to = characterAt(6).right - 0.5;
    const { left, width } = characterAt(1);
    await mouse("down", Math.floor(left + width * 0.8), y);
    await wait(80);
    await mouse("move", to - 20, y);
    await mouse("move", to, y);
    await mouse("up", to, y);
    await wait(20);
    await userEvent.keyboard("5");
    expect(field().value).toBe("15,89");
    await after().click();
    expect(tell).toHaveBeenLastCalledWith({ value: 1589n, error: undefined });
  });

  it.each(DIGITS.flatMap(([form, text, digits]) => ([["to the side", -1, 0], ["down", 0, 1], ["nowhere", 0, 0]] as const).map(([way, x, y]) => [form, way, { text, digits, x, y }] as const)))(
    "puts the caret after the digit that was clicked at its right edge in %s, when the mouse moves %s before the release (#252)",
    async (form, _way, { text, digits, x, y }) => {
      await render(<Form form={form} start={123456789n} />);
      await document.fonts.ready;
      const box = boxOf(field());
      const placed: (number | null)[][] = [];
      for (const { at } of digits) {
        const from = characterAt(at).right - 1;
        const middle = box.top + box.height / 2;
        await mouse("down", from, middle);
        await wait(50);
        await mouse("move", from + x, middle + y);
        await mouse("up", from + x, middle + y);
        await wait(20);
        placed.push(selected());
        field().blur();
        await expect.poll(() => shown()?.textContent).toBe(text);
      }
      expect(placed).toEqual(digits.map(({ before }) => [before + 1, before + 1]));
    },
  );

  it("selects the whole number by a double-click on the closed field, as any field does (#252)", async () => {
    await render(<Form form="space-comma" start={123456789n} />);
    await document.fonts.ready;
    await page.elementLocator(groupOf(field())).dblClick({ position: { x: characterAt(1).right - 1 - boxOf(field()).left, y: boxOf(field()).height / 2 } });
    await wait(50);
    expect(selected()).toEqual([0, field().value.length]);
  });

  it.each([
    ["never came up, as when the press opened a menu", ["mousedown"]],
    ["came up right before it", ["mousedown", "mouseup"]],
  ])("leaves the caret alone once the next press has begun, when the mouse %s (#252)", async (_when, press) => {
    await render(<Form form="space-comma" start={123456789n} />);
    const put = vi.spyOn(HTMLInputElement.prototype, "setSelectionRange");
    onTestFinished(() => {
      put.mockRestore();
    });
    const clientX = characterAt(0).right - 1;
    for (const part of press) {
      field().dispatchEvent(new MouseEvent(part, { bubbles: true, clientX }));
    }
    for (const part of ["mousedown", "mouseup"]) {
      after().element().dispatchEvent(new MouseEvent(part, { bubbles: true, clientX }));
    }
    await wait(50);
    expect(put).not.toHaveBeenCalled();
  });

  it("selects up to a click with Shift on the closed field, as any field does (#252)", async () => {
    await render(<Form form="space-comma" start={123456789n} />);
    await document.fonts.ready;
    field().focus();
    field().setSelectionRange(1, 1);
    field().blur();
    await expect.poll(shown).not.toBeNull();
    const box = boxOf(field());
    const place = [Math.floor(characterAt(6).right - 1), box.top + box.height / 2] as const;
    await mouse("down", ...place, "Shift");
    await mouse("up", ...place, "Shift");
    await wait(50);
    expect(selected()).toEqual([1, 7]);
  });

  it("takes only the first press after the window's return as the one that brought it back, so a double-click there selects too (#252)", async () => {
    await render(<Form form="space-comma" start={123456789n} />);
    field().focus();
    field().dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    await expect.poll(shown).not.toBeNull();
    const put = vi.spyOn(HTMLInputElement.prototype, "setSelectionRange");
    onTestFinished(() => {
      put.mockRestore();
    });
    const clientX = characterAt(0).right - 1;
    field().dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    for (const pause of [10, 50]) {
      for (const part of ["mousedown", "mouseup"]) {
        field().dispatchEvent(new MouseEvent(part, { bubbles: true, clientX }));
      }
      await wait(pause);
      expect(put.mock.calls).toEqual([[1, 1]]);
    }
  });

  it("opens with a click on the shown amount and with Tab, and is one Tab stop between what stands before and after it", async () => {
    await render(<Form form="space-comma" start={123450n} />);
    const box = shown()?.getBoundingClientRect();
    expect(document.elementFromPoint((box?.left ?? 0) + 4, (box?.top ?? 0) + 4)).toBe(field());
    (page.getByTestId("before").element() as HTMLElement).focus();
    await userEvent.keyboard("{Tab}");
    await expect.element(input()).toHaveFocus();
    expect(shown()).toBeNull();
    await userEvent.keyboard("{Tab}");
    await expect.element(after()).toHaveFocus();
    await expect.poll(() => shown()?.textContent).toBe("1234,50");
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    await expect.element(input()).toHaveFocus();
  });

  it("leaves an amount that nobody typed over as it is, also one whose own text the two forms read as two amounts", async () => {
    const tell = vi.fn<(told: Told) => void>();
    await render(<Form form="space-comma" currency="KWD" start={1234n} tell={tell} />);
    await input().click();
    await expect.element(input()).toHaveValue("1,234");
    await after().click();
    // With a character typed and taken away again, it is the same amount too.
    await input().click();
    await userEvent.keyboard("{End}5{Backspace}");
    await expect.element(input()).toHaveValue("1,234");
    await after().click();
    expect(tell).not.toHaveBeenCalled();
    await expect.poll(() => shown()?.textContent).toBe("1,234 KWD");
  });

  it("takes an empty text, or one of spaces, as no amount", async () => {
    const tell = vi.fn<(told: Told) => void>();
    await render(<Form form="space-comma" start={123450n} tell={tell} />);
    await enter(" ");
    expect(tell.mock.calls).toEqual([[{ value: undefined, error: undefined }]]);
    expect(field().value).toBe("");
    expect(shown()).toBeNull();
    await expect.element(input()).not.toHaveAttribute("aria-invalid", "true");
    // A text that was none, emptied: the form hears that the error is gone.
    await enter("abc");
    await enter("");
    expect(tell.mock.calls.slice(1)).toEqual([[{ value: undefined, error: "bad-format" }], [{ value: undefined, error: undefined }]]);
    await expect.element(input()).not.toHaveAttribute("aria-invalid", "true");
  });

  it("reads the text on Enter too, so a form that Enter sends has the amount, and keeps focus", async () => {
    const tell = vi.fn<(told: Told) => void>();
    await render(<Form form="space-comma" tell={tell} />);
    await input().fill("1234,5");
    await userEvent.keyboard("{Enter}");
    expect(tell.mock.calls).toEqual([[{ value: 123450n, error: undefined }]]);
    await expect.element(input()).toHaveFocus();
    await expect.element(input()).toHaveValue("1234,50");
  });

  it("writes a shown amount anew at once when the form changes, and keeps a text with its error until it is read again (F2)", async () => {
    const screen = await render(<Form form="space-comma" start={-123450n} />);
    await screen.rerender(<Form form="comma-point" />);
    await expect.poll(() => shown()?.textContent).toBe("-1,234.50");
    await expect.element(input()).toHaveValue("-1234.50");
    await enter("1234,5");
    await expect.element(page.getByRole("alert")).toBeVisible();
    await screen.rerender(<Form form="space-comma" />);
    expect(field().value).toBe("1234,5");
    await expect.element(page.getByRole("alert")).toBeVisible();
    await input().click();
    await after().click();
    await expect.poll(() => shown()?.textContent).toBe("1234,50");
    await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
  });

  it("shows an amount that the form sets itself in place of a text that is no amount", async () => {
    await render(<Form form="space-comma" />);
    await enter("abc");
    await expect.element(page.getByRole("alert")).toBeVisible();
    await page.getByTestId("other").click();
    await expect.poll(() => shown()?.textContent).toBe("7,00");
    await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
    // The old text is gone for good: emptied by the form, the field is empty.
    await page.getByTestId("none").click();
    expect(shown()).toBeNull();
    expect(field().value).toBe("");
    await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps a text that is no amount while the form has no amount, and is empty with a new key", async () => {
    await render(<Form form="space-comma" />);
    await enter("abc");
    await page.getByTestId("none").click();
    expect(field().value).toBe("abc");
    await page.getByTestId("new").click();
    expect(field().value).toBe("");
    await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
  });

  it("says the currency's code to a screen reader too, before the error, and SEK not where everything is SEK", async () => {
    const screen = await render(<Form form="space-comma" currency="EUR" start={123450n} />);
    await expect.poll(() => shown()?.textContent).toBe("1234,50 EUR");
    await expect.element(input()).toHaveValue("1234,50");
    await expect.element(input()).toHaveAccessibleDescription("EUR");
    await enter("abc");
    await expect.element(input()).toHaveAccessibleDescription(`EUR ${ERRORS["bad-format"]}`);
    await screen.unmount();
    const own = await render(<Form form="space-comma" start={123450n} />);
    await expect.element(input()).not.toHaveAttribute("aria-describedby");
    await own.rerender(<Form form="space-comma" allSek={false} />);
    await expect.poll(() => shown()?.textContent).toBe("1234,50 SEK");
    await expect.element(input()).toHaveAccessibleDescription("SEK");
  });

  it.each([
    ["goes, once the text is an amount", undefined, "abc", "100", "100,00", false],
    ["comes, since the text is no amount", undefined, "1", "abc", "abc", true],
    ["gives its place back to the help text", HINT, "abc", "100", "100,00", false],
    ["takes the help text's place", HINT, "1", "abc", "abc", true],
  ] as const)("lets the button under it have the click that leaves the field when the error %s", async (_name, hint, first, second, held, fails) => {
    const heard: string[] = [];
    await render(
      <Form
        form="space-comma"
        hint={hint}
        tell={({ value, error }) => {
          heard.push(value === undefined ? String(error) : String(value));
        }}
        send={() => {
          heard.push("sent");
        }}
      />,
    );
    await input().fill(first);
    await userEvent.keyboard("{Tab}");
    await input().fill(second);
    heard.length = 0;
    await after().click();
    // The form has the amount, or hears that there is none, before the button does its work.
    expect(heard).toEqual([fails ? "bad-format" : "10000", "sent"]);
    await expect.poll(() => page.getByRole("alert").elements().length).toBe(fails ? 1 : 0);
    expect(field().value).toBe(held);
    // One line stands under the field, and says what describes it: the error, or else the help text (rules.md, section 3).
    const said = fails ? ERRORS["bad-format"] : (hint ?? "");
    await expect.element(input()).toHaveAccessibleDescription(said);
    expect(page.getByText(HINT).elements()).toHaveLength(said === HINT ? 1 : 0);
  });

  it("stands as wide as it was until the mouse is up, so the button beside it has the click that leaves the field, though the amount needs a wider box", async () => {
    const send = vi.fn<() => void>();
    /** An amount in EUR with a button after it, on one line. */
    function Row() {
      const [value, setValue] = useState<bigint>();
      return (
        <NumberFormProvider value="space-comma">
          <div className="flex gap-2">
            <AmountField aria-label={NAME} value={value} currency="EUR" onValueChange={setValue} errorText={(code) => ERRORS[code]} />
            <button type="button" data-testid="beside" className="h-8 w-20" onClick={send} />
          </div>
        </NumberFormProvider>
      );
    }
    await render(<Row />);
    await input().fill("-12345678901");
    expect(boxOf(field()).width).toBe(144);
    // Near its left edge, which the wider box covers once the mouse is up.
    await page.getByTestId("beside").click({ position: { x: 8, y: 8 } });
    expect(send).toHaveBeenCalledTimes(1);
    await expect.poll(() => shown()?.textContent).toBe("-12345678901,00 EUR");
    expect(boxOf(field()).width).toBeGreaterThan(144 + 8 + 8);
  });

  it.each([
    ["space-comma", "EUR", "1234967,89 EUR"],
    ["space-comma", "SEK", "1234967,89 SEK"],
    ["comma-point", "EUR", "1,234,967.89 EUR"],
  ] as const)("opens in %s and %s with the caret where the click was on the shown amount, so a correction changes the digit that the person saw", async (form, currency, corrected) => {
    await render(<Form form={form} currency={currency} allSek={false} start={123456789n} />);
    const { right } = characterAt(shown()?.textContent.indexOf("5") ?? 0);
    await clickAt(right);
    await expect.element(input()).toHaveFocus();
    await userEvent.keyboard("{Backspace}9{Tab}");
    await expect.poll(() => shown()?.textContent).toBe(corrected);
  });

  it("keeps the currency's code in sight while a person types, and takes a click on it as one at the end of the text", async () => {
    const tell = vi.fn<(told: Told) => void>();
    await render(<Form form="space-comma" currency="EUR" start={123450n} tell={tell} />);
    expect(codeBeside()).toBeUndefined();
    const { left, width, top } = characterAt("1234,50 EUR".indexOf("U"));
    await clickAt(left + width / 2);
    await expect.element(input()).toHaveFocus();
    expect([field().selectionStart, field().selectionEnd]).toEqual([7, 7]);
    expect(codeBeside()).toBe("EUR");
    // It stands where the shown amount has it.
    const beside = characterAt(" EUR".indexOf("U"), document.querySelector("[data-slot=amount-code]"));
    expect(beside.left).toBeCloseTo(left, 0);
    expect(beside.top).toBeCloseTo(top, 0);
    // The focus ring is the input's, so it goes around the code too: the input fills the box, inside its border of 1 px.
    const [box, own] = [boxOf(field()), field().getBoundingClientRect()];
    expect([own.left - box.left, box.right - own.right, own.top - box.top, box.bottom - own.bottom]).toEqual([1, 1, 1, 1]);
    // A click there while the field has focus leaves it so: the text is not read.
    await userEvent.keyboard("{Home}5");
    await clickAt(left + width / 2);
    await expect.element(input()).toHaveFocus();
    expect(field().selectionStart).toBe("51234,50".length);
    expect(tell).not.toHaveBeenCalled();
    // A text that is no amount has the code beside it too, without focus.
    await enter("abc");
    expect(codeBeside()).toBe("EUR");
    await enter("");
    await expect.poll(codeBeside).toBeUndefined();
  });

  it.each(["its own prop", "a disabled fieldset"] as const)("shows its amount once, dimmed, and takes no focus, when it is disabled by %s", async (by) => {
    const disabled = (is: boolean, value: bigint | undefined) => (
      <NumberFormProvider value="space-comma">
        <button type="button" data-testid="before" className="block size-6" />
        <fieldset disabled={is && by === "a disabled fieldset"}>
          <AmountField aria-label={NAME} disabled={is && by === "its own prop"} value={value} currency="EUR" onValueChange={() => undefined} errorText={(code) => ERRORS[code]} />
        </fieldset>
      </NumberFormProvider>
    );
    const { rerender } = await render(disabled(true, 123450n));
    await expect.element(input()).toBeDisabled();
    expect(shown()?.textContent).toBe("1234,50 EUR");
    expect(seenInput()).toBe("0");
    expect(codeBeside()).toBeUndefined();
    await expect.poll(() => getComputedStyle(groupOf(field())).opacity).toBe("0.5");
    // A click on it, on the code too, is one on the page, as with any field that is disabled.
    (page.getByTestId("before").element() as HTMLElement).focus();
    await clickAt(characterAt("1234,50 EUR".indexOf("U")).left);
    expect(document.activeElement).toBe(document.body);
    // A text that is no amount is dimmed once too.
    await rerender(disabled(false, undefined));
    await input().fill("abc");
    await userEvent.keyboard("{Tab}");
    await rerender(disabled(true, undefined));
    expect(field().value).toBe("abc");
    expect(seenInput()).toBe("1");
    await expect.poll(() => getComputedStyle(groupOf(field())).opacity).toBe("0.5");
  });

  it("shows its amount when the form disables it while it has focus, and again when it can be used", async () => {
    const usable = (is: boolean) => (
      <NumberFormProvider value="space-comma">
        <AmountField aria-label={NAME} disabled={!is} value={123450n} currency="SEK" allSek onValueChange={() => undefined} errorText={(code) => ERRORS[code]} />
      </NumberFormProvider>
    );
    const { rerender } = await render(usable(true));
    await input().click();
    expect(shown()).toBeNull();
    await rerender(usable(false));
    await expect.poll(() => shown()?.textContent).toBe("1234,50");
    await rerender(usable(true));
    expect(shown()?.textContent).toBe("1234,50");
    await input().click();
    expect(shown()).toBeNull();
  });

  it("shows the error once the mouse is up, once a drag has ended, or once a menu has opened", async () => {
    await render(<Form form="space-comma" />);
    for (const end of ["mouseup", "dragend", "contextmenu"]) {
      await input().fill("abc");
      window.dispatchEvent(new MouseEvent("mousedown"));
      (after().element() as HTMLElement).focus();
      // The input says at once that its text is none; the line under it waits.
      await expect.element(input()).toHaveAttribute("aria-invalid", "true");
      expect(page.getByRole("alert").elements()).toEqual([]);
      window.dispatchEvent(new MouseEvent(end));
      await expect.element(page.getByRole("alert")).toHaveTextContent(ERRORS["bad-format"]);
      await enter("");
      await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
    }
  });

  it("shows the text that was typed while the mouse is down, and its amount after, never the amount before it", async () => {
    const tell = vi.fn<(told: Told) => void>();
    await render(<Form form="space-comma" start={123450n} tell={tell} />);
    await input().fill("99");
    window.dispatchEvent(new MouseEvent("mousedown"));
    (after().element() as HTMLElement).focus();
    await expect.poll(() => tell.mock.calls).toEqual([[{ value: 9900n, error: undefined }]]);
    await expect.element(input()).toHaveValue("99,00");
    expect([seenInput(), shown()]).toEqual(["1", null]);
    window.dispatchEvent(new MouseEvent("mouseup"));
    await expect.poll(() => shown()?.textContent).toBe("99,00");
    expect(seenInput()).toBe("0");
  });

  it.each([
    [360, "EUR", -1234567890n],
    [360, "EUR", -9223372036854775808n],
    [360, "SEK", -12345678901n],
    [1280, "EUR", -1234567890n],
  ])("grows with an amount that is wider than it, so its minus shows: at %i px, in %s, %s", async (width, currency, minor) => {
    await page.viewport(width, 740);
    await render(<Form form="space-comma" currency={currency} start={minor} />);
    const amount = () => shown()?.getBoundingClientRect();
    const box = boxOf(field());
    expect(amount()?.left).toBeGreaterThanOrEqual(box.left);
    expect(amount()?.right).toBeLessThanOrEqual(box.right);
    expect(box.width).toBeGreaterThan(144);
    expect([box.left >= 0, box.right <= width]).toEqual([true, true]);
    // The field stands still when it opens and closes.
    await input().click();
    expect(shown()).toBeNull();
    expect(boxOf(field()).width).toBe(box.width);
    expect(field().scrollWidth).toBeLessThanOrEqual(field().clientWidth);
    await after().click();
    expect(boxOf(field()).width).toBe(box.width);
  });

  it("draws its box around the whole amount also where the screen gives it a width that is too small", async () => {
    await render(
      <NumberFormProvider value="space-comma">
        <div className="ml-40 w-36">
          <AmountField aria-label={NAME} value={-1234567890n} currency="EUR" onValueChange={() => undefined} errorText={(code) => ERRORS[code]} className="w-full" />
        </div>
      </NumberFormProvider>,
    );
    expect(shown()?.getBoundingClientRect().left).toBeGreaterThanOrEqual(boxOf(field()).left);
    expect(shown()?.getBoundingClientRect().right).toBeLessThanOrEqual(boxOf(field()).right);
  });

  it("stands clear of the field beside it, whose amount is wider than 144 px too", async () => {
    await page.viewport(1280, 800);
    await render(
      <NumberFormProvider value="space-comma">
        <div className="flex gap-2">
          {[987654321n, -1234567890n].map((minor) => (
            <AmountField key={String(minor)} aria-label={NAME} value={minor} currency="EUR" onValueChange={() => undefined} errorText={(code) => ERRORS[code]} />
          ))}
        </div>
      </NumberFormProvider>,
    );
    const [first, second] = [...document.querySelectorAll("[data-slot=amount]")].map((one) => ({ amount: one.getBoundingClientRect(), box: boxOf(one) }));
    expect(second?.box.left).toBeGreaterThanOrEqual((first?.box.right ?? 0) + 8);
    expect(second?.amount.left).toBeGreaterThanOrEqual(second?.box.left ?? Number.NaN);
  });

  it("is 144 px wide with its digits at the right, the shown ones where the typed ones stand", async () => {
    await render(<Form form="comma-point" start={100n} />);
    const width = () => field().closest("[data-slot=amount-field]")?.getBoundingClientRect().width;
    expect(width()).toBe(144);
    expect(getComputedStyle(field()).textAlign).toBe("right");
    const box = shown()?.getBoundingClientRect();
    const own = field().getBoundingClientRect();
    expect(own.right - (box?.right ?? 0)).toBeCloseTo(Number.parseFloat(getComputedStyle(field()).paddingRight), 0);
    expect(((box?.top ?? 0) + (box?.bottom ?? 0)) / 2).toBeCloseTo((own.top + own.bottom) / 2, 0);
    expect(getComputedStyle(shown() ?? document.body).font).toBe(getComputedStyle(field()).font);
    // An error wraps under the field, and an empty field is as wide.
    await enter("1.2345");
    await expect.element(page.getByRole("alert")).toHaveTextContent(ERRORS["too-many-decimals"]);
    expect(page.getByRole("alert").element().scrollWidth).toBeLessThanOrEqual(144);
    expect(width()).toBe(144);
    await enter("");
    await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
    expect(width()).toBe(144);
  });

  it("is 144 px wide inside a Field too, whose other parts take the form's width, and grows with its amount there", async () => {
    const inField = (minor: bigint) => (
      <NumberFormProvider value="space-comma">
        <div className="w-[640px]">
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="amount">{NAME}</FieldLabel>
              <AmountField id="amount" value={minor} currency="EUR" onValueChange={() => undefined} errorText={(code) => ERRORS[code]} />
            </Field>
          </FieldGroup>
        </div>
      </NumberFormProvider>
    );
    const { rerender } = await render(inField(100n));
    const width = () => field().closest("[data-slot=amount-field]")?.getBoundingClientRect().width;
    expect([width(), boxOf(field()).width]).toEqual([144, 144]);
    expect(document.querySelector("[data-slot=field-label]")?.getBoundingClientRect().width).toBe(640);
    await rerender(inField(-1234567890n));
    expect(width()).toBeGreaterThan(144);
    expect(shown()?.getBoundingClientRect().left).toBeGreaterThanOrEqual(boxOf(field()).left);
  });

  it("takes the screen's own error of an amount that reads well, such as the server's refusal: aria-invalid, the error's border and the text that it is described by (rules.md, section 3)", async () => {
    const refused = (invalid: boolean, value: bigint | undefined) => (
      <NumberFormProvider value="space-comma">
        <AmountField aria-label={NAME} aria-invalid={invalid} aria-describedby="refusal" value={value} currency="SEK" allSek onValueChange={() => undefined} errorText={(code) => ERRORS[code]} />
        <FieldError id="refusal">{ERRORS.ambiguous}</FieldError>
      </NumberFormProvider>
    );
    const border = () => getComputedStyle(field().closest("[data-slot=input-group]") ?? field()).borderTopColor;
    const { rerender } = await render(refused(false, -123450n));
    await expect.element(input()).not.toHaveAttribute("aria-invalid", "true");
    const well = border();
    await rerender(refused(true, -123450n));
    await expect.element(input()).toHaveAttribute("aria-invalid", "true");
    await expect.element(input()).toHaveAccessibleDescription(ERRORS.ambiguous);
    await expect.poll(border).not.toBe(well);
    // The amount shows, and is not the field's own error.
    expect(shown()?.textContent).toBe("-1234,50");
    expect(page.getByRole("alert").elements()).toHaveLength(1);
    // A text that is no amount is wrong, also where the screen has nothing against it.
    await rerender(refused(false, undefined));
    await expect.element(input()).not.toHaveAttribute("aria-invalid", "true");
    await input().fill("tolv");
    await userEvent.keyboard("{Tab}");
    await expect.element(input()).toHaveAttribute("aria-invalid", "true");
    expect(page.getByRole("alert").elements()).toHaveLength(2);
  });

  it("shows the screen's own error of an amount that reads well in the help text's place, after its own error, and marks the input", async () => {
    const said = (error: string | undefined, value: bigint | undefined) => (
      <NumberFormProvider value="space-comma">
        <AmountField aria-label={NAME} value={value} currency="SEK" allSek onValueChange={() => undefined} errorText={(code) => ERRORS[code]} hint={HINT} error={error} />
      </NumberFormProvider>
    );
    const { rerender } = await render(said(undefined, -123450n));
    await expect.element(input()).toHaveAccessibleDescription(HINT);
    await expect.element(input()).not.toHaveAttribute("aria-invalid", "true");
    expect(page.getByRole("alert").elements()).toEqual([]);
    await rerender(said(ERRORS.ambiguous, -123450n));
    await expect.element(page.getByRole("alert")).toHaveTextContent(ERRORS.ambiguous);
    await expect.element(input()).toHaveAccessibleDescription(ERRORS.ambiguous);
    await expect.element(input()).toHaveAttribute("aria-invalid", "true");
    expect(page.getByText(HINT).elements()).toEqual([]);
    expect(shown()?.textContent).toBe("-1234,50");
    // A text that is no amount has its own error, whatever the screen says of the amount before it.
    await rerender(said(ERRORS.ambiguous, undefined));
    await input().fill("tolv");
    await userEvent.keyboard("{Tab}");
    await expect.element(input()).toHaveAccessibleDescription(ERRORS["bad-format"]);
    expect(page.getByRole("alert").elements()).toHaveLength(1);
  });

  it("copies -1234,50 from the shown amount and from the input in space-comma, with the gap only as CSS, and pastes as the same amount (F3)", async () => {
    await takeClipboard();
    await render(<Form form="space-comma" start={-123450n} />);
    await copy(shown() ?? document.body);
    const outside = await pasted();
    expect(outside.plain).toBe("-1234,50");
    const cell = new DOMParser().parseFromString(outside.html, "text/html").body;
    expect(cell.textContent).toBe("-1234,50");
    expect([...cell.querySelectorAll("span")].map((piece) => piece.style.marginLeft)).toContain("0.25em");
    await input().click();
    await userEvent.keyboard("{Control>}a{/Control}{Control>}c{/Control}");
    expect((await pasted()).plain).toBe("-1234,50");
    await input().click();
    await userEvent.keyboard("{Control>}a{/Control}{Delete}{Control>}v{/Control}");
    await after().click();
    await expect.poll(() => shown()?.textContent).toBe("-1234,50");
  });

  it("copies -1,234.50 from the shown amount in comma-point, and reads it back when it is pasted (F3)", async () => {
    await takeClipboard();
    await render(<Form form="comma-point" start={-123450n} />);
    await copy(shown() ?? document.body);
    const { plain, html } = await pasted();
    expect(plain).toBe("-1,234.50");
    expect(new DOMParser().parseFromString(html, "text/html").body.textContent).toBe("-1,234.50");
    await input().click();
    await userEvent.keyboard("{Control>}a{/Control}{Control>}v{/Control}");
    await expect.element(input()).toHaveValue("-1,234.50");
    await after().click();
    await expect.element(input()).toHaveValue("-1234.50");
    await expect.poll(() => shown()?.textContent).toBe("-1,234.50");
  });
});

describe("AmountField in a style that dims no disabled field itself", () => {
  withLook({ style: "vega" });

  it("is dimmed there too", async () => {
    await render(
      <NumberFormProvider value="space-comma">
        <AmountField aria-label={NAME} disabled value={123450n} currency="EUR" onValueChange={() => undefined} errorText={(code) => ERRORS[code]} />
      </NumberFormProvider>,
    );
    await expect.poll(() => getComputedStyle(groupOf(field())).opacity).toBe("0.5");
    expect(seenInput()).toBe("0");
  });
});

describe("AmountField beside a text in another font", () => {
  withFonts({ body: "lora", heading: "lora", numbers: "inter" });

  it("has the number font in the input and in the shown amount, not the text's (rules.md, section 1, Tabular digits)", async () => {
    await render(<Form form="space-comma" start={123450n} />);
    expect(getComputedStyle(document.body).fontFamily).toContain("Lora");
    expect(getComputedStyle(field()).fontFamily).toMatch(/^"?Inter/u);
    expect(getComputedStyle(shown() ?? document.body).fontFamily).toMatch(/^"?Inter/u);
  });
});
