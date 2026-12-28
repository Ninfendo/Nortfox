// SPDX-License-Identifier: AGPL-3.0-only

// The login's BankID order as the page keeps it (issue #153, section 9; plan
// 2.19): when it asks, for how long the QR code shows, and what each answer
// does, in every order that the answers can come in. A small part shows
// nothing and keeps what the hook gave at each render; the view's own tests
// show the screens. The server is made up (test/bankid.ts), and the test
// holds the clock (test/order-clock.ts).

import type { BankIdLoginStatus, BankIdOrder, Operations } from "@nortfox/client";
import { StrictMode, useLayoutEffect } from "react";
import { BrowserRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { render } from "vitest-browser-react";
import { allHeard, anotherBankIdTab } from "../../test/bankid-tabs.ts";
import { autoStartToken, bankIdServer, nonceOfOrder, orderId, qrCode, type BankIdServer } from "../../test/bankid.ts";
import { seeCaches } from "../../test/cached.ts";
import { SIGNED_OUT, deferred, fakeClient, refusal } from "../../test/fake-client.ts";
import { settle, type HeldClock } from "../../test/held-clock.ts";
import { expectNowhere, placesHolding } from "../../test/nowhere.ts";
import { dropped, goOffline, goOnline } from "../../test/online.ts";
import { holdOrderClock } from "../../test/order-clock.ts";
import { renderSession, shownStatus } from "../../test/session-probe.tsx";
import { CallFailed, onCounted, type CountedCall } from "../api/call.ts";
import { useOnline } from "../app/online.ts";
import { loginOrder } from "./login-order.ts";
import { DISPLAY_MS, FAILS_FOR_MS, orderWait, useOrder, type OrderControls, type OrderKind, type OrderState } from "./use-order.ts";

/** When each test starts, on the page's clock. */
const START = Date.UTC(2090, 2, 15, 9);
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const ERROR_ID = "0b6f3c2e-4d1a-4f8e-9c3b-2a1d0e9f8c7b";

const failed = (hintCode?: string): BankIdLoginStatus => (hintCode === undefined ? { status: "failed" } : { status: "failed", hintCode });
const pending = (hintCode?: string): BankIdLoginStatus => (hintCode === undefined ? { status: "pending" } : { status: "pending", hintCode });

const SERVER_FAILED = () => refusal(500, "internal-error", "Made-up detail of internal-error.", { errorId: ERROR_ID });
const BUSY = (seconds?: number) => refusal(503, "server-busy", "Made-up detail of server-busy.", {}, seconds);
const TOO_MANY = (seconds?: number) => refusal(429, "too-many-requests", "Made-up detail of too-many-requests.", {}, seconds);
const DOWN = () => refusal(503, "bankid-unavailable", "Made-up detail of bankid-unavailable.", {}, 5);
/** No answer within the call's own 30 seconds, as call() tells it: its timer is outside the clock that the test holds. */
const GAVE_UP = () => new CallFailed({ kind: "timeout" });

/** What the page asks about order 1 once its time has run out: three collects, and no more. */
const LATE = ["collect 1", "collect 1", "collect 1"];

let clock: HeldClock;
let server: BankIdServer;

beforeEach(() => {
  clock = holdOrderClock(START);
  server = bankIdServer();
});

afterEach(() => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
});

/** The part that keeps an order, with the hook's answer at each of its renders. The page is at `path`. */
async function keep({ kind = "other-device", signedIn = vi.fn(() => Promise.resolve()), strict = false, client = fakeClient(server.operations), path = "/login" }: { readonly kind?: OrderKind; readonly signedIn?: () => Promise<void>; readonly strict?: boolean; readonly client?: Operations; readonly path?: string } = {}) {
  const use = loginOrder(client, signedIn, path);
  const shown: OrderState[] = [];
  const rendered: (readonly [OrderKind, OrderState])[] = [];
  let last: OrderControls | undefined;
  let isOnline = true;
  function Keeps({ kind: its }: { readonly kind: OrderKind }) {
    const { online, recheck } = useOnline();
    last = useOrder({ use, kind: its, online, onOffline: recheck });
    useLayoutEffect(() => {
      isOnline = online;
    }, [online]);
    if (shown.at(-1) !== last.state) {
      shown.push(last.state);
    }
    rendered.push([its, last.state]);
    return null;
  }
  const part = (its: OrderKind) => (strict ? <StrictMode><Keeps kind={its} /></StrictMode> : <Keeps kind={its} />);
  const screen = await render(part(kind));
  await settle();
  const now = (): OrderControls => {
    if (last === undefined) {
      throw new Error("The part has not rendered.");
    }
    return last;
  };
  return {
    signedIn,
    /** Each state that the part showed, in order. */
    shown,
    /** The kind and the state of each render, in order. */
    rendered,
    state: () => now().state,
    /** Whether the part has rendered with the browser online. */
    online: () => isOnline,
    /** What a pending order shows: fails when anything else shows. */
    code: () => {
      const { state } = now();
      if (state.phase !== "pending") {
        throw new Error(`No code shows: ${JSON.stringify(state)}`);
      }
      return state;
    },
    /** How the order ended: fails when it has not. */
    ended: () => {
      const { state } = now();
      if (state.phase !== "ended") {
        throw new Error(`The order has not ended: ${JSON.stringify(state)}`);
      }
      return state;
    },
    extend: async () => {
      now().extend();
      await settle();
    },
    retry: async () => {
      now().retry();
      await settle();
    },
    cancel: async () => {
      now().cancel();
      await settle();
    },
    /** The view gives another kind. */
    change: async (its: OrderKind) => {
      await screen.rerender(part(its));
      await settle();
    },
    /** The page goes. */
    leave: async () => {
      await screen.unmount();
      await settle();
    },
  };
}

/** Moves the clock on to `ms` after the test's start at once, as in a tab whose timers the browser slows, and lets the answers come. */
async function jumpTo(ms: number): Promise<void> {
  clock.to(START + ms);
  await settle();
}

describe("asking", () => {
  it("starts an order of the kind as the view opens, and collects a second after its answer and after each collect's", async () => {
    const order = await keep();
    expect(server.newCalls()).toEqual(["start other-device"]);
    await clock.pass(SECOND - 1);
    expect(server.newCalls()).toEqual([]);
    await clock.pass(1);
    expect(server.newCalls()).toEqual(["collect 1"]);
    await clock.pass(3 * SECOND);
    expect(server.newCalls()).toEqual(["collect 1", "collect 1", "collect 1"]);
    expect(order.code().qrData).toBe(qrCode(1, 4));
  });

  it("starts nothing until the start answers, and shows the code that it gives", async () => {
    const started = deferred<undefined>();
    server.start = (order) => started.promise.then(() => order);
    const order = await keep();
    expect(order.state()).toEqual({ phase: "starting" });
    await clock.pass(10 * SECOND);
    expect(server.newCalls()).toEqual(["start other-device"]);
    started.resolve(undefined);
    await settle();
    expect(order.code()).toMatchObject({ qrData: qrCode(1, 0), scanned: false, secondsLeft: 300 });
    expect(order.code().hintCode).toBeUndefined();
  });

  it("never sends two collects at once: a slow one holds the next until a second after its answer", async () => {
    const slow = deferred<undefined>();
    const order = await keep();
    server.collect = (answer) => slow.promise.then(() => answer);
    await clock.pass(12 * SECOND);
    expect(server.newCalls()).toEqual(["start other-device", "collect 1"]);
    // The time goes on meanwhile.
    expect(order.code().secondsLeft).toBe(288);
    slow.resolve(undefined);
    await clock.pass(SECOND - 1);
    expect(server.newCalls()).toEqual([]);
    await clock.pass(1);
    expect(server.newCalls()).toEqual(["collect 1"]);
  });

  it("sends a collect with no nonce with the order's id alone, which the client sends as {}", async () => {
    const collect = vi.spyOn(server.operations, "collectBankIdLogin");
    await keep();
    await clock.pass(SECOND);
    expect(collect.mock.calls.map(([input]) => input)).toEqual([{ orderId: orderId(1) }]);
  });

  it("keeps the hint code of before when an answer has none, and has none before the first", async () => {
    const order = await keep();
    server.collect = (answer) => Promise.resolve(server.collects(1) < 3 ? pending() : server.collects(1) === 3 ? { ...answer, hintCode: "noClient" } : pending());
    await clock.pass(2 * SECOND);
    expect(order.code().hintCode).toBeUndefined();
    await clock.pass(SECOND);
    expect(order.code().hintCode).toBe("noClient");
    await clock.pass(SECOND);
    expect(server.collects(1)).toBe(4);
    expect(order.code().hintCode).toBe("noClient");
    // Such an answer has no code here either: the last one stays.
    expect(order.code().qrData).toBe(qrCode(1, 3));
  });

  it("waits by the browser's own timers, when no test holds them", async () => {
    vi.restoreAllMocks();
    const since = performance.now();
    const order = await keep();
    await vi.waitFor(
      () => {
        expect(server.collects(1)).toBe(2);
      },
      { timeout: 10_000 },
    );
    expect(performance.now() - since).toBeGreaterThan(1_900);
    await order.leave();
  });

  it("starts one order, and asks once a second, when React runs each effect twice, as in development", async () => {
    await keep({ strict: true });
    await clock.pass(2 * SECOND);
    expect(server.newCalls()).toEqual(["start other-device", "collect 1", "collect 1"]);
  });
});

