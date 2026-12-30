// SPDX-License-Identifier: AGPL-3.0-only

import type { Session } from "@nortfox/client";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { SESSION, deferred, refusal } from "../../../test/fake-client.ts";
import { expectNowhere } from "../../../test/nowhere.ts";
import { dropped, goOffline, goOnline } from "../../../test/online.ts";
import { ME_TEXTS } from "../../../test/profile.ts";
import { renderInLanguage } from "../../../test/texts.tsx";
import { CallFailed } from "../../api/call.ts";
import { TextField } from "../../shared/fields.tsx";
import { fieldText } from "./refusal-texts.ts";
import { VerifyDialog, type VerifyDialogProps } from "./verify-dialog.tsx";

const { t } = ME_TEXTS.sv;
const PASSWORD = "made-up-password-of-elin";
const DETAIL = "Made-up detail of the server.";

interface Names {
  readonly firstName: string;
  readonly lastName: string;
}
type Props = VerifyDialogProps<Names, string, string>;

const NAMES: Names = { firstName: "Elin", lastName: "Sten" };
const SAVED = "made-up-answer";

/** A wrong password, as the server refuses it: it points at the whole verification, not at the password in it. */
const wrong = () => refusal(422, "verification-failed", DETAIL, { pointer: "/verification" });
const failed = () => refusal(500, "internal-error", DETAIL, { errorId: "0f1e2d3c-4b5a-4697-8877-665544332211" });

/** A write whose every call the test answers, and what each call sent. */
function write() {
  const calls: { readonly change: Names; readonly verification: { readonly password: string }; readonly key: string; readonly answer: ReturnType<typeof deferred<string>> }[] = [];
  const send: Props["send"] = (change, verification, { idempotencyKey: key }) => {
    const answer = deferred<string>();
    calls.push({ change, verification, key, answer });
    return answer.promise;
  };
  const last = () => {
    const call = calls.at(-1);
    if (call === undefined) {
      throw new Error("No call has gone.");
    }
    return call.answer;
  };
  return { calls, send, last };
}

/** What the made-up row has before its change, which the dialog gives back with the answer. */
const HAD = "made-up values of before";

/** A made-up row whose "Spara" opens the dialog, and which holds what the dialog told it. */
function Row({ onDone, onClose, ...props }: Partial<Props> & Pick<Props, "send">) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={opener}
        type="button"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t("me.personal.name")}
      </button>
      <VerifyDialog
        session={SESSION}
        change={NAMES}
        finalFocus={() => opener.current}
        {...props}
        open={open}
        had={() => HAD}
        onDone={(answer, had, late) => {
          onDone?.(answer, had, late);
        }}
        onClose={() => {
          setOpen(false);
          onClose?.();
        }}
      />
    </>
  );
}

const opener = () => page.getByRole("button", { name: t("me.personal.name"), exact: true });
const dialog = (name: string = t("me.verify.title")) => page.getByRole("dialog", { name, exact: true });
const password = () => page.getByLabelText(t("login.password"), { exact: true });
const cancel = () => page.getByRole("button", { name: t("me.verify.cancel"), exact: true });
const verify = (name: string = t("recovery.verify")) => page.getByRole("button", { name, exact: true });
const retry = () => page.getByRole("button", { name: t("outside.retry"), exact: true });

/** Shows the row and opens its dialog. */
async function openDialog(props: Partial<Props> & Pick<Props, "send">) {
  const shown = await renderInLanguage("sv", <Row {...props} />);
  await userEvent.click(opener());
  await expect.element(page.getByRole("dialog")).toBeVisible();
  return shown;
}

/** What the page's document and its fields hold. */
const held = () => [document.documentElement.outerHTML, ...[...document.querySelectorAll("input")].map(({ value }) => value)].join("\n");

/** Two frames, by which the effects of what shows have run. */
async function painted() {
  for (let frame = 0; frame < 2; frame += 1) {
    await new Promise((resolve) => {
      requestAnimationFrame(resolve);
    });
  }
}

afterEach(() => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
});

