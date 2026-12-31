// SPDX-License-Identifier: AGPL-3.0-only

// What the verification dialog does with a BankID order in cases that no
// page makes by itself, or that need the change's own answers held (issue
// #148, The verification, items 5, 6 and 8; docs/design/screens/profile.md,
// The verification dialog): a dialog with words, a button and a field of its
// own, a change that gets no answer after an order that was complete, a
// change that alters, and a session that changes while the change runs. The
// opener is made up, and so is the server. The rows' own tests are in
// bankid-choice.browser.test.tsx.

import type { BankIdVerificationStatus, Problem, Session } from "@nortfox/client";
import { StrictMode, useRef, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { orderId } from "../../../test/bankid.ts";
import { BANKID_SESSION, EITHER, ORDER_FAILED, choice, choosesBankId, notVerified, primary, secondPressPassed, signs, startsOrder, verificationServer, type VerificationServer } from "../../../test/bankid-verification.ts";
import { SESSION, deferred, fakeClient, refusal } from "../../../test/fake-client.ts";
import type { HeldClock } from "../../../test/held-clock.ts";
import { heldByReact } from "../../../test/in-memory.ts";
import { dropped, goOnline } from "../../../test/online.ts";
import { holdOrderClock } from "../../../test/order-clock.ts";
import { PASSWORD, password } from "../../../test/personal-rows.ts";
import { ME_TEXTS } from "../../../test/profile.ts";
import { renderInLanguage } from "../../../test/texts.tsx";
import { CallFailed, type Failure } from "../../api/call.ts";
import { ClientContext } from "../../api/client.ts";
import { DISPLAY_MS } from "../../bankid/use-order.ts";
import { TextField } from "../../shared/fields.tsx";
import { fieldText } from "./refusal-texts.ts";
import { VerifyDialog, type OwnFields, type VerifyDialogProps } from "./verify-dialog.tsx";
import { verificationOrder } from "./verification-order.ts";

const { t } = ME_TEXTS.sv;
const SECOND = 1_000;
const DETAIL = "Made-up detail of the server.";
const SAVED = "made-up-answer";
const IN_PROGRESS = "En BankID-verifiering pågår redan. Avsluta den i BankID-appen och försök igen.";

interface Mobile {
  readonly mobile: string;
}
type Props = VerifyDialogProps<Mobile, string>;

let clock: HeldClock;
let order: VerificationServer;

beforeEach(() => {
  clock = holdOrderClock(Date.UTC(2090, 2, 15, 9));
  order = verificationServer();
});

afterEach(() => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
});

/** A write whose every call the test answers, and what each call sent, whichever proof it had. */
function write() {
  const calls: { readonly change: Mobile; readonly verification: object; readonly key: string; readonly answer: ReturnType<typeof deferred<string>> }[] = [];
  const send = (change: Mobile, verification: object, { idempotencyKey: key }: { readonly idempotencyKey: string }) => {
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
  return { calls, send, last, bankId: { operation: "updateMe", change: (change: Mobile) => change, send } satisfies Props["bankId"] };
}

type Opened = Partial<Omit<Props, "bankId" | "send">> & Pick<Props, "send" | "bankId">;

/** What the test changes under the open dialog. */
interface Under {
  session: (session: Session) => void;
  change: (change: Mobile) => void;
}

/** A made-up opener, whose dialog the test opens, and whose session and change it sets. */
function Opener({ under, ...props }: Opened & { readonly under: Under }) {
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState<Session>(props.session ?? BANKID_SESSION);
  const [change, setChange] = useState<Mobile>({ mobile: "070-174 06 07" });
  under.session = setSession;
  under.change = setChange;
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t("me.personal.mobile")}
      </button>
      <VerifyDialog
        finalFocus={() => null}
        onDone={() => undefined}
        {...props}
        session={session}
        change={change}
        open={open}
        onClose={() => {
          setOpen(false);
        }}
      />
    </>
  );
}