describe("the display time", () => {
  it("is 5 minutes from the first code: it counts each second, and soon after its end the order's asking stops", async () => {
    expect(DISPLAY_MS).toBe(5 * MINUTE);
    server.collect = (answer) => Promise.resolve({ ...answer });
    const order = await keep();
    expect(order.code().secondsLeft).toBe(300);
    await clock.pass(SECOND);
    expect(order.code().secondsLeft).toBe(299);
    await jumpTo(5 * MINUTE - 1);
    expect(order.code().secondsLeft).toBe(1);
    server.newCalls();
    await clock.pass(1);
    expect(order.ended()).toEqual({ phase: "ended", end: { why: "time-out" }, retrying: false });
    // Three more, whose answer may say that the code was scanned in time ("after the time ran out" below).
    await clock.pass(MINUTE);
    expect(server.newCalls()).toEqual(LATE);
    expect(order.ended()).toEqual({ phase: "ended", end: { why: "time-out" }, retrying: false });
  });

  it("is the clock's time, not a count of the page's waits: a slow tab shows what is left", async () => {
    const order = await keep();
    await jumpTo(2 * MINUTE + 400);
    // The wait that was due ends once, and the next one shows the time there is.
    expect(order.code().secondsLeft).toBe(180);
    await clock.pass(SECOND);
    expect(order.code().secondsLeft).toBe(179);
  });

  it("is over when the computer has slept past its end, though no wait went on", async () => {
    const order = await keep();
    clock.sleepTo(START + 10 * MINUTE);
    await clock.pass(SECOND);
    expect(order.ended().end).toEqual({ why: "time-out" });
  });

  describe("that a sleep outlasts, when the next collect is due before the next second starts", () => {
    /** An answer that takes `ms` on the clock that the test holds. */
    const after = <Answer,>(ms: number, answer: () => Promise<Answer>): Promise<Answer> =>
      new Promise<void>((resolve) => {
        orderWait.start(resolve, ms);
      }).then(answer);

    /** An order whose collects take `takes` ms each, in a computer that sleeps from `at` ms after the start, for 15 minutes or until `until`. From then on a collect is answered with `answer`. */
    async function woken(takes: number, at: number, answer: () => Promise<BankIdLoginStatus>, until = at + 15 * MINUTE) {
      const order = await keep();
      server.collect = (made) => after(takes, () => Promise.resolve(made));
      await clock.pass(at);
      expect(order.code().secondsLeft).toBe(300 - Math.floor(at / SECOND));
      server.newCalls();
      server.collect = () => after(takes, answer);
      clock.sleepTo(START + until);
      return order;
    }

    /** The first collect after the sleep is due after 10 ms, and answered before the next second starts; or due after 300 ms, and answered after that. */
    const PHASES = [
      [80, 2_070],
      [400, 3_500],
    ] as const;

    it.each(PHASES)("shows the time-out alone, whatever the server says of an order that nobody scanned: collects of %i ms, and a sleep from %i ms", async (takes, at) => {
      for (const answer of [() => Promise.reject(refusal(422, "sign-in-failed", "Made up.")), () => Promise.resolve(failed("startFailed")), () => Promise.resolve(failed())]) {
        server = bankIdServer();
        const order = await woken(takes, at, answer);
        await clock.pass(MINUTE);
        expect(order.shown.filter(({ phase }) => phase === "ended")).toEqual([{ phase: "ended", end: { why: "time-out" }, retrying: false }]);
        expect(server.newCalls()).toEqual(["collect 1"]);
        await order.leave();
        vi.restoreAllMocks();
        clock = holdOrderClock(START);
      }
    });

    it("does so when that collect is due as the time ends, to the millisecond", async () => {
      // The computer wakes 10 ms before the end, and the collect is due then.
      const order = await woken(80, 2_070, () => Promise.resolve(failed("startFailed")), 5 * MINUTE - 10);
      await clock.pass(MINUTE);
      expect(order.shown.filter(({ phase }) => phase === "ended")).toEqual([{ phase: "ended", end: { why: "time-out" }, retrying: false }]);
    });

    it.each(PHASES)("counts that collect as the first of the three after the time: collects of %i ms, and a sleep from %i ms", async (takes, at) => {
      const order = await woken(takes, at, () => Promise.resolve(pending("outstandingTransaction")));
      await clock.pass(MINUTE);
      expect(server.newCalls()).toEqual(LATE);
      expect(order.ended().end).toEqual({ why: "time-out" });
    });

    it.each(PHASES)("goes on with an order that the person scanned in time: collects of %i ms, and a sleep from %i ms", async (takes, at) => {
      for (const [answer, shows] of [
        [pending("userSign"), { phase: "pending", scanned: true, hintCode: "userSign" }],
        [{ status: "password-step" }, { phase: "password-step" }],
        [failed("userCancel"), { phase: "ended", end: { why: "failed", hintCode: "userCancel" } }],
      ] as const) {
        server = bankIdServer();
        const order = await woken(takes, at, () => Promise.resolve(answer));
        await clock.pass(SECOND);
        expect(order.state()).toMatchObject(shows);
        await order.leave();
        vi.restoreAllMocks();
        clock = holdOrderClock(START);
      }
    });

    it("shows the time-out alone too when the next collect waited for the connection, which comes back first", async () => {
      const order = await keep();
      goOffline();
      await expect.poll(order.online).toBe(false);
      await clock.pass(1_500);
      server.newCalls();
      server.collect = () => Promise.reject(refusal(422, "sign-in-failed", "Made up."));
      clock.sleepTo(START + 15 * MINUTE);
      goOnline();
      await expect.poll(order.online).toBe(true);
      await clock.pass(MINUTE);
      expect(server.newCalls()).toEqual(["collect 1"]);
      expect(order.shown.filter(({ phase }) => phase === "ended")).toEqual([{ phase: "ended", end: { why: "time-out" }, retrying: false }]);
    });

    it("sends no start that waited to be sent again, whose code nobody would see", async () => {
      const order = await keep();
      server.collect = () => after(400, () => Promise.resolve(failed("startFailed")));
      server.start = () => Promise.reject(BUSY(2));
      // The new order's start was refused after 1.4 seconds, and is due again 2 seconds later.
      await clock.pass(3_100);
      expect(order.code().warning).toMatchObject({ status: 503 });
      expect(server.newCalls()).toEqual(["start other-device", "collect 1", "start other-device"]);
      clock.sleepTo(START + 15 * MINUTE);
      await clock.pass(MINUTE);
      expect(server.newCalls()).toEqual([]);
      expect(order.ended().end).toEqual({ why: "time-out" });
    });
  });

  it("does not grow when the computer's clock is set back", async () => {
    const order = await keep();
    await clock.pass(10 * SECOND);
    expect(order.code().secondsLeft).toBe(290);
    clock.sleepTo(START - 60 * MINUTE);
    await clock.pass(2 * SECOND);
    expect(order.code().secondsLeft).toBeLessThanOrEqual(290);
    expect(order.code().secondsLeft).toBeGreaterThanOrEqual(288);
  });

  it("stops once the code is scanned, and the asking goes on", async () => {
    const order = await keep();
    await clock.pass(MINUTE);
    server.collect = () => Promise.resolve(pending("userSign"));
    await clock.pass(SECOND);
    expect(order.code()).toMatchObject({ scanned: true, hintCode: "userSign" });
    expect(order.code().secondsLeft).toBeUndefined();
    server.newCalls();
    await jumpTo(9 * MINUTE);
    expect(order.code().scanned).toBe(true);
    expect(server.newCalls()).toEqual(["collect 1"]);
  });

  it("does not come back after the scan, whatever hint code a later answer has, or none", async () => {
    const order = await keep();
    server.collect = () => Promise.resolve(pending("userSign"));
    await clock.pass(SECOND);
    for (const [hintCode, shown] of [
      ["processing", "processing"],
      [undefined, "processing"],
      ["outstandingTransaction", "outstandingTransaction"],
    ] as const) {
      server.collect = (answer) => Promise.resolve({ status: "pending", qrData: answer.qrData ?? "", ...(hintCode === undefined ? {} : { hintCode }) });
      await clock.pass(SECOND);
      expect(order.code()).toMatchObject({ scanned: true, hintCode: shown });
      expect(order.code().secondsLeft).toBeUndefined();
    }
  });

  it("is only for an order for another device", async () => {
    const order = await keep({ kind: "this-device" });
    expect(server.newCalls()).toEqual(["start this-device returnPath=/login"]);
    expect(order.code().secondsLeft).toBeUndefined();
    await jumpTo(8 * MINUTE);
    expect(order.code().scanned).toBe(false);
    expect(server.collects(1)).toBe(1);
  });
});

describe("Förläng tiden", () => {
  it("cancels the old order, starts a new one of the same kind and gives 5 minutes again, with the old code until the new one comes", async () => {
    const order = await keep();
    await jumpTo(4 * MINUTE + 40 * SECOND);
    server.newCalls();
    const started = deferred<undefined>();
    server.start = (made) => started.promise.then(() => made);
    await order.extend();
    expect(server.newCalls()).toEqual(["cancel 1", "start other-device"]);
    expect(order.code()).toMatchObject({ qrData: qrCode(1, 1), secondsLeft: 300 });
    started.resolve(undefined);
    await settle();
    expect(order.code()).toMatchObject({ qrData: qrCode(2, 0), secondsLeft: 300, hintCode: "outstandingTransaction" });
    await clock.pass(SECOND);
    expect(server.newCalls()).toEqual(["collect 2"]);
    expect(order.code().secondsLeft).toBe(299);
    // Never a look of its own between the two.
    expect(new Set(order.shown.slice(1).map(({ phase }) => phase))).toEqual(new Set(["pending"]));
  });

  it("works ten times in a row, and the time runs out only after the last", async () => {
    const order = await keep();
    for (let times = 1; times <= 10; times += 1) {
      await jumpTo(times * (4 * MINUTE + 45 * SECOND));
      expect(order.code().secondsLeft).toBe(15);
      await order.extend();
      expect(order.code().secondsLeft).toBe(300);
    }
    expect(server.calls.filter((call) => call.startsWith("cancel"))).toEqual(Array.from({ length: 10 }, (_, index) => `cancel ${String(index + 1)}`));
    await jumpTo(10 * (4 * MINUTE + 45 * SECOND) + 5 * MINUTE);
    expect(order.ended().end).toEqual({ why: "time-out" });
  });

  it("drops the old order's late answer, whatever it is", async () => {
    for (const late of [
      () => Promise.resolve(failed()),
      () => Promise.resolve(failed("startFailed")),
      () => Promise.resolve(pending("userSign")),
      () => Promise.reject(refusal(422, "sign-in-failed", "Made up.")),
    ]) {
      server = bankIdServer();
      const collected = deferred<undefined>();
      const order = await keep();
      server.collect = () => collected.promise.then(late);
      await clock.pass(SECOND);
      await order.extend();
      server.collect = (answer) => Promise.resolve(answer);
      collected.resolve(undefined);
      await settle();
      expect(order.code()).toMatchObject({ qrData: qrCode(2, 0), scanned: false });
      server.newCalls();
      await clock.pass(SECOND);
      expect(server.newCalls()).toEqual(["collect 2"]);
      await order.leave();
    }
  });

  it("sends no second start while one runs: the order that comes gets the 5 minutes", async () => {
    const order = await keep();
    await jumpTo(4 * MINUTE + 40 * SECOND);
    const started = deferred<undefined>();
    server.start = (made) => started.promise.then(() => made);
    server.collect = () => Promise.resolve(failed("startFailed"));
    await clock.pass(SECOND);
    expect(server.newCalls().at(-1)).toBe("start other-device");
    await order.extend();
    expect(server.newCalls()).toEqual([]);
    expect(order.code().secondsLeft).toBe(300);
    server.collect = (answer) => Promise.resolve(answer);
    started.resolve(undefined);
    await clock.pass(SECOND);
    expect(server.newCalls()).toEqual(["collect 2"]);
    expect(order.code().secondsLeft).toBe(299);
  });

  it("does nothing once the code is scanned, or the order has ended", async () => {
    const order = await keep();
    server.collect = () => Promise.resolve(pending("userSign"));
    await clock.pass(SECOND);
    server.newCalls();
    await order.extend();
    expect(server.newCalls()).toEqual([]);
    expect(order.code().secondsLeft).toBeUndefined();
    server.collect = () => Promise.resolve(failed("userCancel"));
    await clock.pass(SECOND);
    server.newCalls();
    await order.extend();
    expect(server.newCalls()).toEqual([]);
    expect(order.ended().end).toEqual({ why: "failed", hintCode: "userCancel" });
  });
});

describe("startFailed, which BankID gives for a code that nobody scanned", () => {
  it("starts a new order with no cancel, and shows nothing of it: the same phase, the same hint code, and the time goes on", async () => {
    const order = await keep();
    await clock.pass(29 * SECOND);
    server.collect = (answer, number) => Promise.resolve(number === 1 ? failed("startFailed") : answer);
    const started = deferred<undefined>();
    server.start = (made) => started.promise.then(() => made);
    server.newCalls();
    await clock.pass(SECOND);
    expect(server.newCalls()).toEqual(["collect 1", "start other-device"]);
    expect(order.code()).toMatchObject({ qrData: qrCode(1, 29), hintCode: "outstandingTransaction", secondsLeft: 270 });
    started.resolve(undefined);
    await settle();
    // The new order has no hint code for its first two seconds: the one of before stays.
    server.collect = (answer) => Promise.resolve({ status: "pending", qrData: answer.qrData ?? "" });
    await clock.pass(2 * SECOND);
    expect(server.newCalls()).toEqual(["collect 2", "collect 2"]);
    expect(order.code()).toMatchObject({ qrData: qrCode(2, 2), hintCode: "outstandingTransaction", secondsLeft: 268 });
    const pendings = order.shown.slice(1);
    expect(pendings.every((state) => state.phase === "pending" && !state.scanned)).toBe(true);
  });

  it("does so each time, and the display time runs out all the same", async () => {
    const order = await keep();
    server.collect = () => Promise.resolve(failed("startFailed"));
    await clock.pass(5 * SECOND);
    expect(server.calls.filter((call) => call.startsWith("start"))).toHaveLength(6);
    expect(server.calls.filter((call) => call.startsWith("cancel"))).toEqual([]);
    server.collect = (answer) => Promise.resolve(answer);
    await jumpTo(5 * MINUTE);
    expect(order.ended().end).toEqual({ why: "time-out" });
  });

  it("ends an order for this device, and starts nothing", async () => {
    const order = await keep({ kind: "this-device" });
    server.collect = () => Promise.resolve(failed("startFailed"));
    await clock.pass(SECOND);
    expect(order.ended()).toEqual({ phase: "ended", end: { why: "failed", hintCode: "startFailed" }, retrying: false });
    server.newCalls();
    await clock.pass(10 * SECOND);
    expect(server.newCalls()).toEqual([]);
  });

  it("ends an order whose code was scanned, and starts nothing", async () => {
    const order = await keep();
    server.collect = () => Promise.resolve(pending("userSign"));
    await clock.pass(SECOND);
    server.collect = () => Promise.resolve(failed("startFailed"));
    server.newCalls();
    await clock.pass(10 * SECOND);
    expect(server.newCalls()).toEqual(["collect 1"]);
    expect(order.ended().end).toEqual({ why: "failed", hintCode: "startFailed" });
  });

  it("ends an order whose display time ran out while the collect was under way, and starts nothing", async () => {
    const order = await keep();
    const collected = deferred<BankIdLoginStatus>();
    await jumpTo(4 * MINUTE + 58 * SECOND);
    server.collect = () => collected.promise;
    await clock.pass(5 * SECOND);
    expect(order.ended().end).toEqual({ why: "time-out" });
    server.newCalls();
    collected.resolve(failed("startFailed"));
    await clock.pass(5 * SECOND);
    expect(server.newCalls()).toEqual([]);
    expect(order.ended()).toEqual({ phase: "ended", end: { why: "failed", hintCode: "startFailed" }, retrying: false });
  });

  it("starts nothing past the display time, also before the page has noted its end, as in a tab whose timers are slow", async () => {
    const order = await keep();
    const collected = deferred<BankIdLoginStatus>();
    server.collect = () => collected.promise;
    await clock.pass(SECOND);
    clock.sleepTo(START + 6 * MINUTE);
    server.newCalls();
    collected.resolve(failed("startFailed"));
    await settle();
    expect(server.newCalls()).toEqual([]);
    expect(order.ended().end).toEqual({ why: "failed", hintCode: "startFailed" });
  });
});