describe("the verification dialog", () => {
  it("the title Verifiera din identitet, with its text and its two buttons", async () => {
    await openDialog(write());
    await expect.element(dialog("Verifiera din identitet")).toHaveAccessibleDescription("Ange ditt lösenord för att spara ändringen.");
    const names = [...document.querySelectorAll("[role=dialog] button")].map((button) => button.getAttribute("aria-label") ?? button.textContent);
    expect(names).toEqual(["Visa lösenord", "Avbryt", "Verifiera"]);
  });

  it("focus starts in Lösenord", async () => {
    await openDialog(write());
    await expect.element(password()).toHaveFocus();
    await expect.element(password()).toHaveAttribute("autocomplete", "current-password");
    await expect.element(password()).toHaveAttribute("type", "password");
  });

  it("Tab stays inside", async () => {
    await openDialog(write());
    await expect.element(password()).toHaveFocus();
    /** The control that Tab gives the focus to. The dialog's guard at each end takes it first, and passes it on a moment later. */
    const next = async (shift = false) => {
      await userEvent.tab({ shift });
      await expect.poll(() => document.activeElement?.hasAttribute("data-base-ui-focus-guard")).toBe(false);
      return document.activeElement;
    };
    const stops = [await next(), await next(), await next(), await next()];
    expect(stops[0]).toBe(page.getByRole("button", { name: t("login.show-password"), exact: true }).element());
    expect(stops[1]).toBe(cancel().element());
    expect(stops[2]).toBe(verify().element());
    // Round to the first control again, never to the page behind.
    expect(stops[3]).toBe(password().element());
    expect(await next(true)).toBe(verify().element());
  });

  it.each([
    { width: 320, where: "under", under: true, beside: false },
    { width: 1280, where: "beside", under: false, beside: true },
  ])("the two buttons stand in Tab's order at $width px: the primary $where Avbryt", async ({ width, under, beside }) => {
    await page.viewport(width, 740);
    onTestFinished(() => page.viewport(1280, 800));
    await openDialog(write());
    const first = cancel().element().getBoundingClientRect();
    const second = verify().element().getBoundingClientRect();
    expect({ under: second.top >= first.bottom, beside: second.left >= first.right }).toEqual({ under, beside });
  });

  it.each([
    ["Esc", () => userEvent.keyboard("{Escape}")],
    ["Avbryt", () => userEvent.click(cancel())],
  ])("%s closes it and focus returns to the opener, and nothing is sent", async (_, close) => {
    const { calls, send } = write();
    const onDone = vi.fn();
    await openDialog({ send, onDone });
    await userEvent.fill(password(), PASSWORD);
    await close();
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(opener()).toHaveFocus();
    expect(calls).toEqual([]);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("a press outside leaves it open, with what was typed and the focus where it was", async () => {
    const { calls, send } = write();
    const onClose = vi.fn();
    await openDialog({ send, onClose });
    await userEvent.fill(password(), PASSWORD.slice(0, 8));
    await userEvent.click(document.querySelector("[data-slot=dialog-overlay]") ?? document.body, { position: { x: 4, y: 4 } });
    await new Promise((resolve) => setTimeout(resolve, 300));
    await expect.element(dialog()).toBeVisible();
    await expect.element(password()).toHaveFocus();
    await userEvent.keyboard(`${PASSWORD.slice(8)}{Enter}`);
    await expect.poll(() => calls).toHaveLength(1);
    expect(calls[0]?.verification).toEqual({ password: PASSWORD });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("a press on the page takes the focus again as soon as the dialog closes, also while it fades", async () => {
    await openDialog({ send: write().send });
    /** Whether the browser may do with a press on the page what it always does. */
    const free = () => document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    expect(free()).toBe(false);
    password().element().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await expect.poll(() => document.querySelector("[data-slot=dialog-content][data-closed]"), { interval: 0 }).not.toBeNull();
    expect(free()).toBe(true);
  });

  it("Enter sends the change with its verification and a key, and the answer reaches the opener as the dialog closes", async () => {
    const { calls, send, last } = write();
    const onDone = vi.fn();
    const after = document.createElement("button");
    document.body.append(after);
    // What the opener shows in its place once the change is saved, such as the row's "Ändra".
    await openDialog({ send, onDone, finalFocus: () => after });
    await userEvent.fill(password(), PASSWORD);
    await userEvent.keyboard("{Enter}");
    await expect.element(verify()).toHaveAttribute("aria-busy", "true");
    expect(calls).toMatchObject([{ change: NAMES, verification: { password: PASSWORD } }]);
    expect(calls[0]?.key).toMatch(/^[0-9a-f-]{36}$/);
    expect(onDone).not.toHaveBeenCalled();
    // A second Enter meanwhile sends nothing.
    await userEvent.keyboard("{Enter}");
    last().resolve(SAVED);
    await expect.element(dialog()).not.toBeInTheDocument();
    expect(onDone.mock.calls).toEqual([[SAVED, HAD, false]]);
    expect(calls).toHaveLength(1);
    await expect.poll(() => document.activeElement).toBe(after);
    after.remove();
  });

  it("its form sends no form that it stands in", async () => {
    const around = vi.fn();
    const { calls, send } = write();
    await renderInLanguage(
      "sv",
      <form
        onSubmit={(event) => {
          event.preventDefault();
          around();
        }}
      >
        <Row send={send} />
      </form>,
    );
    await userEvent.click(opener());
    await userEvent.fill(password(), PASSWORD);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => calls).toHaveLength(1);
    expect(around).not.toHaveBeenCalled();
  });

  it("the text by case: a change of its own has its title, its text and its primary", async () => {
    const { calls, send } = write();
    await openDialog({ send, title: t("me.personal.pin"), text: t("me.personal.pin-locked"), primary: { label: t("me.personal.mobile"), destructive: true } });
    await expect.element(dialog(t("me.personal.pin"))).toHaveAccessibleDescription(t("me.personal.pin-locked"));
    await expect.element(page.getByText(t("me.verify.intro"))).not.toBeInTheDocument();
    await expect.element(verify()).not.toBeInTheDocument();
    await expect.element(verify(t("me.personal.mobile"))).toHaveClass("cn-button-variant-destructive");
    await userEvent.fill(password(), PASSWORD);
    await userEvent.click(verify(t("me.personal.mobile")));
    expect(calls).toHaveLength(1);
  });

  const BANKID: Session = { ...SESSION, method: "bankid" };
  const BANKID_TOO: Props["bankId"] = { operation: "updateMe", change: (names) => names, send: () => Promise.reject(new Error("No order runs here.")) };
  it.each([
    ["a password-only change in a BankID session has the help text", BANKID, undefined, true],
    ["a change that BankID may verify has none in a BankID session", BANKID, BANKID_TOO, false],
    ["a change in any other session has none", SESSION, undefined, false],
  ] as const)("the help text: %s", async (_, session, bankId, shows) => {
    await openDialog({ ...write(), session, bankId });
    const help = page.getByText("Den här ändringen kräver ditt lösenord.", { exact: true });
    if (shows) {
      await expect.element(help).toBeVisible();
      await expect.element(password()).toHaveAccessibleDescription("Den här ändringen kräver ditt lösenord.");
    } else {
      await expect.element(password()).toBeVisible();
      await expect.element(help).not.toBeInTheDocument();
    }
  });
});

describe("a password that the dialog does not take", () => {
  it("an empty password sends nothing, and says so on the field, which has the focus", async () => {
    const { calls, send } = write();
    await openDialog({ send });
    await userEvent.click(verify());
    await expect.element(password()).toHaveAccessibleDescription("Ange ditt lösenord.");
    await expect.element(password()).toHaveAttribute("aria-invalid", "true");
    await expect.element(password()).toHaveFocus();
    expect(calls).toEqual([]);
    // The text goes as the change goes.
    await userEvent.fill(password(), PASSWORD);
    await userEvent.click(verify());
    await expect.element(password()).toHaveAttribute("aria-invalid", "false");
    expect(calls).toHaveLength(1);
  });

  it("verification-failed shows on Lösenord and nothing changes", async () => {
    const { calls, send, last } = write();
    const onDone = vi.fn();
    await openDialog({ send, onDone });
    await userEvent.fill(password(), "another-made-up-password");
    await userEvent.click(verify());
    last().reject(wrong());
    await expect.element(password()).toHaveAccessibleDescription("Lösenordet stämmer inte.");
    await expect.element(password()).toHaveAttribute("aria-invalid", "true");
    await expect.element(password()).toHaveFocus();
    // The field says it alone, and in the page's own words.
    expect(page.getByRole("alert").elements()).toHaveLength(1);
    expect(document.body.textContent).not.toContain(DETAIL);
    expect(onDone).not.toHaveBeenCalled();
    // A second wrong one takes the focus from the button again.
    await userEvent.click(verify());
    await expect.element(password()).toHaveAttribute("aria-invalid", "false");
    last().reject(wrong());
    await expect.element(password()).toHaveAccessibleDescription("Lösenordet stämmer inte.");
    await expect.element(password()).toHaveFocus();
    expect(calls).toHaveLength(2);
  });

  it("the password cannot be edited while its change runs, so what is then wrong is the password that was sent, and the field takes another after it", async () => {
    const { calls, send, last } = write();
    await openDialog({ send });
    await userEvent.fill(password(), `${PASSWORD}n`);
    await userEvent.keyboard("{Enter}");
    await expect.element(verify()).toHaveAttribute("aria-busy", "true");
    const value = () => (password().element() as HTMLInputElement).value;
    // The person sees the slip, and corrects it.
    await userEvent.keyboard("{Backspace}{Enter}");
    expect(value()).toBe(`${PASSWORD}n`);
    await expect.element(password()).toHaveFocus();
    last().reject(wrong());
    await expect.element(password()).toHaveAccessibleDescription(t("me.verify.password-wrong"));
    expect(value()).toBe(`${PASSWORD}n`);
    await userEvent.keyboard("{Backspace}{Enter}");
    await expect.poll(() => calls.map(({ verification }) => verification.password)).toEqual([`${PASSWORD}n`, PASSWORD]);
  });

  it("verification-failed at /password, as a change that takes the password beside its fields gives it, shows on Lösenord too", async () => {
    const { send, last } = write();
    await openDialog({ send });
    await userEvent.fill(password(), "another-made-up-password");
    await userEvent.click(verify());
    last().reject(refusal(422, "verification-failed", DETAIL, { pointer: "/password" }));
    await expect.element(password()).toHaveAccessibleDescription("Lösenordet stämmer inte.");
    await expect.element(password()).toHaveFocus();
    expect(page.getByRole("alert").elements()).toHaveLength(1);
  });

  // The server points each of these at the whole verification too, and none of them says that the password is wrong.
  it.each([
    ["verification-required", "Ändringen måste verifieras. Ange ditt lösenord."],
    ["bankid-login-required", "Du har inte loggat in med BankID. Ange ditt lösenord i stället."],
    ["password-verification-required", "BankID räcker inte för den här ändringen. Ange ditt lösenord."],
  ])("%s, at the verification too, shows at the top and not on Lösenord", async (code, said) => {
    const { send, last } = write();
    await openDialog({ send });
    await userEvent.fill(password(), PASSWORD);
    await userEvent.click(verify());
    last().reject(refusal(422, code, DETAIL, { pointer: "/verification" }));
    await expect.element(page.getByRole("alert").getByText(said, { exact: true })).toBeVisible();
    await expect.element(password()).toHaveAttribute("aria-invalid", "false");
    await expect.element(password()).not.toHaveAccessibleDescription();
  });
});

describe("a closed dialog holds no password", () => {
  it.each([
    ["Esc", () => userEvent.keyboard("{Escape}")],
    ["Avbryt", () => userEvent.click(cancel())],
    ["a saved change", (last: () => ReturnType<typeof deferred<string>>) => userEvent.keyboard("{Enter}").then(() => { last().resolve(SAVED); })],
  ])("after %s, at once, also while it fades, and it opens empty again", async (_, close) => {
    const { send, last } = write();
    const closed = vi.fn(() => held());
    await openDialog({ send });
    // The page as it stands when the dialog starts to fade.
    const observer = new MutationObserver(() => {
      if (document.querySelector("[role=dialog][data-closed]") !== null) {
        closed();
      }
    });
    observer.observe(document, { subtree: true, attributeFilter: ["data-closed"] });
    onTestFinished(() => {
      observer.disconnect();
    });
    await userEvent.fill(password(), PASSWORD);
    expect(held()).toContain(PASSWORD);
    await close(last);
    await expect.poll(() => closed).toHaveReturned();
    expect(closed.mock.results[0]?.value).not.toContain(PASSWORD);
    await expect.element(dialog()).not.toBeInTheDocument();
    await userEvent.click(opener());
    await expect.element(password()).toHaveValue("");
    await expectNowhere(PASSWORD);
  });

  it.each<readonly [string, (last: () => ReturnType<typeof deferred<string>>) => Promise<unknown> | boolean]>([
    ["Esc", () => userEvent.keyboard("{Escape}")],
    ["Enter, and a change that is then saved", (last) => userEvent.keyboard("{Enter}").then(() => { last().resolve(SAVED); })],
    ["Enter, and a refusal that its opener shows", (last) => userEvent.keyboard("{Enter}").then(() => { last().reject(refusal(400, "invalid-request", DETAIL)); })],
    ["a page that the browser leaves", () => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }))],
  ])("nor does the field that had the focus, which React keeps until the focus moves: after %s", async (_, close) => {
    const { send, last } = write();
    await openDialog({ send, onRefused: () => true });
    await expect.element(password()).toHaveFocus();
    await userEvent.keyboard(PASSWORD);
    const field = password().element() as HTMLInputElement;
    expect(field.value).toBe(PASSWORD);
    const closing = close(last);
    if (closing === true) {
      // In the event itself: the browser keeps the page as it then stands.
      expect(field.value).toBe("");
    }
    await closing;
    await expect.poll(() => field.isConnected).toBe(false);
    await expect.poll(() => field.value).toBe("");
  });

  it("when the browser leaves the page, and may keep it for Back", async () => {
    await openDialog(write());
    await userEvent.fill(password(), PASSWORD);
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    // In the event itself: the browser keeps the page as it then stands.
    expect(held()).not.toContain(PASSWORD);
    await expect.element(dialog()).not.toBeInTheDocument();
  });
});