/** Shows the opener and opens its dialog. What it gives sets the session and the change under the dialog. */
async function opens(props: Opened, around: (opener: ReactNode) => ReactNode = (opener) => opener): Promise<Under> {
  const under: Under = { session: () => undefined, change: () => undefined };
  await renderInLanguage("sv", around(<ClientContext value={fakeClient(order.operations)}>{<Opener {...props} under={under} />}</ClientContext>));
  await userEvent.click(page.getByRole("button", { name: t("me.personal.mobile"), exact: true }));
  await expect.element(page.getByRole("dialog")).toBeVisible();
  return under;
}

const retry = () => page.getByRole("dialog").getByRole("button", { name: t("outside.retry"), exact: true });
const said = () => page.getByRole("dialog").getByRole("alert");
/** The order completes, and the change goes with it. */
async function completes(calls: readonly unknown[]) {
  const before = calls.length;
  signs(order);
  await clock.pass(SECOND);
  await expect.poll(() => calls.length).toBe(before + 1);
}

describe("a dialog with words of its own", () => {
  it("keeps its own text beside the choice, and the choice names its own button, which starts the order", async () => {
    const { calls, send, last } = write();
    const change = vi.fn(() => ({ confirmation: true }) as const);
    const onDone = vi.fn();
    await opens({ send, onDone, bankId: { operation: "deleteMe", change, send }, title: t("me.personal.mobile"), text: t("me.personal.pin-locked"), primary: { label: "Radera NortFox ID", destructive: true } });
    await expect.element(page.getByRole("dialog")).toHaveAccessibleDescription(t("me.personal.pin-locked"));
    await expect.element(page.getByText(EITHER)).not.toBeInTheDocument();
    await choosesBankId();
    await expect.element(choice.chosen("Radera NortFox ID")).toBeVisible();
    await expect.element(primary("Radera NortFox ID")).toHaveClass("cn-button-variant-destructive");
    await clock.pass(5 * SECOND);
    expect(order.calls).toEqual([]);
    await userEvent.click(primary("Radera NortFox ID"));
    await expect.element(choice.code()).toBeVisible();
    expect(order.starts.map(({ body }) => body)).toEqual([{ operation: "deleteMe", change: { confirmation: true }, kind: "other-device" }]);
    await completes(calls);
    expect(calls[0]?.verification).toEqual({ bankIdOrderId: orderId(1) });
    last().resolve(SAVED);
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("in English", async () => {
    const { send, bankId } = write();
    await renderInLanguage("en", <ClientContext value={fakeClient(order.operations)}><Opener send={send} bankId={bankId} under={{ session: () => undefined, change: () => undefined }} /></ClientContext>);
    await userEvent.click(page.getByRole("button", { name: t("me.personal.mobile"), exact: true }));
    const dialog = page.getByRole("dialog");
    await expect.element(dialog).toHaveAccessibleDescription("To change the details of your NortFox ID, you must verify your sign-in with either e-identification or your password.");
    await userEvent.click(dialog.getByRole("button", { name: "Verify with BankID", exact: true }));
    await expect.element(dialog.getByText("You verify with BankID when you choose Verify.", { exact: true })).toBeVisible();
    await userEvent.click(dialog.getByRole("button", { name: "Verify", exact: true }));
    await expect.element(dialog.getByRole("img", { name: "QR code for BankID", exact: true })).toBeVisible();
    await expect.element(dialog.getByRole("status")).toHaveTextContent("Waiting for BankID.");
    order.collect = () => Promise.resolve({ status: "failed", hintCode: "userCancel" });
    await clock.pass(SECOND);
    await expect.element(dialog.getByRole("alert")).toHaveTextContent("The BankID verification was cancelled or failed. Try again or use your password.");
    await secondPressPassed();
    await userEvent.click(dialog.getByRole("button", { name: "Use your password instead", exact: true }));
    await expect.element(dialog.getByLabelText("Password", { exact: true })).toHaveFocus();
  });
});

describe("a dialog with a field of its own", () => {
  const number = () => page.getByRole("dialog").getByLabelText(t("me.personal.mobile"), { exact: true });

  /** A made-up change with a mobile number in its own dialog. */
  function WithNumber({ send, bankId }: Pick<Opened, "send" | "bankId">) {
    const [mobile, setMobile] = useState("");
    const [missing, setMissing] = useState(false);
    const first = useRef<HTMLInputElement>(null);
    const textOf = (refused: Problem | undefined) => (refused === undefined ? undefined : fieldText(refused, "/mobile"));
    const fields: OwnFields = {
      first,
      check: () => {
        setMissing(mobile === "");
        return mobile !== "";
      },
      takes: (problem) => textOf(problem) !== undefined,
      draw: (refused, busy) => {
        const text = textOf(refused);
        return (
          <TextField label={t("me.personal.mobile")} value={mobile} readOnly={busy} onChange={setMobile} inputRef={first} error={missing ? t("me.personal.missing") : text === undefined ? undefined : ME_TEXTS.sv.text(text)} />
        );
      },
    };
    return <VerifyDialog session={BANKID_SESSION} open change={{ mobile }} send={send} bankId={bankId} fields={fields} finalFocus={() => null} onDone={() => undefined} onClose={() => undefined} />;
  }

  it("cannot be edited while an order runs, nor sent again from there; what is wrong with it shows on it, before an order and after a refused start", async () => {
    const { calls, send, last, bankId } = write();
    await renderInLanguage("sv", <ClientContext value={fakeClient(order.operations)}><WithNumber send={send} bankId={bankId} /></ClientContext>);
    await expect.element(number()).toHaveFocus();
    await choosesBankId();
    await userEvent.click(primary());
    await expect.element(number()).toHaveAccessibleDescription(t("me.personal.missing"));
    await expect.element(number()).toHaveFocus();
    expect(order.calls).toEqual([]);
    order.start = (answer, of) => (of === 1 ? Promise.reject(refusal(400, "invalid-request", DETAIL, { errors: [{ code: "too-long", detail: DETAIL, pointer: "/change/mobile" }] })) : Promise.resolve(answer));
    await userEvent.fill(number(), "made-up");
    await userEvent.keyboard("{Enter}");
    await expect.element(number()).toHaveAccessibleDescription("Ange ett mobilnummer på högst 50 tecken, på en rad.");
    await expect.element(number()).toHaveFocus();
    expect(page.getByRole("alert").elements()).toHaveLength(1);
    // Another number, and an order for it.
    await userEvent.fill(number(), "070-174 06 08");
    await userEvent.keyboard("{Enter}");
    await expect.element(choice.code()).toBeVisible();
    await userEvent.click(number());
    await userEvent.keyboard("9{Enter}");
    await expect.element(number()).toHaveValue("070-174 06 08");
    await completes(calls);
    await userEvent.keyboard("9{Enter}");
    await expect.element(number()).toHaveValue("070-174 06 08");
    expect(order.starts.map(({ body }) => body.change)).toEqual([{ mobile: "made-up" }, { mobile: "070-174 06 08" }]);
    expect(calls).toMatchObject([{ change: { mobile: "070-174 06 08" }, verification: { bankIdOrderId: orderId(2) } }]);
    last().reject(refusal(422, "mail-not-configured", DETAIL));
    await userEvent.fill(number(), "070-174 06 09");
    await expect.element(number()).toHaveValue("070-174 06 09");
  });
});

describe("a change that its order verified, and that fails", () => {
  it.each<readonly [string, () => unknown, string]>([
    ["500", () => refusal(500, "internal-error", DETAIL), "Servern svarade inte som väntat. Ändringen är inte sparad."],
    ["no answer in time", () => new CallFailed({ kind: "timeout" }), "Servern svarade inte inom 30 sekunder. Ändringen är inte sparad."],
  ])("after %s, Försök igen sends the same change with the same order and the same key, and starts no order", async (_, failure, words) => {
    const { calls, last, ...props } = write();
    await opens(props);
    await startsOrder();
    await completes(calls);
    await expect.element(primary()).toHaveAttribute("aria-busy", "true");
    await expect.element(choice.code()).not.toBeInTheDocument();
    expect(choice.said()).toBe("");
    last().reject(failure());
    await expect.element(said().getByText(words, { exact: true })).toBeVisible();
    await userEvent.click(retry());
    await expect.poll(() => calls.length).toBe(2);
    await expect.element(retry()).toHaveAttribute("aria-busy", "true");
    await expect.element(retry()).toHaveFocus();
    expect(calls[1]).toMatchObject({ change: calls[0]?.change, verification: { bankIdOrderId: orderId(1) }, key: calls[0]?.key });
    // It got no answer again, and the same goes once more.
    last().reject(failure());
    await expect.element(retry()).not.toHaveAttribute("aria-busy");
    await userEvent.click(retry());
    await expect.poll(() => calls.length).toBe(3);
    expect(calls[2]).toMatchObject({ verification: { bankIdOrderId: orderId(1) }, key: calls[0]?.key });
    // An order that has gone too old by then: the one text.
    last().reject(notVerified("/verification"));
    await expect.element(said()).toHaveTextContent(ORDER_FAILED);
    await expect.element(retry()).not.toBeInTheDocument();
    expect(order.starts).toHaveLength(1);
    // The primary starts a new order, for the change with its key.
    order.collect = (pending) => Promise.resolve(pending);
    await userEvent.click(primary());
    await expect.element(choice.code()).toBeVisible();
    await completes(calls);
    expect(calls[3]).toMatchObject({ verification: { bankIdOrderId: orderId(2) }, key: calls[0]?.key });
    last().resolve(SAVED);
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  });

  it("the primary starts a new order, also when the change may be made, and a status says so until an answer tells", async () => {
    const { calls, last, ...props } = write();
    await opens({ ...props, notDone: t("me.security.unlink-unsure"), mayBeMade: true });
    await startsOrder();
    await completes(calls);
    last().reject(refusal(500, "internal-error", DETAIL));
    await expect.element(said().getByText(`Servern svarade inte som väntat. ${t("me.security.unlink-unsure")}`, { exact: true })).toBeVisible();
    expect(choice.said()).toBe("");
    // The new order's start fails: its look says nothing of the change, and the status says that it may be made.
    order.start = () => Promise.reject(refusal(500, "internal-error", DETAIL));
    await userEvent.click(primary());
    await expect.element(said().getByText(`Servern svarade inte som väntat. ${ORDER_FAILED}`, { exact: true })).toBeVisible();
    await expect.poll(() => choice.said()).toBe(t("me.security.unlink-unsure"));
    order.start = (answer) => Promise.resolve(answer);
    order.collect = (pending) => Promise.resolve(pending);
    await userEvent.click(retry());
    await expect.element(choice.code()).toBeVisible();
    expect(choice.said()).toBe("Väntar på BankID.");
    expect(order.starts).toHaveLength(3);
    await completes(calls);
    expect(calls[1]).toMatchObject({ verification: { bankIdOrderId: orderId(3) }, key: calls[0]?.key });
  });

  it("the network drops it as the browser goes offline: no look, and a new order once it is online", async () => {
    const { calls, last, ...props } = write();
    await opens(props);
    await startsOrder();
    await completes(calls);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    last().reject(dropped());
    await expect.element(primary()).toHaveAccessibleDescription("Kräver anslutning");
    await expect.element(said()).not.toBeInTheDocument();
    goOnline();
    await expect.element(primary()).not.toHaveAttribute("aria-disabled");
    order.collect = (pending) => Promise.resolve(pending);
    await userEvent.click(primary());
    await expect.element(choice.code()).toBeVisible();
    expect(order.starts).toHaveLength(2);
  });

  it("after it has altered, Försök igen starts an order for what it is now", async () => {
    const { calls, last, ...props } = write();
    const under = await opens(props);
    await startsOrder();
    await completes(calls);
    last().reject(refusal(500, "internal-error", DETAIL));
    await expect.element(retry()).toBeVisible();
    under.change({ mobile: "070-174 06 08" });
    order.collect = (pending) => Promise.resolve(pending);
    await userEvent.click(retry());
    await expect.element(choice.code()).toBeVisible();
    expect(order.starts.map(({ body }) => body.change)).toEqual([{ mobile: "070-174 06 07" }, { mobile: "070-174 06 08" }]);
    expect(calls).toHaveLength(1);
  });

  it.each<readonly [string, () => Promise<void>]>([
    [
      "as the browser leaves the page",
      async () => {
        window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
        await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
      },
    ],
    [
      "with Använd lösenord i stället",
      async () => {
        await userEvent.click(choice.password());
        await expect.element(password()).toHaveFocus();
      },
    ],
  ])("the order's id, which the dialog holds until an answer tells, goes %s", async (_, goes) => {
    const { calls, last, ...props } = write();
    await opens(props);
    await startsOrder();
    await completes(calls);
    last().reject(refusal(500, "internal-error", DETAIL));
    await expect.element(retry()).toBeVisible();
    expect(heldByReact(orderId(1))).not.toEqual([]);
    await goes();
    expect(heldByReact(orderId(1))).toEqual([]);
  });

  it("another refusal shows its own text, and the order's id goes with no other try", async () => {
    const { calls, last, ...props } = write();
    await opens(props);
    await startsOrder();
    await completes(calls);
    last().reject(refusal(429, "too-many-attempts", DETAIL));
    await expect.element(said()).toHaveTextContent("För många försök. Vänta en stund och försök igen.");
    await expect.element(said()).toHaveAttribute("data-look", "warning");
    order.collect = (pending) => Promise.resolve(pending);
    await userEvent.click(primary());
    await expect.element(choice.code()).toBeVisible();
    await expect.element(said()).not.toBeInTheDocument();
    expect(calls).toHaveLength(1);
  });
});

describe("the switch while something runs", () => {
  it("leaves no change that runs: neither for BankID, nor for the password once the order is complete", async () => {
    const { calls, last, ...props } = write();
    await opens(props);
    await userEvent.fill(password(), PASSWORD);
    await userEvent.click(primary());
    await expect.poll(() => calls.length).toBe(1);
    await userEvent.click(choice.bankId());
    await expect.element(password()).toHaveValue(PASSWORD);
    last().reject(notVerified("/verification"));
    await expect.element(password()).toHaveAccessibleDescription("Lösenordet stämmer inte.");
    await startsOrder();
    await completes(calls);
    await secondPressPassed();
    await userEvent.click(choice.password());
    await expect.element(choice.chosen()).toBeVisible();
    await expect.element(password()).not.toBeInTheDocument();
    last().resolve(SAVED);
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("a session that stops being one from a BankID login under the dialog", () => {
  it("gives the focus of what goes to Lösenord, and offers the choice again when it comes back", async () => {
    const under = await opens(write());
    await startsOrder();
    await secondPressPassed();
    (choice.password().element() as HTMLElement).focus();
    under.session(SESSION);
    await expect.element(password()).toHaveFocus();
    await expect.element(choice.bankId()).not.toBeInTheDocument();
    under.session(BANKID_SESSION);
    await expect.element(choice.bankId()).toBeVisible();
    await expect.element(password()).toHaveFocus();
    await clock.pass(3 * SECOND);
    expect(order.calls).toEqual(["start 1"]);
  });

  it("while the change runs: a refusal of its order is no wrong password, and Försök igen asks for one", async () => {
    const { calls, last, ...props } = write();
    const under = await opens(props);
    await startsOrder();
    await completes(calls);
    under.session(SESSION);
    await expect.element(password()).toBeVisible();
    await expect.element(primary()).toHaveAttribute("aria-busy", "true");
    last().reject(notVerified("/verification"));
    await expect.element(said()).toHaveTextContent(ORDER_FAILED);
    await expect.element(password()).not.toHaveAccessibleDescription();
    expect(calls).toHaveLength(1);
  });

  it("after a try that got no answer: Försök igen asks for the password, and sends the same key with it", async () => {
    const { calls, last, ...props } = write();
    const under = await opens(props);
    await startsOrder();
    await completes(calls);
    last().reject(refusal(500, "internal-error", DETAIL));
    await expect.element(retry()).toBeVisible();
    under.session(SESSION);
    await expect.element(password()).toBeVisible();
    await userEvent.click(retry());
    await expect.element(password()).toHaveAccessibleDescription("Ange ditt lösenord.");
    await expect.element(password()).toHaveFocus();
    await userEvent.fill(password(), PASSWORD);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => calls.length).toBe(2);
    expect(calls[1]).toMatchObject({ verification: { password: PASSWORD }, key: calls[0]?.key });
    expect(order.starts).toHaveLength(1);
  });
});

describe("a change that alters", () => {
  it("after its order has ended: what the order said stands", async () => {
    order.start = () => Promise.reject(refusal(422, "bankid-already-in-progress", DETAIL));
    const under = await opens(write());
    await choosesBankId();
    await userEvent.click(primary());
    await expect.element(said()).toHaveTextContent(IN_PROGRESS);
    under.change({ mobile: "070-174 06 08" });
    await clock.pass(SECOND);
    await expect.element(said()).toHaveTextContent(IN_PROGRESS);
  });

  it("after the time of its order has run out: a signature in the last second, which comes after it, sends nothing", async () => {
    const { calls, ...props } = write();
    const under = await opens(props);
    await startsOrder();
    await clock.skip(DISPLAY_MS - SECOND);
    const late = deferred<BankIdVerificationStatus>();
    order.collect = () => late.promise;
    await clock.pass(2 * SECOND);
    await expect.element(said()).toHaveTextContent(ORDER_FAILED);
    under.change({ mobile: "070-174 06 08" });
    await clock.pass(0);
    late.resolve({ status: "complete" });
    await clock.pass(3 * SECOND);
    expect(calls).toEqual([]);
    await expect.element(said()).toHaveTextContent(ORDER_FAILED);
  });

  it("with the same change drawn anew goes on, whatever object holds it", async () => {
    const { calls, send, bankId } = write();
    const under = await opens({ send, bankId });
    await startsOrder();
    under.change({ mobile: "070-174 06 07" });
    await clock.pass(SECOND);
    await expect.element(choice.code()).toBeVisible();
    await completes(calls);
  });
});

describe("React's development mode, which opens a view, closes it and opens it again", () => {
  it("starts one order, and the change goes with it", async () => {
    const { calls, send, bankId } = write();
    await opens({ send, bankId }, (opener) => <StrictMode>{opener}</StrictMode>);
    await startsOrder();
    expect(order.calls).toEqual(["start 1"]);
    await completes(calls);
    expect(calls[0]?.verification).toEqual({ bankIdOrderId: orderId(1) });
  });
});

describe("the order's calls", () => {
  const made = (complete = () => Promise.resolve()) => verificationOrder(fakeClient(order.operations), { operation: "updateMe", change: { mobile: null } }, complete);
  const failureOfStart = async (error: Error): Promise<Failure | undefined> => {
    order.start = () => Promise.reject(error);
    try {
      await made().start("other-device", () => true);
    } catch (failed) {
      return failed instanceof CallFailed ? failed.failure : undefined;
    }
    return undefined;
  };

  it("name the change's fields in a refusal of the start as the change's own refusal does, and leave every other place and failure as it is", async () => {
    const at = (pointer: string) => ({ code: "bad-format", detail: DETAIL, pointer });
    expect(await failureOfStart(refusal(400, "invalid-request", DETAIL, { errors: [at("/change/firstName"), at("/change"), at("/kind"), at("/changed/lastName")] }))).toMatchObject({
      problem: { errors: [{ pointer: "/firstName" }, { pointer: "/change" }, { pointer: "/kind" }, { pointer: "/changed/lastName" }] },
    });
    expect(await failureOfStart(refusal(422, "made-up", DETAIL, { pointer: "/change/mobile" }))).toMatchObject({ problem: { code: "made-up", pointer: "/mobile" } });
    expect(await failureOfStart(refusal(503, "bankid-unavailable", DETAIL, {}, 5))).toMatchObject({ kind: "refused", status: 503, retryAfterSeconds: 5, problem: { code: "bankid-unavailable" } });
    expect(await failureOfStart(new CallFailed({ kind: "timeout" }))).toEqual({ kind: "timeout" });
  });

  it("end nothing at the server, and take no password", async () => {
    const { cancel, confirm, purpose, collect } = made();
    await cancel(orderId(1));
    await confirm(orderId(1), PASSWORD);
    expect(purpose).toBe("verification");
    expect(order.calls).toEqual([]);
    expect(await collect(orderId(1), {})).toMatchObject({ status: "pending" });
  });
});