describe("a failed order", () => {
  it.each(["userCancel", "cancelled", "expiredTransaction", "certificateErr", "notSupportedByUserApp", "aCodeOfALaterVersion"])("ends with BankID's code %s, and asks no more", async (hintCode) => {
    const order = await keep();
    server.collect = () => Promise.resolve(failed(hintCode));
    await clock.pass(SECOND);
    expect(order.ended()).toEqual({ phase: "ended", end: { why: "failed", hintCode }, retrying: false });
    server.newCalls();
    await clock.pass(MINUTE);
    expect(server.newCalls()).toEqual([]);
  });

  it("ends with no code when NortFox failed it, and starts no order by itself, so two tabs of one browser never cancel each other without end", async () => {
    const order = await keep();
    // Another tab of this browser started an order, and the server failed this one.
    server.collect = () => Promise.resolve(failed());
    await clock.pass(SECOND);
    expect(order.ended().end).toStrictEqual({ why: "failed", hintCode: undefined });
    server.newCalls();
    await clock.pass(MINUTE);
    expect(server.newCalls()).toEqual([]);
  });
});

describe("an order for this device", () => {
  it("has its own token for the BankID app from its start on, through each collect, and no QR code", async () => {
    const order = await keep({ kind: "this-device" });
    expect(order.code()).toEqual({ phase: "pending", scanned: false, autoStartToken: autoStartToken(1) });
    await clock.pass(SECOND);
    expect(order.code()).toEqual({ phase: "pending", scanned: false, autoStartToken: autoStartToken(1), hintCode: "outstandingTransaction" });
    server.collect = () => Promise.resolve(pending("userSign"));
    await clock.pass(SECOND);
    expect(order.code()).toEqual({ phase: "pending", scanned: true, autoStartToken: autoStartToken(1), hintCode: "userSign" });
  });

  it("alone has such a token: that of an order for another device is dropped, should a server ever send one", async () => {
    server.start = (made) => Promise.resolve({ ...made, autoStartToken: autoStartToken(1) });
    const order = await keep();
    await clock.pass(2 * SECOND);
    expect(order.code().qrData).toBe(qrCode(1, 2));
    expect(JSON.stringify(order.shown)).not.toContain(autoStartToken(1));
  });

  it("gives another token with each new order", async () => {
    const order = await keep({ kind: "this-device" });
    server.collect = () => Promise.resolve(failed("userCancel"));
    await clock.pass(SECOND);
    await order.retry();
    expect(order.code().autoStartToken).toBe(autoStartToken(2));
  });

  it.each([
    ["the page's path", "/login", "start this-device returnPath=/login"],
    ["the page's path with its query", "/login?error=sign-in-failed", "start this-device returnPath=/login?error=sign-in-failed"],
    ["none, so that the server takes its own, when it would refuse the page's", `/login?error=${"x".repeat(512)}`, "start this-device"],
  ])("starts with the path that the app comes back to: %s", async (_what, path, start) => {
    const order = await keep({ kind: "this-device", path });
    expect(server.newCalls()).toEqual([start]);
    server.collect = () => Promise.resolve(failed("userCancel"));
    await clock.pass(SECOND);
    server.newCalls();
    await order.retry();
    expect(server.newCalls()).toEqual([start]);
  });

  describe("while the person is in the BankID app, so that the page is hidden, or stands still", () => {
    /** The page's visibility, as the browser says it, with its event. */
    function setVisibility(state: "visible" | "hidden"): void {
      vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    }

    afterEach(() => {
      vi.restoreAllMocks();
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    });

    /** An order with a collect that leaves after a second, and that fails 25 seconds later, before a call's own time is out: `meanwhile` runs 10 seconds into it. */
    async function collectFails(kind: OrderKind, before: () => void, meanwhile: () => void) {
      const order = await keep({ kind });
      before();
      const under = deferred<BankIdLoginStatus>();
      server.collect = () => under.promise;
      await clock.pass(11 * SECOND);
      meanwhile();
      await clock.pass(15 * SECOND);
      server.collect = () => Promise.reject(SERVER_FAILED());
      under.reject(dropped());
      await settle();
      return order;
    }

    const nothing = () => undefined;

    it.each([
      ["went away while the call ran", nothing, () => { setVisibility("hidden"); }],
      ["came back while the call ran", () => { setVisibility("hidden"); }, () => { setVisibility("visible"); }],
      ["was hidden all through the call", () => { setVisibility("hidden"); }, nothing],
    ])("counts no failure of a call as the server's when the page %s: the person who comes back has 30 seconds more", async (_what, before, meanwhile) => {
      const order = await collectFails("this-device", before, meanwhile);
      setVisibility("visible");
      await clock.pass(29 * SECOND);
      expect(order.state().phase).toBe("pending");
      await clock.pass(2 * SECOND);
      expect(order.ended().end).toMatchObject({ why: "call", failure: { kind: "server-failed" } });
    });

    it("ends no order at a call whose own time ran out meanwhile", async () => {
      const order = await keep({ kind: "this-device" });
      setVisibility("hidden");
      server.collect = () => Promise.reject(GAVE_UP());
      await clock.pass(SECOND);
      expect(order.state().phase).toBe("pending");
      setVisibility("visible");
      server.collect = (answer) => Promise.resolve(answer);
      server.newCalls();
      await clock.pass(SECOND);
      expect(server.newCalls()).toEqual(["collect 1"]);
      expect(order.code().hintCode).toBe("outstandingTransaction");
    });

    it.each([
      ["of a page that the person has looked at all the time", "this-device", nothing],
      ["of a page that was hidden before the call left, and no more then", "this-device", () => { setVisibility("hidden"); clock.to(START + 500); setVisibility("visible"); }],
      ["of an order for another device, whose person is no less there when the page is hidden", "other-device", () => { setVisibility("hidden"); }],
    ] as const)("counts the failures %s", async (_what, kind, before) => {
      const order = await collectFails(kind, before, nothing);
      await clock.pass(4 * SECOND);
      expect(order.state().phase).toBe("pending");
      await clock.pass(2 * SECOND);
      expect(order.ended().end.why).toBe("call");
    });

    it("hears nothing more once it has gone", async () => {
      const heard = vi.spyOn(document, "removeEventListener");
      const order = await keep({ kind: "this-device" });
      await order.leave();
      expect(heard.mock.calls.map(([name]) => name)).toContain("visibilitychange");
    });
  });
});