describe("a change that is refused or gets no answer", () => {
  it("a refusal with no field shows once at the top in the page's own words, with the focus on it", async () => {
    const { send, last } = write();
    await openDialog({ send });
    await userEvent.fill(password(), PASSWORD);
    await userEvent.click(verify());
    last().reject(refusal(422, "mail-not-configured", DETAIL));
    const said = page.getByRole("alert");
    await expect.element(said).toHaveTextContent(t("me.refusal.mail-not-configured"));
    // The message's own place has the focus, not the dialog around it.
    await expect.poll(() => document.activeElement?.firstElementChild).toBe(said.element());
    expect(document.body.textContent).not.toContain(DETAIL);
    // The next try takes it away.
    await userEvent.click(verify());
    await expect.element(said).not.toBeInTheDocument();
  });

  it("a refusal that the pages have no text of shows the server's, so the person sees why", async () => {
    const { send, last } = write();
    await openDialog({ send });
    await userEvent.fill(password(), PASSWORD);
    await userEvent.click(verify());
    last().reject(refusal(422, "made-up-code", DETAIL));
    await expect.element(page.getByRole("alert")).toHaveTextContent(DETAIL);
  });

  it("a refusal that the opener shows closes the dialog, which says nothing of it", async () => {
    const { send, last } = write();
    const onRefused = vi.fn((problem: Parameters<NonNullable<Props["onRefused"]>>[0]) => fieldText(problem, "/firstName") !== undefined);
    await openDialog({ send, onRefused });
    await userEvent.fill(password(), PASSWORD);
    await userEvent.click(verify());
    // Another refusal stays the dialog's.
    last().reject(refusal(429, "too-many-attempts", DETAIL));
    await expect.element(page.getByRole("alert")).toHaveTextContent(t("me.refusal.too-many-attempts"));
    await userEvent.click(verify());
    last().reject(refusal(400, "invalid-request", DETAIL, { errors: [{ code: "too-long", detail: DETAIL, pointer: "/firstName" }] }));
    await expect.element(dialog()).not.toBeInTheDocument();
    expect(onRefused).toHaveBeenCalledTimes(2);
    await expect.element(opener()).toHaveFocus();
  });

  it("the server-failed look says that nothing is saved, and focus stays on its Försök igen, which sends the key again", async () => {
    const { calls, send, last } = write();
    await openDialog({ send });
    await userEvent.fill(password(), PASSWORD);
    await userEvent.click(verify());
    last().reject(failed());
    const said = page.getByRole("alert");
    await expect.element(said.getByText("Servern svarade inte som väntat. Ändringen är inte sparad.", { exact: true })).toBeVisible();
    await expect.element(page.getByRole("button", { name: t("outside.copy-error-id"), exact: true })).toBeVisible();
    await userEvent.click(retry());
    await expect.element(retry()).toHaveAttribute("aria-busy", "true");
    await expect.element(retry()).toHaveFocus();
    last().reject(new CallFailed({ kind: "timeout" }));
    await expect.element(said.getByText("Servern svarade inte inom 30 sekunder. Ändringen är inte sparad.", { exact: true })).toBeVisible();
    await painted();
    await expect.element(retry()).toHaveFocus();
    // An emptied field sends nothing from here either.
    await userEvent.fill(password(), "");
    await userEvent.click(retry());
    await expect.element(password()).toHaveAccessibleDescription(t("me.verify.password-missing"));
    await expect.element(password()).toHaveFocus();
    await expect.element(retry()).not.toBeInTheDocument();
    expect(calls).toHaveLength(2);
    await userEvent.fill(password(), PASSWORD);
    await userEvent.keyboard("{Enter}");
    expect(calls).toHaveLength(3);
    expect(new Set(calls.map(({ key }) => key)).size).toBe(1);
  });

  it("a Försök igen that finds the password wrong gives its focus to Lösenord", async () => {
    const { send, last } = write();
    await openDialog({ send, notDone: t("me.personal.missing") });
    await userEvent.fill(password(), PASSWORD);
    await userEvent.click(verify());
    last().reject(failed());
    await expect.element(page.getByRole("alert").getByText(t("outside.server-failed-then", { what: t("me.personal.missing") }), { exact: true })).toBeVisible();
    await userEvent.click(retry());
    last().reject(wrong());
    await expect.element(password()).toHaveAccessibleDescription(t("me.verify.password-wrong"));
    await expect.element(password()).toHaveFocus();
    await expect.element(retry()).not.toBeInTheDocument();
  });

  it("offline, the primary says Kräver anslutning and sends nothing, and a call that finds it so shows no look", async () => {
    const { calls, send, last } = write();
    await openDialog({ send });
    await userEvent.fill(password(), PASSWORD);
    await userEvent.click(verify());
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    last().reject(dropped());
    await expect.element(verify()).toHaveAttribute("aria-disabled", "true");
    await expect.element(verify()).toHaveAccessibleDescription("Kräver anslutning");
    await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
    goOffline();
    await userEvent.click(password());
    await userEvent.keyboard("{Enter}");
    expect(calls).toHaveLength(1);
    goOnline();
    await expect.element(verify()).not.toHaveAttribute("aria-disabled");
  });

  it.each<readonly [string, Partial<Props>, string]>([
    ["an opener's words for a change that may be made", { notDone: t("me.security.recovery-unsure"), mayBeMade: true }, t("me.security.recovery-unsure")],
    ["nothing, where the opener's words say what is not made", { notDone: t("me.security.app-not-made") }, ""],
    ["nothing, where the opener has no words of its own", {}, ""],
  ])("a call that the network drops as the browser goes offline has no look: a status says %s, until an answer tells", async (_, props, words) => {
    const { calls, send, last } = write();
    await openDialog({ send, ...props });
    const said = page.getByRole("dialog").getByRole("status");
    await userEvent.fill(password(), PASSWORD);
    await userEvent.click(verify());
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    last().reject(dropped());
    await expect.element(verify()).toHaveAccessibleDescription("Kräver anslutning");
    await expect.poll(() => said.element().textContent).toBe(words);
    expect(page.getByRole("alert").elements()).toEqual([]);
    goOnline();
    await expect.element(verify()).not.toHaveAttribute("aria-disabled");
    expect(said.element().textContent).toBe(words);
    // An empty password sends nothing, and tells nothing.
    await userEvent.fill(password(), "");
    await userEvent.keyboard("{Enter}");
    await expect.element(password()).toHaveAccessibleDescription(t("me.verify.password-missing"));
    expect(said.element().textContent).toBe(words);
    // While it runs again nobody knows yet, and the look of a failure says it itself.
    await userEvent.fill(password(), "another-made-up-password");
    await userEvent.keyboard("{Enter}");
    await expect.element(verify()).toHaveAttribute("aria-busy", "true");
    expect(said.element().textContent).toBe("");
    last().reject(failed());
    await expect.element(retry()).toBeVisible();
    expect(said.element().textContent).toBe("");
    // The refusal tells that the first try made nothing: the server looks for the key's answer first.
    await userEvent.click(retry());
    last().reject(wrong());
    await expect.element(password()).toHaveAccessibleDescription(t("me.verify.password-wrong"));
    expect(said.element().textContent).toBe("");
    expect(new Set(calls.map(({ key }) => key)).size).toBe(1);
  });

  it("what a status says of it stands inside a low window with the button that has the focus", async () => {
    await page.viewport(320, 300);
    onTestFinished(() => page.viewport(1280, 800));
    const { send, last } = write();
    await openDialog({ send, notDone: t("me.security.recovery-unsure"), mayBeMade: true });
    await userEvent.fill(password(), PASSWORD);
    await userEvent.click(verify());
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    last().reject(dropped());
    await expect.element(page.getByRole("dialog").getByRole("status")).toHaveTextContent(t("me.security.recovery-unsure"));
    await expect.element(verify()).toHaveFocus();
    const box = page.getByRole("dialog").element().getBoundingClientRect();
    const shows = verify().element().getBoundingClientRect();
    expect({ top: shows.top >= box.top, bottom: shows.bottom <= box.bottom }).toEqual({ top: true, bottom: true });
  });

  it("while the server works on an earlier try, a status says so, and the change goes again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { calls, send, last } = write();
      await openDialog({ send });
      await userEvent.fill(password(), PASSWORD);
      await userEvent.click(verify());
      last().reject(refusal(409, "idempotency-key-in-use", DETAIL));
      const said = page.getByRole("dialog").getByRole("status");
      await expect.element(said).toHaveTextContent("Ändringen pågår redan. Vänta en stund.");
      await expect.element(verify()).toHaveAttribute("aria-busy", "true");
      await vi.advanceTimersByTimeAsync(1000);
      expect(calls).toHaveLength(2);
      last().resolve(SAVED);
      await vi.advanceTimersByTimeAsync(1000);
    } finally {
      vi.useRealTimers();
    }
    await expect.element(dialog()).not.toBeInTheDocument();
  });
});