describe("the nonce of an order for this device", () => {
  /** A collect of the order `number` that has its own nonce. */
  const withNonce = (number: number) => `collect ${String(number)} nonce=${nonceOfOrder(number)}`;

  /** The tab that the BankID app opened gives the nonce of the order `number`: whether this page says that it has it. */
  async function give(number: number, purpose = "login"): Promise<boolean> {
    const tab = anotherBankIdTab();
    tab.say({ purpose, nonce: nonceOfOrder(number) });
    // The nonce first, and then the page's answer to it.
    await allHeard();
    await allHeard();
    return tab.heard.some((data) => JSON.stringify(data) === JSON.stringify({ taken: nonceOfOrder(number) }));
  }

  /** The new tab, where the person waits, reminds the page of its order. */
  async function remind(purpose = "login"): Promise<void> {
    anotherBankIdTab().say({ purpose, waits: true });
    await allHeard();
    await settle();
  }

  it("goes with a collect as it comes, and with every one from then on until the order ends, one after a failure or a wait too", async () => {
    const order = await keep({ kind: "this-device" });
    await clock.pass(SECOND);
    server.newCalls();
    clock.to(START + 1.4 * SECOND);
    expect(await give(1)).toBe(true);
    expect(server.newCalls()).toEqual([withNonce(1)]);
    // A second after that answer, and not after the one before it.
    await clock.pass(SECOND - 1);
    expect(server.newCalls()).toEqual([]);
    await clock.pass(1);
    expect(server.newCalls()).toEqual([withNonce(1)]);
    await clock.pass(SECOND);
    expect(server.newCalls()).toEqual([withNonce(1)]);
    server.collect = () => Promise.reject(SERVER_FAILED());
    await clock.pass(SECOND);
    server.collect = () => Promise.reject(BUSY(3));
    await clock.pass(SECOND);
    server.collect = () => Promise.resolve(pending("userSign"));
    await clock.pass(3 * SECOND);
    expect(server.newCalls()).toEqual([withNonce(1), withNonce(1), withNonce(1)]);
    server.collect = () => Promise.resolve({ status: "complete" });
    await clock.pass(SECOND);
    expect(server.newCalls()).toEqual([withNonce(1)]);
    expect(order.signedIn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(order.shown)).not.toContain(nonceOfOrder(1));
  });

  it.each<readonly [string, (under: ReturnType<typeof deferred<BankIdLoginStatus>>) => void]>([
    ["has its answer", (under) => { under.resolve(pending("userSign")); }],
    ["has failed", (under) => { under.reject(dropped()); }],
    [
      "has failed in a hidden page, whose calls a phone may drop",
      (under) => {
        vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
        under.reject(dropped());
      },
    ],
  ])("goes as soon as a collect that was under way as it came %s, and never beside it; the page then waits its second again", async (_how, ends) => {
    await keep({ kind: "this-device" });
    const under = deferred<BankIdLoginStatus>();
    server.collect = () => under.promise;
    await clock.pass(SECOND);
    server.newCalls();
    expect(await give(1)).toBe(true);
    expect(await give(1)).toBe(true);
    expect(server.newCalls()).toEqual([]);
    server.collect = (answer) => Promise.resolve(answer);
    ends(under);
    await settle();
    expect(server.newCalls()).toEqual([withNonce(1)]);
    await clock.pass(SECOND - 1);
    expect(server.newCalls()).toEqual([]);
    await clock.pass(1);
    expect(server.newCalls()).toEqual([withNonce(1)]);
  });

  it.each([
    ["a 429 that asks for 5 seconds", () => TOO_MANY(5), 5],
    ["a 503 that asks for 5 seconds", () => BUSY(5), 5],
    ["a 429 that asks for a second", () => TOO_MANY(1), 1],
    ["a 503 that gives no time", () => BUSY(), 1],
  ])("waits out the time after %s", async (_what, refused, seconds) => {
    await keep({ kind: "this-device" });
    server.collect = () => Promise.reject(refused());
    await clock.pass(SECOND);
    server.newCalls();
    expect(await give(1)).toBe(true);
    await clock.pass(seconds * SECOND - 1);
    expect(server.newCalls()).toEqual([]);
    await clock.pass(1);
    expect(server.newCalls()).toEqual([withNonce(1)]);
  });

  it("goes at once when it comes to a page whose wait is over already, as in a tab that no one sees, whose waits the browser holds back", async () => {
    await keep({ kind: "this-device" });
    server.collect = () => Promise.reject(BUSY(5));
    await clock.pass(SECOND);
    server.newCalls();
    clock.holdBackTo(START + 6 * SECOND);
    expect(await give(1)).toBe(true);
    expect(server.newCalls()).toEqual([withNonce(1)]);
  });

  it("takes no time from the 30 seconds of the server's failures, though the page asks sooner for it", async () => {
    const order = await keep({ kind: "this-device" });
    server.collect = () => Promise.reject(SERVER_FAILED());
    await clock.pass(SECOND);
    expect(await give(1)).toBe(true);
    await settle();
    expect(server.collects(1)).toBe(2);
    await clock.pass(29 * SECOND);
    expect(order.state().phase).toBe("pending");
    await clock.pass(SECOND);
    expect(order.ended().end.why).toBe("call");
  });

  it("goes with a collect at a reminder of the new tab's once the page's own wait is over, and at none before that, so the page never asks more often than by itself", async () => {
    await keep({ kind: "this-device" });
    expect(await give(1)).toBe(true);
    server.newCalls();
    await remind();
    expect(server.newCalls()).toEqual([]);
    clock.holdBackTo(START + SECOND - 1);
    await remind();
    expect(server.newCalls()).toEqual([]);
    clock.holdBackTo(START + 40 * SECOND);
    await remind("verification");
    expect(server.newCalls()).toEqual([]);
    const under = deferred<BankIdLoginStatus>();
    server.collect = () => under.promise;
    await remind();
    await remind();
    expect(server.newCalls()).toEqual([withNonce(1)]);
    server.collect = () => Promise.reject(BUSY(5));
    under.resolve(pending());
    await settle();
    await remind();
    expect(server.newCalls()).toEqual([]);
    await clock.pass(SECOND);
    expect(server.newCalls()).toEqual([withNonce(1)]);
    // The time that a refusal asked for holds here too.
    clock.holdBackTo(START + 45 * SECOND);
    await remind();
    expect(server.newCalls()).toEqual([]);
    clock.holdBackTo(START + 46 * SECOND);
    await remind();
    expect(server.newCalls()).toEqual([withNonce(1)]);
  });

  it("asks nothing at a reminder when no order waits for the server's answer: one that has ended, and one while the browser is offline", async () => {
    const order = await keep({ kind: "this-device" });
    goOffline();
    await expect.poll(order.online).toBe(false);
    await clock.pass(SECOND);
    server.newCalls();
    clock.holdBackTo(START + 40 * SECOND);
    await remind();
    expect(server.newCalls()).toEqual([]);
    goOnline();
    await settle();
    expect(server.newCalls()).toEqual(["collect 1"]);
    server.collect = () => Promise.resolve(failed("userCancel"));
    await clock.pass(SECOND);
    server.newCalls();
    clock.holdBackTo(START + 80 * SECOND);
    await remind();
    expect(server.newCalls()).toEqual([]);
  });

  it("goes with the next collect when it comes while one is under way, and once the browser is online when it comes before", async () => {
    const order = await keep({ kind: "this-device" });
    const under = deferred<BankIdLoginStatus>();
    server.collect = () => under.promise;
    await clock.pass(SECOND);
    expect(await give(1)).toBe(true);
    server.collect = (answer) => Promise.resolve(answer);
    goOffline();
    await expect.poll(order.online).toBe(false);
    under.resolve(pending("userSign"));
    await clock.pass(2 * SECOND);
    expect(server.newCalls()).toEqual(["start this-device returnPath=/login", "collect 1"]);
    goOnline();
    await settle();
    expect(server.newCalls()).toEqual([withNonce(1)]);
  });

  it("is the order's own: a new order starts without one, and gets its own", async () => {
    const order = await keep({ kind: "this-device" });
    expect(await give(1)).toBe(true);
    server.collect = () => Promise.resolve(failed("userCancel"));
    await clock.pass(SECOND);
    server.collect = (answer) => Promise.resolve(answer);
    await order.retry();
    await clock.pass(SECOND);
    expect(server.newCalls()).toEqual(["start this-device returnPath=/login", withNonce(1), withNonce(1), "start this-device returnPath=/login", "collect 2"]);
    expect(await give(2)).toBe(true);
    await clock.pass(SECOND);
    expect(server.newCalls()).toEqual([withNonce(2), withNonce(2)]);
  });

  it("is refused with the login's failure when it is not the order's, and the page asks no more", async () => {
    const order = await keep({ kind: "this-device" });
    expect(await give(7)).toBe(true);
    server.collect = () => Promise.reject(refusal(422, "sign-in-failed", "Made-up detail of sign-in-failed."));
    await clock.pass(SECOND);
    expect(order.ended().end).toMatchObject({ why: "call", failure: { kind: "refused", problem: { code: "sign-in-failed" } } });
    server.newCalls();
    await clock.pass(MINUTE);
    expect(server.newCalls()).toEqual([]);
  });

  it.each<readonly [string, () => Promise<unknown>]>([
    ["is for another device", () => keep()],
    [
      "has not answered its start",
      () => {
        server.start = () => new Promise(() => undefined);
        return keep({ kind: "this-device" });
      },
    ],
    [
      "has failed",
      async () => {
        await keep({ kind: "this-device" });
        server.collect = () => Promise.resolve(failed("userCancel"));
        await clock.pass(SECOND);
      },
    ],
    [
      "follows a failed one, and has not answered its start",
      async () => {
        const order = await keep({ kind: "this-device" });
        server.collect = () => Promise.resolve(failed("userCancel"));
        await clock.pass(SECOND);
        server.start = () => new Promise(() => undefined);
        await order.retry();
      },
    ],
    [
      "waits for the person's password",
      async () => {
        await keep({ kind: "this-device" });
        server.collect = () => Promise.resolve({ status: "password-step" });
        await clock.pass(SECOND);
      },
    ],
    [
      "is complete",
      async () => {
        await keep({ kind: "this-device", signedIn: () => new Promise(() => undefined) });
        server.collect = () => Promise.resolve({ status: "complete" });
        await clock.pass(SECOND);
      },
    ],
    [
      "was cancelled",
      async () => {
        const order = await keep({ kind: "this-device" });
        await order.cancel();
      },
    ],
    [
      "was cancelled before its start had answered",
      async () => {
        const started = deferred<undefined>();
        server.start = (made) => started.promise.then(() => made);
        const order = await keep({ kind: "this-device" });
        await order.cancel();
        started.resolve(undefined);
        await settle();
      },
    ],
    [
      "gave way to one for another device",
      async () => {
        const order = await keep({ kind: "this-device" });
        await order.cancel();
        await order.change("other-device");
      },
    ],
    [
      "went with its page",
      async () => {
        const order = await keep({ kind: "this-device" });
        await order.leave();
      },
    ],
  ])("is not taken for an order that %s", async (_what, bring) => {
    await bring();
    expect(await give(1)).toBe(false);
    server.newCalls();
    await clock.pass(2 * SECOND);
    expect(server.newCalls().filter((called) => called.includes("nonce"))).toEqual([]);
  });

  it("of a verification does not come to a sign-in", async () => {
    await keep({ kind: "this-device" });
    expect(await give(1, "verification")).toBe(false);
    expect(await give(1)).toBe(true);
  });

  it("comes once to an order in React's development mode, which opens a page twice", async () => {
    await keep({ kind: "this-device", strict: true });
    const tab = anotherBankIdTab();
    tab.say({ purpose: "login", nonce: nonceOfOrder(1) });
    await expect.poll(() => tab.heard).toEqual([{ taken: nonceOfOrder(1) }]);
    await allHeard();
    expect(tab.heard.filter((data) => typeof data === "object")).toHaveLength(1);
  });
});

describe("a failure in the middle of an order", () => {
  it.each([
    ["a 500", SERVER_FAILED],
    ["no answer while the browser is online", dropped],
  ])("keeps the last code after %s, and asks again the next second", async (_what, failure) => {
    const order = await keep();
    await clock.pass(2 * SECOND);
    server.collect = () => Promise.reject(failure());
    server.newCalls();
    await clock.pass(3 * SECOND);
    expect(server.newCalls()).toEqual(["collect 1", "collect 1", "collect 1"]);
    expect(order.code()).toMatchObject({ qrData: qrCode(1, 2), secondsLeft: 295 });
    server.collect = () => Promise.resolve(failed("userCancel"));
    await clock.pass(SECOND);
    expect(order.ended().end).toEqual({ why: "failed", hintCode: "userCancel" });
  });

  it("shows the server's failure after 30 seconds of these in a row, counted from when the first of them left, and asks no more", async () => {
    expect(FAILS_FOR_MS).toBe(30 * SECOND);
    const order = await keep();
    server.collect = () => Promise.reject(SERVER_FAILED());
    await clock.pass(30 * SECOND);
    expect(order.code().qrData).toBe(qrCode(1, 0));
    await clock.pass(SECOND);
    expect(order.ended()).toEqual({ phase: "ended", end: { why: "call", failure: { kind: "server-failed", errorId: ERROR_ID } }, retrying: false });
    server.newCalls();
    await clock.pass(MINUTE);
    expect(server.newCalls()).toEqual([]);
  });

  it("counts them from when the first of them left, not from its answer: three that fail after 12 seconds each are enough", async () => {
    const order = await keep();
    let slow = deferred<BankIdLoginStatus>();
    server.collect = () => {
      slow = deferred<BankIdLoginStatus>();
      return slow.promise;
    };
    await clock.pass(SECOND);
    for (const phase of ["pending", "pending", "ended"]) {
      expect(server.newCalls().at(-1)).toBe("collect 1");
      await clock.pass(12 * SECOND);
      slow.reject(SERVER_FAILED());
      await settle();
      expect(order.state().phase).toBe(phase);
      await clock.pass(SECOND);
    }
    expect(server.collects(1)).toBe(3);
  });

  it.each<[string, () => Promise<BankIdLoginStatus>]>([
    ["an answer", () => Promise.resolve(pending("outstandingTransaction"))],
    ["a refusal that asks to wait", () => Promise.reject(BUSY(1))],
  ])("counts the 30 seconds anew after %s between two failures", async (_what, between) => {
    const order = await keep();
    server.collect = () => (server.collects(1) === 25 ? between() : Promise.reject(SERVER_FAILED()));
    await clock.pass(50 * SECOND);
    expect(order.state().phase).toBe("pending");
    await clock.pass(6 * SECOND);
    expect(order.ended().end.why).toBe("call");
  });

  it("shows it at once when a collect got no answer in its own 30 seconds", async () => {
    const order = await keep();
    server.collect = () => Promise.reject(GAVE_UP());
    await clock.pass(SECOND);
    expect(order.ended().end).toEqual({ why: "call", failure: { kind: "timeout" } });
  });

  describe("that a sleep of the computer or a frozen tab makes", () => {
    /** An order with a collect that leaves 6 seconds after the start, is under way while the page sleeps for a minute, and fails as it wakes. */
    async function wokenWith(failure: () => Error, hintCode: string) {
      const order = await keep();
      server.collect = (answer) => Promise.resolve({ ...answer, hintCode });
      await clock.pass(5 * SECOND);
      const under = deferred<BankIdLoginStatus>();
      server.collect = () => under.promise;
      await clock.pass(SECOND);
      clock.sleepTo(START + MINUTE + 6 * SECOND);
      server.newCalls();
      under.reject(failure());
      await settle();
      return order;
    }

    it.each([
      ["dropped the request", dropped],
      ["let the call's own time run out", GAVE_UP],
    ])("ends no order at the one failure that it %s with: the page asks again the next second, whether the code is scanned or not", async (_what, failure) => {
      for (const hintCode of ["outstandingTransaction", "userSign"]) {
        server = bankIdServer();
        const order = await wokenWith(failure, hintCode);
        expect(order.code(), hintCode).toMatchObject({ hintCode, scanned: hintCode === "userSign" });
        server.collect = (answer) => Promise.resolve({ ...answer, hintCode });
        await clock.pass(SECOND);
        expect(server.newCalls(), hintCode).toEqual(["collect 1"]);
        expect(order.state().phase, hintCode).toBe("pending");
        await order.leave();
        vi.restoreAllMocks();
        clock = holdOrderClock(START);
      }
    });

    it("counts the 30 seconds from the wake, when the server fails after it too", async () => {
      const order = await wokenWith(dropped, "userSign");
      server.collect = () => Promise.reject(SERVER_FAILED());
      await clock.pass(30 * SECOND);
      expect(order.state().phase).toBe("pending");
      await clock.pass(SECOND);
      expect(order.ended().end).toMatchObject({ why: "call", failure: { kind: "server-failed" } });
    });

    it("counts no sleep between two collects either", async () => {
      const order = await keep();
      server.collect = () => Promise.reject(SERVER_FAILED());
      await clock.pass(10 * SECOND);
      clock.sleepTo(START + 2 * MINUTE);
      // Ten collects have failed, over 9 seconds, and 21 seconds more make 30.
      await clock.pass(20 * SECOND);
      expect(order.state().phase).toBe("pending");
      await clock.pass(SECOND);
      expect(order.ended().end).toMatchObject({ why: "call", failure: { kind: "server-failed" } });
    });

    it("is told apart from a server that gives no answer in the call's 30 seconds, whose failure comes up to a second late", async () => {
      for (const [ms, failure, phase] of [
        [31 * SECOND, GAVE_UP, "ended"],
        [31 * SECOND + 1, GAVE_UP, "pending"],
        // Any other failure of a call comes within its own 30 seconds in a page that runs.
        [30 * SECOND, dropped, "ended"],
        [30 * SECOND + 1, dropped, "pending"],
      ] as const) {
        server = bankIdServer();
        const order = await keep();
        const under = deferred<BankIdLoginStatus>();
        server.collect = () => under.promise;
        await clock.pass(SECOND + ms);
        under.reject(failure());
        await settle();
        expect(order.state().phase, `${String(ms)} ${failure.name}`).toBe(phase);
        await order.leave();
        vi.restoreAllMocks();
        clock = holdOrderClock(START);
      }
    });
  });

  it("asks nothing while the browser is offline, and asks at once when it is online again; the time goes on", async () => {
    const order = await keep();
    await clock.pass(2 * SECOND);
    server.newCalls();
    goOffline();
    await clock.pass(40 * SECOND);
    expect(server.newCalls()).toEqual([]);
    expect(order.code()).toMatchObject({ qrData: qrCode(1, 2), secondsLeft: 258 });
    goOnline();
    await settle();
    expect(server.newCalls()).toEqual(["collect 1"]);
    await clock.pass(SECOND);
    expect(server.newCalls()).toEqual(["collect 1"]);
  });

  it("sends the collect that waited for the connection once, however often the browser comes back", async () => {
    await keep();
    goOffline();
    await clock.pass(2 * SECOND);
    server.newCalls();
    goOnline();
    await settle();
    goOffline();
    await settle();
    goOnline();
    await settle();
    expect(server.newCalls()).toEqual(["collect 1"]);
  });

  it("sends nothing as the browser comes back after the time ran out", async () => {
    const order = await keep();
    goOffline();
    await clock.pass(2 * SECOND);
    await jumpTo(5 * MINUTE);
    expect(order.ended().end).toEqual({ why: "time-out" });
    server.newCalls();
    goOnline();
    await clock.pass(5 * SECOND);
    expect(server.newCalls()).toEqual([]);
  });

  it("lets no collect leave from the moment that the page shows that the browser is offline", async () => {
    const use = loginOrder(fakeClient(server.operations), () => Promise.resolve(), "/login");
    function Page() {
      const { online, recheck } = useOnline();
      useOrder({ use, kind: "other-device", online, onOffline: recheck });
      useLayoutEffect(() => {
        if (!online) {
          // The page has just changed, and the next collect is due at once.
          clock.to(START + SECOND);
        }
      }, [online]);
      return null;
    }
    await render(<Page />);
    await settle();
    expect(server.newCalls()).toEqual(["start other-device"]);
    goOffline();
    await expect.poll(() => Date.now()).toBe(START + SECOND);
    expect(server.newCalls()).toEqual([]);
    goOnline();
    await expect.poll(() => server.newCalls()).toEqual(["collect 1"]);
  });

  it("takes a collect that fails as the browser goes offline for no failure of the server's", async () => {
    const order = await keep();
    server.collect = () => {
      // The browser is offline, and its event has not come yet.
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      return Promise.reject(dropped());
    };
    await clock.pass(SECOND);
    server.newCalls();
    await clock.pass(40 * SECOND);
    expect(server.newCalls()).toEqual([]);
    server.collect = () => Promise.reject(dropped());
    goOnline();
    await clock.pass(SECOND);
    expect(server.newCalls()).toEqual(["collect 1", "collect 1"]);
    // 41 seconds after the first failure, but the first of the server's has just come.
    expect(order.state().phase).toBe("pending");
  });

  it("asks again after a second when the browser was online again before the page could hear that it was not", async () => {
    await keep();
    const online = vi.spyOn(navigator, "onLine", "get");
    server.collect = (answer) => {
      if (server.collects(1) > 1) {
        return Promise.resolve(answer);
      }
      online.mockReturnValueOnce(false);
      return Promise.reject(dropped());
    };
    await clock.pass(SECOND);
    server.newCalls();
    await clock.pass(SECOND);
    expect(server.newCalls()).toEqual(["collect 1"]);
  });

  it.each([
    ["429", TOO_MANY, 429, "too-many-requests"],
    ["503 server-busy", BUSY, 503, "server-busy"],
  ])("shows a %s as a warning beside the last code, and asks again after its Retry-After", async (_what, wait, status, code) => {
    const order = await keep();
    await clock.pass(SECOND);
    server.collect = () => Promise.reject(wait(7));
    await clock.pass(SECOND);
    expect(order.code()).toMatchObject({ qrData: qrCode(1, 1), warning: { kind: "refused", status, retryAfterSeconds: 7, problem: { code } } });
    server.collect = (answer) => Promise.resolve(answer);
    server.newCalls();
    await clock.pass(7 * SECOND - 1);
    expect(server.newCalls()).toEqual([]);
    expect(order.code().warning).toBeDefined();
    await clock.pass(1);
    expect(server.newCalls()).toEqual(["collect 1"]);
    // The next answer takes the warning away.
    expect(order.code().warning).toBeUndefined();
    expect(order.code().qrData).toBe(qrCode(1, 3));
  });

  it.each([
    ["no time", undefined],
    ["none left to wait", 0],
  ])("asks again after a second, and never sooner, when a refusal that asks to wait gives %s", async (_what, seconds) => {
    await keep();
    server.collect = () => Promise.reject(TOO_MANY(seconds));
    await clock.pass(3 * SECOND);
    expect(server.newCalls()).toEqual(["start other-device", "collect 1", "collect 1", "collect 1"]);
  });

  it.each([
    ["502 bankid-failed", 502, "bankid-failed", "refused"],
    ["422 bankid-unknown-person", 422, "bankid-unknown-person", "refused"],
    ["422 sign-in-failed", 422, "sign-in-failed", "refused"],
    ["422 bankid-not-configured", 422, "bankid-not-configured", "refused"],
    ["400 invalid-request", 400, "invalid-request", "refused"],
    ["403 origin-refused", 403, "origin-refused", "not-allowed"],
  ])("takes %s at a collect for final", async (_what, status, code, kind) => {
    const order = await keep();
    server.collect = () => Promise.reject(refusal(status, code, "Made up."));
    await clock.pass(SECOND);
    expect(order.ended()).toMatchObject({ end: { why: "call", failure: { kind, problem: { code } } }, retrying: false });
    server.newCalls();
    await clock.pass(MINUTE);
    expect(server.newCalls()).toEqual([]);
  });
});

describe("a start that fails", () => {
  it("tries again after Retry-After while BankID is down, shows nothing of the first two, and ends at the third in a row", async () => {
    server.start = () => Promise.reject(DOWN());
    const order = await keep();
    await clock.pass(5 * SECOND - 1);
    expect(server.newCalls()).toEqual(["start other-device"]);
    await clock.pass(1);
    expect(server.newCalls()).toEqual(["start other-device"]);
    expect(order.shown).toEqual([{ phase: "starting" }]);
    await clock.pass(5 * SECOND);
    expect(server.newCalls()).toEqual(["start other-device"]);
    expect(order.ended()).toMatchObject({ end: { why: "call", failure: { status: 503, problem: { code: "bankid-unavailable" } } }, retrying: false });
    await clock.pass(MINUTE);
    expect(server.newCalls()).toEqual([]);
  });

  it("counts only those in a row: another refusal between them starts the count again", async () => {
    let starts = 0;
    server.start = () => {
      starts += 1;
      return Promise.reject(starts === 3 ? TOO_MANY(5) : DOWN());
    };
    const order = await keep();
    await clock.pass(20 * SECOND);
    expect(server.newCalls()).toHaveLength(5);
    expect(order.state().phase).toBe("starting");
    await clock.pass(5 * SECOND);
    expect(order.ended().end.why).toBe("call");
  });

  it("shows a 429 as a warning, and starts again after its Retry-After", async () => {
    server.start = (made) => (server.calls.length === 1 ? Promise.reject(TOO_MANY(3)) : Promise.resolve(made));
    const order = await keep();
    expect(order.state()).toMatchObject({ phase: "starting", warning: { status: 429 } });
    await clock.pass(3 * SECOND);
    expect(server.newCalls()).toEqual(["start other-device", "start other-device"]);
    expect(order.code()).toMatchObject({ qrData: qrCode(2, 0), secondsLeft: 300 });
    expect(order.code().warning).toBeUndefined();
  });

  it("shows a new order's 429 as a warning beside the old code, and takes it away as that order's start answers", async () => {
    const order = await keep();
    await jumpTo(4 * MINUTE + 40 * SECOND);
    server.start = (made) => (server.calls.filter((call) => call.startsWith("start")).length === 2 ? Promise.reject(TOO_MANY(3)) : Promise.resolve(made));
    await order.extend();
    expect(order.code()).toMatchObject({ qrData: qrCode(1, 1), warning: { status: 429 } });
    server.newCalls();
    await clock.pass(3 * SECOND);
    // The next collect, which would take it away too, is a second from now.
    expect(server.newCalls()).toEqual(["start other-device"]);
    expect(order.code().qrData).toBe(qrCode(3, 0));
    expect(order.code().warning).toBeUndefined();
  });

  it.each([
    ["a 500", SERVER_FAILED, { kind: "server-failed", errorId: ERROR_ID }],
    ["no answer", dropped, { kind: "server-failed" }],
    ["a time-out", GAVE_UP, { kind: "timeout" }],
    ["502 bankid-failed", () => refusal(502, "bankid-failed", "Made up."), { kind: "refused", status: 502 }],
    ["422 bankid-not-configured", () => refusal(422, "bankid-not-configured", "Made up."), { kind: "refused", status: 422 }],
    ["a 403", () => refusal(403, "origin-refused", "Made up."), { kind: "not-allowed" }],
  ])("ends at once with %s, since no order has a code to keep", async (_what, failure, shown) => {
    server.start = () => Promise.reject(failure());
    const order = await keep();
    expect(order.ended()).toMatchObject({ end: { why: "call", failure: shown }, retrying: false });
    server.newCalls();
    await clock.pass(MINUTE);
    expect(server.newCalls()).toEqual([]);
  });

  it("ends at once also when the page slept while it ran, since no order has a code to keep", async () => {
    const started = deferred<BankIdOrder>();
    server.start = () => started.promise;
    const order = await keep();
    clock.sleepTo(START + 2 * MINUTE);
    started.reject(dropped());
    await settle();
    expect(order.ended().end).toMatchObject({ why: "call", failure: { kind: "server-failed" } });
  });

  it("starts once the browser is online again, when it went offline", async () => {
    server.start = (made) => {
      if (server.calls.length > 1) {
        return Promise.resolve(made);
      }
      goOffline();
      return Promise.reject(dropped());
    };
    const order = await keep();
    await clock.pass(10 * SECOND);
    expect(order.state()).toEqual({ phase: "starting" });
    expect(server.newCalls()).toEqual(["start other-device"]);
    goOnline();
    await settle();
    expect(server.newCalls()).toEqual(["start other-device"]);
    expect(order.code().secondsLeft).toBe(300);
  });

  it("ends the silent new order the same way", async () => {
    const order = await keep();
    server.collect = () => Promise.resolve(failed("startFailed"));
    server.start = () => Promise.reject(SERVER_FAILED());
    await clock.pass(SECOND);
    expect(order.ended().end).toMatchObject({ why: "call", failure: { kind: "server-failed" } });
  });
});