describe("a dialog that closes while its change runs", () => {
  it("tells the opener of a change that is saved still, and closes no dialog that has opened since", async () => {
    const { calls, send, last } = write();
    const onDone = vi.fn();
    const onClose = vi.fn();
    await openDialog({ send, onDone, onClose });
    await userEvent.fill(password(), PASSWORD);
    await userEvent.click(verify());
    const first = last();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    await userEvent.click(opener());
    await expect.element(password()).toHaveFocus();
    first.resolve(SAVED);
    // Its answer comes late: an opener that would show a secret of it drops it.
    await expect.poll(() => onDone.mock.calls).toEqual([[SAVED, HAD, true]]);
    await expect.element(dialog()).toBeVisible();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(1);
  });

  it.each<readonly [string, "before" | "after"]>([
    ["closes after a try that got no answer", "before"],
    ["closes while the change runs, which then gets no answer", "after"],
  ])("that %s tells the opener, once, that the change may be made", async (_, order) => {
    const { send, last } = write();
    const onUnsure = vi.fn();
    const onDone = vi.fn();
    await openDialog({ send, onUnsure, onDone });
    await userEvent.fill(password(), PASSWORD);
    await userEvent.keyboard("{Enter}");
    if (order === "before") {
      last().reject(dropped());
      await expect.element(retry()).toBeVisible();
      expect(onUnsure).not.toHaveBeenCalled();
      await userEvent.click(cancel());
    } else {
      await userEvent.click(cancel());
      await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
      expect(onUnsure).not.toHaveBeenCalled();
      last().reject(dropped());
    }
    await expect.poll(() => onUnsure.mock.calls).toHaveLength(1);
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await painted();
    expect(onUnsure).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("says nothing of one that failed", async () => {
    const { send, last } = write();
    const onRefused = vi.fn(() => true);
    await openDialog({ send, onRefused });
    await userEvent.fill(password(), PASSWORD);
    await userEvent.click(verify());
    const first = last();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    first.reject(refusal(400, "invalid-request", DETAIL));
    await first.promise.catch(() => undefined);
    await painted();
    expect(onRefused).not.toHaveBeenCalled();
  });
});

describe("a dialog with a field of its own", () => {
  /** A made-up change with a mobile number in its own dialog, as "Lägg till personnummer" has the number. */
  function WithNumber({ send }: { readonly send: (change: { readonly mobile: string }, password: string, key: string) => Promise<string> }) {
    const [open, setOpen] = useState(false);
    const [mobile, setMobile] = useState("");
    const [missing, setMissing] = useState(false);
    const first = useRef<HTMLInputElement>(null);
    return (
      <>
        <button
          type="button"
          onClick={() => {
            setOpen(true);
          }}
        >
          {t("me.personal.name")}
        </button>
        <VerifyDialog
          session={SESSION}
          open={open}
          change={{ mobile }}
          send={(change, verification, { idempotencyKey }) => send(change, verification.password, idempotencyKey)}
          onDone={() => undefined}
          onClose={() => {
            setOpen(false);
          }}
          finalFocus={() => null}
          fields={{
            first,
            check: () => {
              setMissing(mobile === "");
              return mobile !== "";
            },
            takes: (problem) => fieldText(problem, "/mobile") !== undefined,
            draw: (refused) => {
              const text = refused === undefined ? undefined : fieldText(refused, "/mobile");
              return <TextField label={t("me.personal.mobile")} value={mobile} onChange={setMobile} inputRef={first} error={missing ? t("me.personal.missing") : text === undefined ? undefined : ME_TEXTS.sv.text(text)} />;
            },
          }}
        />
      </>
    );
  }
  const mobile = () => page.getByLabelText(t("me.personal.mobile"), { exact: true });

  it("has it before Lösenord, with the focus, and shows what is wrong in it there, first", async () => {
    const calls: { readonly change: { readonly mobile: string }; readonly password: string; readonly key: string; readonly answer: ReturnType<typeof deferred<string>> }[] = [];
    await renderInLanguage(
      "sv",
      <WithNumber
        send={(change, typed, key) => {
          const answer = deferred<string>();
          calls.push({ change, password: typed, key, answer });
          return answer.promise;
        }}
      />,
    );
    await userEvent.click(opener());
    await expect.element(mobile()).toHaveFocus();
    expect([...document.querySelectorAll("[role=dialog] input")]).toEqual([mobile().element(), password().element()]);
    // Both are missing: each says so, and the first has the focus.
    await userEvent.click(verify());
    await expect.element(mobile()).toHaveFocus();
    await expect.element(mobile()).toHaveAccessibleDescription(t("me.personal.missing"));
    await expect.element(password()).toHaveAccessibleDescription(t("me.verify.password-missing"));
    expect(calls).toEqual([]);
    await userEvent.fill(mobile(), "made-up");
    await userEvent.fill(password(), PASSWORD);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => calls).toHaveLength(1);
    calls[0]?.answer.reject(refusal(400, "invalid-request", DETAIL, { errors: [{ code: "too-long", detail: DETAIL, pointer: "/mobile" }] }));
    await expect.element(mobile()).toHaveAccessibleDescription(t("me.refusal.mobile"));
    await expect.element(mobile()).toHaveFocus();
    expect(page.getByRole("alert").elements()).toHaveLength(1);
    // A new value is a new change.
    await userEvent.fill(mobile(), "070-174 06 07");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ change: { mobile: "070-174 06 07" }, password: PASSWORD });
    expect(calls[1]?.key).not.toBe(calls[0]?.key);
  });
});