describe("Försök igen", () => {
  /** An order that has ended with BankID's userCancel. */
  async function cancelledInTheApp() {
    const order = await keep();
    await clock.pass(MINUTE);
    server.collect = () => Promise.resolve(failed("userCancel"));
    await clock.pass(SECOND);
    server.collect = () => Promise.resolve(pending());
    server.newCalls();
    return order;
  }

  it("starts a new order of the same kind with 5 minutes and no hint code, and keeps what shows until its answer", async () => {
    const order = await cancelledInTheApp();
    const started = deferred<undefined>();
    server.start = (made) => started.promise.then(() => made);
    await order.retry();
    // The order has failed, so there is nothing to cancel.
    expect(server.newCalls()).toEqual(["start other-device"]);
    expect(order.state()).toEqual({ phase: "ended", end: { why: "failed", hintCode: "userCancel" }, retrying: true });
    await order.retry();
    expect(server.newCalls()).toEqual([]);
    started.resolve(undefined);
    await settle();
    expect(order.code()).toMatchObject({ qrData: qrCode(2, 0), secondsLeft: 300, scanned: false });
    expect(order.code().hintCode).toBeUndefined();
  });

  it("does nothing while an order runs", async () => {
    const order = await keep();
    server.newCalls();
    await order.retry();
    expect(server.newCalls()).toEqual([]);
  });

  it("does nothing more while its start waits to be sent again", async () => {
    const order = await cancelledInTheApp();
    server.start = () => Promise.reject(DOWN());
    await order.retry();
    await order.retry();
    expect(server.newCalls()).toEqual(["start other-device"]);
    expect(order.ended().retrying).toBe(true);
    server.start = (made) => Promise.resolve(made);
    await clock.pass(5 * SECOND);
    expect(server.newCalls()).toEqual(["start other-device"]);
    expect(order.code().secondsLeft).toBe(300);
  });

  it("sends no cancel after the time ran out, since the start cancels the order at the server, and drops the old one's answer", async () => {
    const order = await keep();
    const collected = deferred<BankIdLoginStatus>();
    server.collect = (answer, number) => (number === 1 ? collected.promise : Promise.resolve(answer));
    await jumpTo(5 * MINUTE);
    server.newCalls();
    await order.retry();
    expect(server.newCalls()).toEqual(["start other-device"]);
    collected.resolve(failed());
    await clock.pass(SECOND);
    expect(server.newCalls()).toEqual(["collect 2"]);
    expect(order.code()).toMatchObject({ qrData: qrCode(2, 1), secondsLeft: 299 });
  });

  it.each([
    ["the server's failure", GAVE_UP],
    ["a 403, which says nothing of the order", () => refusal(403, "origin-refused", "Made up.")],
  ])("cancels the order that it still holds after %s, and starts a new one", async (_what, failure) => {
    const order = await keep();
    server.collect = () => Promise.reject(failure());
    await clock.pass(SECOND);
    server.newCalls();
    await order.retry();
    expect(server.newCalls()).toEqual(["cancel 1", "start other-device"]);
  });

  it("sends no cancel after a refusal, which says that the order works no more", async () => {
    const order = await keep();
    server.collect = () => Promise.reject(refusal(502, "bankid-failed", "Made up."));
    await clock.pass(SECOND);
    server.newCalls();
    await order.retry();
    expect(server.newCalls()).toEqual(["start other-device"]);
  });

  it("takes the start that runs, when the time ran out before it answered", async () => {
    const order = await keep();
    const started = deferred<undefined>();
    server.start = (made) => started.promise.then(() => made);
    server.collect = (answer, number) => Promise.resolve(number === 1 ? failed("startFailed") : answer);
    await clock.pass(SECOND);
    await jumpTo(5 * MINUTE);
    expect(order.ended().end).toEqual({ why: "time-out" });
    server.newCalls();
    await order.retry();
    expect(server.newCalls()).toEqual([]);
    expect(order.ended().retrying).toBe(true);
    started.resolve(undefined);
    await clock.pass(SECOND);
    expect(server.newCalls()).toEqual(["collect 2"]);
    expect(order.code()).toMatchObject({ qrData: qrCode(2, 1), secondsLeft: 299 });
  });

  it("starts a new order when the time ran out while a start waited to be sent again", async () => {
    const order = await keep();
    server.start = (made) => (server.calls.at(-2) === "collect 1" ? Promise.reject(TOO_MANY(60)) : Promise.resolve(made));
    await jumpTo(4 * MINUTE + 50 * SECOND);
    server.collect = () => Promise.resolve(failed("startFailed"));
    await clock.pass(10 * SECOND);
    expect(order.ended().end).toEqual({ why: "time-out" });
    server.newCalls();
    server.start = (made) => Promise.resolve(made);
    // The start that waited never goes: nobody would see its code.
    await clock.pass(2 * MINUTE);
    expect(server.newCalls()).toEqual([]);
    await order.retry();
    expect(server.newCalls()).toEqual(["start other-device"]);
    expect(order.code().secondsLeft).toBe(300);
  });

  it("shows the new failure when it fails again, and can be tried again", async () => {
    const order = await cancelledInTheApp();
    server.start = () => Promise.reject(SERVER_FAILED());
    await order.retry();
    expect(order.ended()).toMatchObject({ end: { why: "call", failure: { kind: "server-failed" } }, retrying: false });
    server.start = (made) => Promise.resolve(made);
    await order.retry();
    expect(order.code().secondsLeft).toBe(300);
  });

  it("keeps what shows while the browser is offline, and starts once it is online again", async () => {
    const order = await cancelledInTheApp();
    server.start = () => {
      goOffline();
      return Promise.reject(dropped());
    };
    await order.retry();
    await clock.pass(5 * SECOND);
    expect(order.ended()).toEqual({ phase: "ended", end: { why: "failed", hintCode: "userCancel" }, retrying: true });
    expect(server.newCalls()).toEqual(["start other-device"]);
    server.start = (made) => Promise.resolve(made);
    goOnline();
    await settle();
    expect(server.newCalls()).toEqual(["start other-device"]);
    expect(order.code().secondsLeft).toBe(300);
  });

  it("gives way to the warning when its start is refused with a 429", async () => {
    const order = await cancelledInTheApp();
    server.start = () => Promise.reject(TOO_MANY(4));
    await order.retry();
    expect(order.state()).toMatchObject({ phase: "starting", warning: { status: 429 } });
  });
});

describe("Avbryt", () => {
  it("cancels the order that runs, and asks no more, whatever the cancel answers", async () => {
    for (const answer of [() => Promise.resolve(), () => Promise.reject(refusal(422, "sign-in-failed", "Made up.")), () => Promise.reject(SERVER_FAILED())]) {
      server = bankIdServer();
      server.cancel = answer;
      const order = await keep();
      await clock.pass(SECOND);
      server.newCalls();
      await order.cancel();
      await clock.pass(MINUTE);
      expect(server.newCalls()).toEqual(["cancel 1"]);
      expect(order.code().qrData).toBe(qrCode(1, 1));
      await order.leave();
    }
  });

  it("works offline too, and the call's failure shows nothing", async () => {
    const order = await keep();
    goOffline();
    server.cancel = () => Promise.reject(dropped());
    server.newCalls();
    await order.cancel();
    goOnline();
    await clock.pass(MINUTE);
    expect(server.newCalls()).toEqual(["cancel 1"]);
  });

  it("cancels an order whose start still runs, once the start has answered, also when the view is gone by then", async () => {
    const started = deferred<undefined>();
    server.start = (made) => started.promise.then(() => made);
    const order = await keep();
    await order.cancel();
    await order.leave();
    expect(server.newCalls()).toEqual(["start other-device"]);
    started.resolve(undefined);
    await clock.pass(MINUTE);
    expect(server.newCalls()).toEqual(["cancel 1"]);
  });

  it("shows nothing of a start that fails after it", async () => {
    const started = deferred<BankIdOrder>();
    server.start = () => started.promise;
    const order = await keep();
    await order.cancel();
    started.reject(SERVER_FAILED());
    await clock.pass(MINUTE);
    expect(server.newCalls()).toEqual(["start other-device"]);
    expect(order.state()).toEqual({ phase: "starting" });
  });

  it("cancels an order whose time ran out, and one after the server's failure", async () => {
    const order = await keep();
    await jumpTo(5 * MINUTE);
    server.newCalls();
    await order.cancel();
    expect(server.newCalls()).toEqual(["cancel 1"]);
    await order.leave();
    server = bankIdServer();
    server.collect = () => Promise.reject(GAVE_UP());
    const other = await keep();
    await clock.pass(SECOND);
    server.newCalls();
    await other.cancel();
    expect(server.newCalls()).toEqual(["cancel 1"]);
  });

  it("cancels the order that a start gave after the time ran out", async () => {
    const order = await keep();
    const started = deferred<undefined>();
    server.start = (made) => started.promise.then(() => made);
    server.collect = () => Promise.resolve(failed("startFailed"));
    await clock.pass(SECOND);
    await jumpTo(5 * MINUTE);
    started.resolve(undefined);
    await clock.pass(5 * SECOND);
    expect(order.ended().end).toEqual({ why: "time-out" });
    server.newCalls();
    await order.cancel();
    expect(server.newCalls()).toEqual(["cancel 2"]);
  });

  it("sends nothing for an order that has failed, that a refusal ended, or that never was", async () => {
    for (const [start, collect] of [
      [undefined, () => Promise.resolve(failed("userCancel"))],
      [undefined, () => Promise.reject(refusal(422, "bankid-unknown-person", "Made up."))],
      [() => Promise.reject(SERVER_FAILED()), undefined],
    ] as const) {
      server = bankIdServer();
      server.start = start ?? server.start;
      server.collect = collect ?? server.collect;
      const order = await keep();
      await clock.pass(SECOND);
      expect(order.state().phase).toBe("ended");
      server.newCalls();
      await order.cancel();
      expect(server.newCalls()).toEqual([]);
      await order.leave();
    }
  });
});

describe("the answer that comes after the time ran out", () => {
  /** The view after its time has run out, with a collect under way. */
  async function late() {
    const order = await keep();
    const collected = deferred<BankIdLoginStatus>();
    server.collect = () => collected.promise;
    await jumpTo(5 * MINUTE);
    expect(order.ended().end).toEqual({ why: "time-out" });
    server.newCalls();
    return { ...order, collected };
  }

  it("changes nothing when the order still waits, and brings three collects at the most", async () => {
    const order = await late();
    const { end } = order.ended();
    order.collected.resolve(pending("outstandingTransaction"));
    await clock.pass(MINUTE);
    expect(order.ended().end).toBe(end);
    expect(server.newCalls()).toEqual(LATE);
  });

  it.each([
    ["a 500", SERVER_FAILED],
    ["a time-out", GAVE_UP],
    ["a 429", TOO_MANY],
  ])("changes nothing when it is %s", async (_what, failure) => {
    const order = await late();
    const { end } = order.ended();
    order.collected.reject(failure());
    await clock.pass(MINUTE);
    expect(order.ended().end).toBe(end);
    expect(server.newCalls()).toEqual(LATE);
  });

  it("ends the time by itself when the page has not noted that it ran out, as in a tab whose timers are slow", async () => {
    const order = await keep();
    const collected = deferred<BankIdLoginStatus>();
    server.collect = () => collected.promise;
    await clock.pass(SECOND);
    clock.sleepTo(START + 6 * MINUTE);
    server.newCalls();
    collected.resolve(pending("outstandingTransaction"));
    await settle();
    expect(order.ended().end).toEqual({ why: "time-out" });
    await clock.pass(MINUTE);
    expect(order.ended().end).toEqual({ why: "time-out" });
    expect(server.newCalls()).toEqual(LATE);
  });

  it("does so too when the answer is that of the silent new order's start, whose code nobody has seen, so nothing asks about it", async () => {
    const order = await keep();
    const started = deferred<BankIdOrder>();
    server.collect = () => Promise.resolve(failed("startFailed"));
    server.start = () => started.promise;
    await clock.pass(SECOND);
    expect(server.newCalls()).toEqual(["start other-device", "collect 1", "start other-device"]);
    clock.sleepTo(START + 6 * MINUTE);
    started.resolve({ orderId: orderId(2), kind: "other-device", qrData: qrCode(2, 0) });
    await settle();
    expect(order.ended().end).toEqual({ why: "time-out" });
    await clock.pass(MINUTE);
    expect(order.ended().end).toEqual({ why: "time-out" });
    expect(server.newCalls()).toEqual([]);
  });

  it("goes on with an order whose code was scanned in time", async () => {
    const order = await late();
    server.collect = () => Promise.resolve(pending("userSign"));
    order.collected.resolve(pending("userSign"));
    await clock.pass(SECOND);
    expect(order.code()).toMatchObject({ scanned: true, hintCode: "userSign" });
    expect(server.newCalls()).toEqual(["collect 1"]);
  });

  it("goes on to the first login's password step, whose order the person signed in time", async () => {
    const order = await late();
    order.collected.resolve({ status: "password-step" });
    await clock.pass(MINUTE);
    expect(order.state().phase).toBe("password-step");
    expect(server.newCalls()).toEqual([]);
  });

  it("shows how the order ended", async () => {
    const order = await late();
    order.collected.reject(refusal(422, "bankid-unknown-person", "Made up."));
    await settle();
    expect(order.ended().end).toMatchObject({ why: "call", failure: { problem: { code: "bankid-unknown-person" } } });
  });
});

describe("the collects after the time ran out", () => {
  /** A server that asks BankID at most once every two seconds, as NortFox's does, and last did so at `asked`: between two asks it gives the code of the last one. */
  function paced(asked: number, scanned: () => boolean): void {
    let hintCode = "outstandingTransaction";
    server.collect = (answer) => {
      if (Date.now() - asked >= 2 * SECOND) {
        asked = Date.now();
        hintCode = scanned() ? "userSign" : "outstandingTransaction";
      }
      return Promise.resolve({ ...answer, hintCode });
    };
  }

  it.each([
    [298_500, "298 seconds", 0],
    [299_200, "298 seconds", 0],
    [299_200, "299 seconds", SECOND],
    [299_999, "299 seconds", SECOND],
  ])("find a code that was scanned %i ms after the start, when the server last asked BankID in time after %s", async (at, _when, first) => {
    const order = await keep();
    paced(START - first, () => Date.now() >= START + at);
    await clock.pass(5 * MINUTE - 1);
    expect(order.code().scanned).toBe(false);
    server.newCalls();
    await clock.pass(2 * SECOND);
    // The time-out showed at once, and then the order went on.
    const [timedOut, ...then] = order.shown.slice(order.shown.findIndex(({ phase }) => phase === "ended"));
    expect(timedOut).toEqual({ phase: "ended", end: { why: "time-out" }, retrying: false });
    expect(then.length).toBeGreaterThan(0);
    expect(order.code()).toMatchObject({ scanned: true, hintCode: "userSign" });
    // The order goes on as any that is scanned.
    server.collect = () => Promise.resolve({ status: "complete" });
    await clock.pass(SECOND);
    expect(order.signedIn).toHaveBeenCalledTimes(1);
  });

  it("show nothing of an order that nobody scanned, which BankID or another tab has ended, and stop", async () => {
    for (const answer of [failed("startFailed"), failed()]) {
      server = bankIdServer();
      const order = await keep();
      await jumpTo(5 * MINUTE);
      const { end } = order.ended();
      server.collect = () => Promise.resolve(answer);
      server.newCalls();
      await clock.pass(MINUTE);
      expect(order.ended().end).toBe(end);
      expect(server.newCalls()).toEqual(["collect 1"]);
      // The order has failed, so there is nothing to cancel.
      await order.cancel();
      expect(server.newCalls()).toEqual([]);
      await order.leave();
      vi.restoreAllMocks();
      clock = holdOrderClock(START);
    }
  });

  it.each([
    ["an order that works no more", () => refusal(422, "sign-in-failed", "Made up."), []],
    ["BankID's failure", () => refusal(502, "bankid-failed", "Made up."), []],
    ["a 403, which says nothing of the order", () => refusal(403, "origin-refused", "Made up."), ["cancel 1"]],
  ])("show nothing of %s, and stop", async (_what, refused, cancels) => {
    const order = await keep();
    await jumpTo(5 * MINUTE);
    const { end } = order.ended();
    server.collect = () => Promise.reject(refused());
    server.newCalls();
    await clock.pass(MINUTE);
    expect(order.ended().end).toBe(end);
    expect(server.newCalls()).toEqual(["collect 1"]);
    await order.cancel();
    expect(server.newCalls()).toEqual(cancels);
  });

  it("show how an order ended that the person scanned in time", async () => {
    for (const [collect, end] of [
      [() => Promise.resolve(failed("userCancel")), { why: "failed", hintCode: "userCancel" }],
      [() => Promise.reject(refusal(422, "bankid-unknown-person", "Made up.")), { why: "call", failure: { problem: { code: "bankid-unknown-person" } } }],
    ] as const) {
      server = bankIdServer();
      const order = await keep();
      await jumpTo(5 * MINUTE);
      server.collect = collect;
      server.newCalls();
      await clock.pass(MINUTE);
      expect(order.ended().end).toMatchObject(end);
      expect(server.newCalls()).toEqual(["collect 1"]);
      await order.leave();
      vi.restoreAllMocks();
      clock = holdOrderClock(START);
    }
  });

  it("wait as long as a refusal asks", async () => {
    const order = await keep();
    await jumpTo(5 * MINUTE);
    server.collect = () => Promise.reject(TOO_MANY(7));
    server.newCalls();
    await clock.pass(7 * SECOND);
    expect(server.newCalls()).toEqual(["collect 1"]);
    await clock.pass(SECOND);
    expect(server.newCalls()).toEqual(["collect 1"]);
    expect(order.ended().end).toEqual({ why: "time-out" });
  });

  it("stop at Försök igen, at Avbryt and when the page goes", async () => {
    for (const [stop, calls] of [
      ["retry", ["start other-device", "collect 2"]],
      ["cancel", ["cancel 1"]],
      ["leave", []],
    ] as const) {
      server = bankIdServer();
      const order = await keep();
      await jumpTo(5 * MINUTE);
      server.newCalls();
      await order[stop]();
      await clock.pass(SECOND);
      expect(server.newCalls(), stop).toEqual(calls);
      await order.leave();
      vi.restoreAllMocks();
      clock = holdOrderClock(START);
    }
  });

  it("do not wait for a browser that is offline", async () => {
    const order = await keep();
    await jumpTo(5 * MINUTE);
    server.newCalls();
    goOffline();
    // The page hears it in a render of its own, and the next collect is due a second from now.
    await expect.poll(order.online).toBe(false);
    await clock.pass(5 * SECOND);
    goOnline();
    await expect.poll(order.online).toBe(true);
    await clock.pass(5 * SECOND);
    expect(server.newCalls()).toEqual([]);
    expect(order.ended().end).toEqual({ why: "time-out" });
  });
});

describe("a silent new order's start that still runs when the time runs out, and then fails", () => {
  /** The view as its time has run out, a second after the start of the order that takes the place of one that nobody scanned; every later start answers. */
  async function starting() {
    const order = await keep();
    const started = deferred<BankIdOrder>();
    server.collect = () => Promise.resolve(failed("startFailed"));
    server.start = () => started.promise;
    await jumpTo(5 * MINUTE - SECOND);
    expect(server.newCalls()).toEqual(["start other-device", "collect 1", "start other-device"]);
    server.collect = (answer) => Promise.resolve(answer);
    server.start = (made) => Promise.resolve(made);
    await clock.pass(SECOND);
    expect(order.ended().end).toEqual({ why: "time-out" });
    return { ...order, started };
  }

  const FAILURES: readonly (readonly [string, () => unknown])[] = [
    ["a 500", SERVER_FAILED],
    ["no answer", dropped],
    ["a time-out", GAVE_UP],
    ["a 429", TOO_MANY],
    ["a 503 of a busy server", BUSY],
    ["a 503 of BankID's maintenance", DOWN],
  ];

  it.each(FAILURES)("is not sent again after %s, since nobody asked for that order and its code would show nowhere", async (_what, failure) => {
    const order = await starting();
    const { end } = order.ended();
    order.started.reject(failure());
    await clock.pass(2 * MINUTE);
    expect(server.newCalls()).toEqual([]);
    expect(order.ended()).toEqual({ phase: "ended", end, retrying: false });
    // There is no order to cancel either.
    await order.cancel();
    expect(server.newCalls()).toEqual([]);
  });

  it.each(FAILURES)("leaves Försök igen a start of its own after %s, whose refusal shows", async (_what, failure) => {
    const order = await starting();
    order.started.reject(failure());
    // Past the second after which the page asks again: a start that it sent by itself would run now, and Försök igen would wait for it.
    await clock.pass(6 * SECOND);
    const again = deferred<BankIdOrder>();
    server.start = () => again.promise;
    await order.retry();
    expect(server.newCalls()).toEqual(["start other-device"]);
    expect(order.ended().retrying).toBe(true);
    again.reject(refusal(502, "bankid-failed", "Made up."));
    await clock.pass(MINUTE);
    expect(server.newCalls()).toEqual([]);
    expect(order.ended()).toMatchObject({ end: { why: "call", failure: { problem: { code: "bankid-failed" } } }, retrying: false });
  });

  it("shows its own refusal when Försök igen was pressed while it ran, which took it for its start", async () => {
    const order = await starting();
    await order.retry();
    expect(server.newCalls()).toEqual([]);
    order.started.reject(refusal(502, "bankid-failed", "Made up."));
    await settle();
    expect(order.ended()).toMatchObject({ end: { why: "call", failure: { problem: { code: "bankid-failed" } } }, retrying: false });
  });
});

describe("a start while another of the page still runs", () => {
  /** Two views of one page, whose browser has no login cookie yet: the person left the first while its start ran. */
  async function reopened() {
    const client = fakeClient(server.operations);
    const first = deferred<undefined>();
    server.start = (made) => (server.calls.filter((call) => call.startsWith("start")).length === 1 ? first.promise.then(() => made) : Promise.resolve(made));
    const before = await keep({ client });
    await before.cancel();
    await before.leave();
    return { client, first, order: await keep({ client }) };
  }

  it("leaves only once that one has answered, so it carries the login cookie that the answer set, and the late answer replaces no cookie of its own", async () => {
    const { first, order } = await reopened();
    await clock.pass(5 * SECOND);
    expect(server.newCalls()).toEqual(["start other-device"]);
    expect(order.state()).toEqual({ phase: "starting" });
    first.resolve(undefined);
    await settle();
    expect(server.newCalls().sort()).toEqual(["cancel 1", "start other-device"]);
    expect(order.code()).toMatchObject({ qrData: qrCode(2, 0), secondsLeft: 300 });
    await clock.pass(SECOND);
    expect(server.newCalls()).toEqual(["collect 2"]);
  });

  it("leaves once that one has failed, too", async () => {
    const { first, order } = await reopened();
    first.reject(SERVER_FAILED());
    await settle();
    expect(server.newCalls()).toEqual(["start other-device", "start other-device"]);
    expect(order.code().qrData).toBe(qrCode(2, 0));
  });

  it("never leaves when its view has gone meanwhile, and the next view's goes alone", async () => {
    const { client, first, order } = await reopened();
    await order.cancel();
    await order.leave();
    const last = await keep({ client });
    first.resolve(undefined);
    await settle();
    expect(server.newCalls().sort()).toEqual(["cancel 1", "start other-device", "start other-device"]);
    expect(last.code().qrData).toBe(qrCode(2, 0));
  });

  it("waits for each that is before it, so two never run at once", async () => {
    const client = fakeClient(server.operations);
    const answers: (() => void)[] = [];
    server.start = (made) =>
      new Promise((resolve) => {
        answers.push(() => {
          resolve(made);
        });
      });
    await keep({ client });
    await keep({ client });
    await keep({ client });
    for (const count of [1, 2, 3]) {
      expect(answers).toHaveLength(count);
      answers.at(-1)?.();
      await settle();
    }
    expect(answers).toHaveLength(3);
  });
});

describe("a complete order", () => {
  it("goes on to the session, once, and asks no more meanwhile", async () => {
    const read = deferred<undefined>();
    const order = await keep({ signedIn: vi.fn(() => read.promise) });
    server.collect = () => Promise.resolve(pending("userSign"));
    await clock.pass(SECOND);
    server.collect = () => Promise.resolve({ status: "complete" });
    await clock.pass(SECOND);
    expect(order.state()).toEqual({ phase: "completing", hintCode: "userSign" });
    server.newCalls();
    await clock.pass(10 * MINUTE);
    expect(server.newCalls()).toEqual([]);
    expect(order.state().phase).toBe("completing");
    expect(order.signedIn).toHaveBeenCalledTimes(1);
  });

  it("has the hint code of a signature under way when the page has not seen the scan: the person was quicker than the server asks BankID", async () => {
    for (const before of [[], [pending("outstandingTransaction")], [pending("outstandingTransaction"), pending()]]) {
      server = bankIdServer();
      const order = await keep({ signedIn: vi.fn(() => new Promise<void>(() => undefined)) });
      server.collect = () => Promise.resolve(before[server.collects(1) - 1] ?? { status: "complete" });
      await clock.pass((before.length + 1) * SECOND);
      expect(order.state(), `after ${String(before.length)} collects`).toEqual({ phase: "completing", hintCode: "processing" });
      await order.leave();
    }
  });

  it("has been used when the page is still there after the session's read, as in a browser that kept no cookie", async () => {
    const order = await keep();
    server.collect = () => Promise.resolve({ status: "complete" });
    await clock.pass(SECOND);
    expect(order.signedIn).toHaveBeenCalledTimes(1);
    expect(order.ended()).toEqual({ phase: "ended", end: { why: "used" }, retrying: false });
    server.newCalls();
    await clock.pass(MINUTE);
    expect(server.newCalls()).toEqual([]);
    server.collect = (answer) => Promise.resolve(answer);
    await order.retry();
    expect(server.newCalls()).toEqual(["start other-device"]);
    await order.cancel();
    expect(server.newCalls()).toEqual(["cancel 2"]);
  });

  /** An order whose collect is under way. */
  async function underWay() {
    const collected = deferred<BankIdLoginStatus>();
    const read = deferred<undefined>();
    const order = await keep({ signedIn: vi.fn(() => read.promise) });
    server.collect = (answer, number) => (number === 1 ? collected.promise : Promise.resolve(answer));
    await clock.pass(SECOND);
    return { ...order, collected, read };
  }

  it("still signs the person in after Avbryt, since its answer has set the session's cookie", async () => {
    const order = await underWay();
    await order.cancel();
    order.collected.resolve({ status: "complete" });
    order.read.resolve(undefined);
    await settle();
    expect(order.signedIn).toHaveBeenCalledTimes(1);
    expect(order.state().phase).toBe("pending");
  });

  it("still signs the person in after a change of the kind, and the new order stops", async () => {
    const signedIn = vi.fn(() => new Promise<void>(() => undefined));
    const order = await keep({ signedIn });
    const collected = deferred<BankIdLoginStatus>();
    server.collect = () => collected.promise;
    await clock.pass(SECOND);
    await order.cancel();
    await order.change("this-device");
    expect(order.code().autoStartToken).toBe(autoStartToken(2));
    server.newCalls();
    collected.resolve({ status: "complete" });
    await settle();
    expect(signedIn).toHaveBeenCalledTimes(1);
    expect(order.state()).toEqual({ phase: "completing", hintCode: "processing" });
    await clock.pass(5 * SECOND);
    expect(server.newCalls()).toEqual([]);
  });

  it("still signs the person in when the page has gone, whose going sends no cancel and no new collect", async () => {
    const order = await underWay();
    server.newCalls();
    await order.leave();
    order.collected.resolve({ status: "complete" });
    order.read.resolve(undefined);
    await clock.pass(MINUTE);
    expect(order.signedIn).toHaveBeenCalledTimes(1);
    expect(server.newCalls()).toEqual([]);
  });

  it("still signs the person in after Förläng tiden, and the new order stops, also one whose start still runs", async () => {
    const order = await underWay();
    const started = deferred<undefined>();
    server.start = (made) => started.promise.then(() => made);
    await order.extend();
    order.collected.resolve({ status: "complete" });
    await settle();
    expect(order.signedIn).toHaveBeenCalledTimes(1);
    expect(order.state().phase).toBe("completing");
    server.newCalls();
    started.resolve(undefined);
    await clock.pass(MINUTE);
    expect(server.newCalls()).toEqual([]);
    expect(order.state().phase).toBe("completing");
  });

  it("still signs the person in when the new order of Förläng tiden waits for its next collect, which never goes", async () => {
    const order = await underWay();
    await order.extend();
    expect(order.code().qrData).toBe(qrCode(2, 0));
    order.collected.resolve({ status: "complete" });
    await settle();
    server.newCalls();
    await clock.pass(MINUTE);
    expect(server.newCalls()).toEqual([]);
    expect(order.state().phase).toBe("completing");
  });

  it("still signs the person in after the time ran out", async () => {
    const order = await underWay();
    await jumpTo(5 * MINUTE);
    expect(order.ended().end).toEqual({ why: "time-out" });
    order.collected.resolve({ status: "complete" });
    await settle();
    expect(order.signedIn).toHaveBeenCalledTimes(1);
    expect(order.state()).toEqual({ phase: "completing", hintCode: "processing" });
  });
});

describe("a change of the kind", () => {
  it("starts an order of the other kind, and shows nothing of the one before: not its code, its hint code, its scan or its time", async () => {
    const order = await keep();
    server.collect = () => Promise.resolve(pending("userSign"));
    await clock.pass(SECOND);
    expect(order.code()).toMatchObject({ scanned: true });
    server.newCalls();
    const started = deferred<undefined>();
    server.start = (made) => started.promise.then(() => made);
    server.collect = () => Promise.resolve(pending());
    await order.change("this-device");
    // Whoever changes the kind cancels the order first, as "Avbryt" does: the hook sends the start alone.
    expect(server.newCalls()).toEqual(["start this-device returnPath=/login"]);
    expect(order.state()).toEqual({ phase: "starting" });
    started.resolve(undefined);
    await clock.pass(SECOND);
    expect(server.newCalls()).toEqual(["collect 2"]);
    expect(order.code()).toEqual({ phase: "pending", scanned: false, autoStartToken: autoStartToken(2) });
  });

  it.each([
    ["other-device", "this-device"],
    ["this-device", "other-device"],
  ] as const)("from %s to %s gives no render of the new kind anything of the old order, not the first one either", async (before, after) => {
    const order = await keep({ kind: before });
    await clock.pass(SECOND);
    order.rendered.length = 0;
    await order.change(after);
    await clock.pass(SECOND);
    const states = order.rendered.filter(([kind]) => kind === after).map(([, state]) => state);
    expect(states[0]).toEqual({ phase: "starting" });
    expect(JSON.stringify(states)).toContain(after === "this-device" ? autoStartToken(2) : qrCode(2, 0));
    expect(JSON.stringify(states)).not.toContain(before === "this-device" ? "auto-start-token" : "made-up-code");
  });

  it("works again after the order of before was cancelled, and drops that one's late answer", async () => {
    const order = await keep();
    const collected = deferred<BankIdLoginStatus>();
    server.collect = (answer, number) => (number === 1 ? collected.promise : Promise.resolve(answer));
    await clock.pass(SECOND);
    server.newCalls();
    await order.cancel();
    await order.change("this-device");
    expect(server.newCalls()).toEqual(["cancel 1", "start this-device returnPath=/login"]);
    collected.resolve(failed());
    await clock.pass(SECOND);
    expect(server.newCalls()).toEqual(["collect 2"]);
    expect(order.code().hintCode).toBe("outstandingTransaction");
  });
});

describe("a page that goes", () => {
  it("asks no more, counts no more seconds, and sends no cancel: the server cancels the order at the next start", async () => {
    const order = await keep();
    await clock.pass(SECOND);
    server.newCalls();
    await order.leave();
    vi.mocked(orderWait.start).mockClear();
    await clock.pass(MINUTE);
    expect(server.newCalls()).toEqual([]);
    expect(orderWait.start).not.toHaveBeenCalled();
  });

  it("does nothing with a start that answers after it", async () => {
    const started = deferred<undefined>();
    server.start = (made) => started.promise.then(() => made);
    const order = await keep();
    await order.leave();
    started.resolve(undefined);
    await clock.pass(MINUTE);
    expect(server.newCalls()).toEqual(["start other-device"]);
  });
});

describe("the first BankID login's password step", () => {
  /** An order at the password step. */
  async function atTheStep(signedIn?: () => Promise<void>) {
    const order = await keep(signedIn === undefined ? {} : { signedIn });
    server.collect = () => Promise.resolve({ status: "password-step" });
    await clock.pass(SECOND);
    server.newCalls();
    const state = order.state();
    if (state.phase !== "password-step") {
      throw new Error(`No password step: ${JSON.stringify(state)}`);
    }
    return { ...order, confirm: state.confirm };
  }

  it("stops the asking and the display time", async () => {
    const order = await atTheStep();
    await jumpTo(9 * MINUTE);
    expect(order.state().phase).toBe("password-step");
    expect(server.newCalls()).toEqual([]);
  });

  it("sends the password for its own order, and ends once the page has read the session", async () => {
    const read = deferred<undefined>();
    const order = await atTheStep(vi.fn(() => read.promise));
    const confirmed = vi.fn();
    void order.confirm("tolv-tecken!").then(confirmed);
    await settle();
    expect(server.newCalls()).toEqual(["confirm 1 with tolv-tecken!"]);
    expect(order.signedIn).toHaveBeenCalledTimes(1);
    expect(confirmed).not.toHaveBeenCalled();
    // The step stays on the screen, busy, meanwhile.
    expect(order.state().phase).toBe("password-step");
    read.resolve(undefined);
    await settle();
    expect(confirmed).toHaveBeenCalledTimes(1);
    expect(order.ended().end).toEqual({ why: "used" });
    // The order is used: there is nothing to cancel.
    await order.cancel();
    expect(server.newCalls()).toEqual([]);
  });

  it("gives the failure of a wrong password, and the order stays at the step for another try", async () => {
    const order = await atTheStep();
    server.confirm = (password) => (password === "tolv-tecken!" ? Promise.resolve() : Promise.reject(refusal(422, "sign-in-failed", "Made up.")));
    await expect(order.confirm("fel-lösenord")).rejects.toMatchObject({ failure: { kind: "refused", status: 422, problem: { code: "sign-in-failed" } } });
    expect(order.signedIn).not.toHaveBeenCalled();
    expect(order.state().phase).toBe("password-step");
    await order.confirm("tolv-tecken!");
    expect(server.newCalls()).toEqual(["confirm 1 with fel-lösenord", "confirm 1 with tolv-tecken!"]);
    expect(order.signedIn).toHaveBeenCalledTimes(1);
  });

  it("cancels its order at Avbryt", async () => {
    const order = await atTheStep();
    await order.cancel();
    expect(server.newCalls()).toEqual(["cancel 1"]);
  });

  it("still signs the person in when the right password's answer comes after Avbryt", async () => {
    const order = await atTheStep();
    const answered = deferred<undefined>();
    server.confirm = () => answered.promise;
    const confirming = order.confirm("tolv-tecken!");
    await order.cancel();
    answered.resolve(undefined);
    await confirming;
    expect(order.signedIn).toHaveBeenCalledTimes(1);
    expect(order.state().phase).toBe("password-step");
  });
});

describe("what the idle warning hears of the calls (#244)", () => {
  it("tells of each collect, as it leaves, that it may set a session's cookie, and with the answer that only a complete one did", async () => {
    const heard: CountedCall[] = [];
    onTestFinished(
      onCounted((step) => {
        heard.push(step);
      }),
    );
    const steps = () => heard.splice(0).map(({ step, signsIn }) => [step, signsIn]);
    const order = await keep();
    // The start and the cancel set no session's cookie; they count all the same.
    expect(steps()).toEqual([
      ["left", false],
      ["answered", false],
    ]);
    for (const [answer, signsIn] of [
      [pending("outstandingTransaction"), false],
      [{ status: "complete" }, true],
    ] as const) {
      server.collect = () => Promise.resolve(answer);
      await clock.pass(SECOND);
      expect(steps(), answer.status).toEqual([
        ["left", true],
        ["answered", signsIn],
      ]);
    }
    await order.retry();
    steps();
    await order.cancel();
    expect(steps()).toEqual([
      ["left", false],
      ["answered", false],
    ]);
  });

  it("tells of the password step that no session came, and of a right password that one did", async () => {
    const heard: CountedCall[] = [];
    onTestFinished(
      onCounted((step) => {
        heard.push(step);
      }),
    );
    const steps = () => heard.splice(0).map(({ step, signsIn }) => [step, signsIn]);
    const order = await keep();
    steps();
    server.collect = () => Promise.resolve({ status: "password-step" });
    await clock.pass(SECOND);
    expect(steps()).toEqual([
      ["left", true],
      ["answered", false],
    ]);
    const state = order.state();
    await (state.phase === "password-step" ? state.confirm("tolv-tecken!") : Promise.reject(new Error("No password step.")));
    expect(steps()).toEqual([
      ["left", true],
      ["answered", true],
    ]);
  });
});

describe("the order's tokens", () => {
  it("stay in the page's memory: in no storage, no history state and no data cache", async () => {
    const own = history.state as unknown;
    onTestFinished(() => {
      history.replaceState(own, "");
    });
    const caches = seeCaches();
    const use = loginOrder(fakeClient(server.operations), () => Promise.resolve(), "/login");
    function Keeps() {
      const { state } = useOrder({ use, kind: "other-device", online: true, onOffline: () => undefined });
      return <output data-phase={state.phase} />;
    }
    await renderSession(
      fakeClient({ getSession: () => Promise.reject(SIGNED_OUT()) }),
      <BrowserRouter>
        <Keeps />
      </BrowserRouter>,
    );
    await expect.poll(shownStatus).toBe("signed-out");
    await clock.pass(3 * SECOND);
    server.collect = () => Promise.resolve({ status: "password-step" });
    await clock.pass(SECOND);
    expect(document.querySelector("output[data-phase]")?.getAttribute("data-phase")).toBe("password-step");
    for (const token of [orderId(1), qrCode(1, 0), qrCode(1, 1)]) {
      expect(server.calls).toContain("collect 1");
      await expectNowhere(token);
      expect(await placesHolding(token)).toEqual([]);
      await caches.expectNotCached(token);
    }
  });
});
