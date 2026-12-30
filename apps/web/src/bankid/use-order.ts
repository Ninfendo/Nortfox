// SPDX-License-Identifier: AGPL-3.0-only

// The BankID order that a view shows (issue #153, section 9; plan 2.19): one
// at a time, and a new one in its place whenever the person asks for it. The
// view gives the calls (login-order.ts for a sign-in, and
// me/verification/verification-order.ts for a change of the person's NortFox
// ID) and the kind, and gets what to show and what its buttons do. When it
// gives another kind, no render shows anything of the old order in the new
// kind's place: neither a QR code that scans nothing, nor a link to the
// BankID app of an order that is not for this device.
//
// - The first order starts as the view opens. The page collects a second
//   after each answer, and at once for a nonce (below), but never twice at
//   once.
// - The code of an order for another device shows for 5 minutes, counted on
//   the clock and not by the page's waits, which a browser slows in a tab
//   that no one sees. "Förläng tiden" cancels the order, starts a new one and
//   gives 5 minutes again.
// - When the time runs out the view says so at once, and three more collects
//   go, a second apart. The server asks BankID at most once every two seconds,
//   so a code that was scanned just before is known a moment after. Then the
//   view goes on with the order, or says how it ended; nothing else that these
//   say shows, such as that nobody scanned the code. No start goes by itself
//   then, nor is one that was under way and fails sent again: nobody asked
//   for its order, and its code would show nowhere.
// - BankID ends an order whose code nobody has scanned after half a minute,
//   with startFailed. While there is time left a new order takes its place,
//   and nothing tells of it. No other failure starts an order by itself: two
//   tabs of one browser share its login cookie, and each start cancels the
//   other's order, so they would do so without end.
// - Once the code is scanned (userSign) the time stops for good.
// - In the middle of an order, NortFox's own failure and no answer keep the
//   last code, and the page asks again the next second, for 30 seconds in a
//   row. The time that the computer slept, or the browser held the tab still,
//   is none of these: a collect that was under way then fails as the page
//   wakes, though the server is well. So it is while the person is in the
//   BankID app on this device, when a phone holds the hidden page still or
//   drops its calls: a call during which the page was hidden counts for none.
//   A 429 and a 503 say how long to wait. While the browser is offline the
//   page asks nothing. Every other failure is final, and so is NortFox's own at
//   a start, which has no code to keep. A start that finds BankID down for
//   maintenance is sent again, and shows it at the third in a row.
// - An answer belongs to the order that it was asked for, and that of an
//   order that the person has left is dropped, but for one: a complete order
//   has signed the person in at the server, so the page goes on to the
//   session whatever the person has done meanwhile. So a collect that runs is
//   never given up. An order of a change has made nothing yet, so there the
//   use itself does nothing for a view that has left it.
// - The BankID app gives an order for this device a nonce once the person is
//   done, in the tab that it opens, and the page gets it from there
//   (nonce-tabs.ts), from when the order has its id until it has ended. It
//   goes with every collect from then on, since the server says nothing of
//   who has signed before it has it. A new order starts without one. The page
//   asks as the nonce comes, or as the collect that runs then has ended, and
//   not at the end of its own second: when the app opened another tab, this
//   one is hidden, and a browser holds a hidden tab's waits back, by up to a
//   minute. For the same reason the new tab reminds this one each second for
//   as long as the person waits there, and a wait that is over by then ends.
//   A reminder ends no other wait, so the page asks no more often for it, and
//   the time that a 429 or a 503 asked for ends for neither.
// - "Avbryt" cancels the order at the server, one whose start still runs too,
//   once that has answered; how the cancel ends shows nowhere. A page that
//   goes cancels nothing: the server does so at the browser's next start.
//
// The order's id, its codes and its tokens stay here and in what the view
// shows, and its nonce stays here: no storage, no history state and no data
// cache holds them, so the calls go through call() and not through a query or
// a mutation.

import type { BankIdLoginStatus, BankIdOrder, Operations } from "@nortfox/client";
import { useEffect, useLayoutEffect, useState } from "react";
import { CALL_TIMEOUT_MS, failureOf, type Failure } from "../api/call.ts";
import { hearNonce, type NoncePurpose } from "./nonce-tabs.ts";

/** How the person uses the BankID app: on another device, which scans the QR code, or on this one. */
export type OrderKind = BankIdOrder["kind"];

/** What a collect sends beside the order's id. */
export type CollectBody = Omit<Parameters<Operations["collectBankIdLogin"]>[0], "orderId">;

/** What the order is for: its calls, each through call(), and what follows it. */
export interface OrderUse {
  /** Only a nonce of this purpose comes to the order. */
  readonly purpose: NoncePurpose;
  /** Starts an order. A start may wait for another one of the page's: it leaves only if `wanted` still says that the view wants the order, and fails otherwise. */
  readonly start: (kind: OrderKind, wanted: () => boolean) => Promise<BankIdOrder>;
  readonly collect: (orderId: string, body: CollectBody) => Promise<BankIdLoginStatus>;
  readonly cancel: (orderId: string) => Promise<void>;
  /** The first login's password step. */
  readonly confirm: (orderId: string, password: string) => Promise<void>;
  /** Goes on with a complete order, and ends once the page has done so: a view that is still there then shows that the order is used. */
  readonly complete: (orderId: string) => Promise<void>;
}

/** A refusal with the server's text. */
export type Refusal = Extract<Failure, { readonly kind: "refused" }>;

/** Why an order has ended. */
export type OrderEnd =
  /** The order failed: with BankID's code, or with none when NortFox failed it, such as at a start in another tab. */
  | { readonly why: "failed"; readonly hintCode?: string | undefined }
  /** A call failed for good. */
  | { readonly why: "call"; readonly failure: Failure }
  /** The time of the QR code ran out. */
  | { readonly why: "time-out" }
  /** The order was complete, and the page got no session from it, as in a browser that kept no cookie. */
  | { readonly why: "used" };

/** An order that waits for the person, or a new one that takes its place. */
export interface PendingOrder {
  readonly phase: "pending";
  /** The QR code's data now, of an order for another device; the last one, while a new order starts. */
  readonly qrData?: string | undefined;
  /** What opens the BankID app, of an order for this device, for as long as the order waits. An order for another device never has one, whatever the server says. */
  readonly autoStartToken?: string | undefined;
  /** BankID's last hint code, or none before the first. */
  readonly hintCode?: string | undefined;
  /** Whether the person has scanned the code: from then on it does not come back. */
  readonly scanned: boolean;
  /** The whole seconds that the code still shows; none once it is scanned, and none for an order for this device. */
  readonly secondsLeft?: number | undefined;
  /** The refusal that asked the page to wait, until the next answer. */
  readonly warning?: Refusal | undefined;
}

/** What the view shows. */
export type OrderState =
  /** No order has answered yet, or none since a start was asked to wait. */
  | { readonly phase: "starting"; readonly warning?: Refusal | undefined }
  | PendingOrder
  /** The order is complete, and the page goes on with it. The hint code is BankID's last one, or that of a signature under way when the page saw no scan. */
  | { readonly phase: "completing"; readonly hintCode?: string | undefined }
  /** The first login waits for the password: `confirm` sends it, ends once the page has gone on, and fails as call() does. */
  | { readonly phase: "password-step"; readonly confirm: (password: string) => Promise<void> }
  /** The order has ended. While "Försök igen" runs (`retrying`), what shows stays. */
  | { readonly phase: "ended"; readonly end: OrderEnd; readonly retrying: boolean };

export interface OrderOptions {
  readonly use: OrderUse;
  /** The kind of the order, which holds for each new one too. */
  readonly kind: OrderKind;
  readonly online: boolean;
  /** A call failed while the browser says it is offline. */
  readonly onOffline: () => void;
}

export interface OrderControls {
  readonly state: OrderState;
  /** "Förläng tiden". */
  readonly extend: () => void;
  /** "Försök igen", once the order has ended. */
  readonly retry: () => void;
  /** "Avbryt": cancels the order, and does nothing more. The view closes. */
  readonly cancel: () => void;
}

const SECOND = 1_000;

/** How long the code of an order for another device shows. */
export const DISPLAY_MS = 300 * SECOND;

/** How long after an answer the next collect goes, and after a refusal that asks to wait, when it gives no time or a shorter one. */
const ASKS_AFTER_MS = SECOND;

/** For how long in a row the page rides out NortFox's own failures in the middle of an order. */
export const FAILS_FOR_MS = 30 * SECOND;

/** How much later than its own time-out a call may end in a page that runs: a browser slows the timers of a tab that no one sees to one a second. */
const TIMER_LAG_MS = SECOND;

/**
 * How many collects go once the time of the code has run out. The server asks
 * BankID two seconds after it last did, so the first or the second of them
 * tells of a scan in the last seconds; the third is there for one that fails.
 */
const LATE_COLLECTS = 3;

/** How many times in a row a start may find BankID down for maintenance before the view says so. */
const DOWN_LIMIT = 3;

/** The page's waits for the next call and for the next second of the time left. A test replaces them, and moves its own clock. */
export const orderWait: { start: (end: () => void, ms: number) => number; stop: (wait: number) => void } = {
  start: (end, ms) => window.setTimeout(end, ms),
  stop: (wait) => {
    window.clearTimeout(wait);
  },
};

/** The milliseconds since now, on the computer's clock, so also while it sleeps. A clock that is set back takes no time away. */
function openClock(): () => number {
  let before = Date.now();
  let passed = 0;
  return () => {
    const now = Date.now();
    passed += Math.max(now - before, 0);
    before = now;
    return passed;
  };
}

/** One order, from its start to the answer that ends it. */
interface Order {
  readonly kind: OrderKind;
  /** Its id, once its start has answered. */
  id?: string;
  /** Its nonce, once the BankID app has brought it: only an order for this device gets one. */
  nonce?: string;
  /** Whether its start is under way. */
  starting: boolean;
  /** Whether the person cancelled it before its start had answered. */
  cancelled: boolean;
  /** Whether the server has said that it works no more, so there is nothing to cancel. */
  over: boolean;
  /** NortFox's own failures in a row: for how long they have gone on, from when the first of them left, without the time that the page slept, and when the last of them came, on the page's clock; none before one. */
  failing?: { readonly ms: number; readonly at: number } | undefined;
  /** How many times in a row its start has found BankID down. */
  down: number;
}

/** What shows before any order has answered. */
const STARTING: OrderState = { phase: "starting" };

/** A pending order that has shown nothing yet. */
const NEW: PendingOrder = { phase: "pending", scanned: false };

/** Whether a failure asks the page to wait and call again. */
function asksToWait(failure: Failure): failure is Refusal {
  return failure.kind === "refused" && (failure.status === 429 || failure.status === 503);
}

/** Whether a failure is the server's word on this call, so another one would get the same. */
function isFinal(failure: Failure): boolean {
  return failure.kind === "not-allowed" || failure.kind === "signed-out" || (failure.kind === "refused" && !asksToWait(failure));
}

/** Whether the page slept while a call ran that failed after `took`: no call goes on longer than its own time-out, which itself may end it a little late. */
function sleptThrough(failure: Failure, took: number): boolean {
  return took > CALL_TIMEOUT_MS + (failure.kind === "timeout" ? TIMER_LAG_MS : 0);
}

/** Whether a failed order's hint code says that the person did something with the code: BankID gives startFailed when nobody has scanned it, and an order that NortFox failed has none. */
function tellsOfScan(hintCode: string | undefined): boolean {
  return hintCode !== undefined && hintCode !== "startFailed";
}

/** What shows, and the kind that the view had given by then. */
interface Shown {
  readonly kind: OrderKind;
  readonly state: OrderState;
}

/** What the view gives the orders, as it is now. */
type Given = Pick<OrderOptions, "use" | "online" | "onOffline">;

/** The orders of one view, outside React: `tell` hears what to show. */
function openOrders(first: Given, tell: (shown: Shown) => void) {
  const clock = openClock();
  let given = first;
  let kind: OrderKind = "other-device";
  let shown = STARTING;
  // Once the view has gone, or its order was cancelled, nothing shows any more.
  let closed = false;
  let current: Order | undefined;
  // When the time of the code runs out, on the clock above, while it counts.
  let displayEnds: number | undefined;
  let ask = 0;
  let tick = 0;
  // The page's wait for the next call, while it runs: when it is over, on the clock above, and whether the server asked for it.
  let waits: { readonly ends: number; readonly asked: boolean } | undefined;
  // When the page last went out of the person's sight, or came back into it, on the clock above.
  let turned = Number.NEGATIVE_INFINITY;
  // How many collects may still go though the time of the code has run out.
  let late = 0;
  // The call that waits for the browser to be online.
  let held: (() => void) | undefined;
  // Stops the page from hearing the nonce of its order, while it does.
  let hears: (() => void) | undefined;

  const show = (next: OrderState) => {
    if (!closed) {
      shown = next;
      tell({ kind, state: next });
    }
  };
  /** Whether the order has ended for the view, so the page asks nothing more: an answer may still be on its way. */
  const rests = () => shown.phase === "ended" && !shown.retrying;
  const pending = () => (shown.phase === "pending" ? shown : NEW);
  /** No call goes for the order any more, so its nonce is of no use either. */
  const stopAsking = () => {
    orderWait.stop(ask);
    held = undefined;
    hears?.();
    hears = undefined;
  };
  const stopTime = () => {
    orderWait.stop(tick);
    displayEnds = undefined;
  };
  const end = (why: OrderEnd) => {
    stopAsking();
    stopTime();
    late = 0;
    show({ phase: "ended", end: why, retrying: false });
  };
  /** The time of the code has run out. The collect that waits for its second still goes, and a few after it, but no start: not one that waits, and none in place of one that runs now and fails. */
  const timeOut = () => {
    const hasStarted = current?.id !== undefined;
    if (!hasStarted) {
      stopAsking();
    }
    stopTime();
    held = undefined;
    late = hasStarted ? LATE_COLLECTS : 0;
    show({ phase: "ended", end: { why: "time-out" }, retrying: false });
  };
  /** Shows the time that the code has left, and looks again as the next second starts. */
  const look = () => {
    orderWait.stop(tick);
    if (displayEnds === undefined) {
      return;
    }
    const left = displayEnds - clock();
    if (left <= 0) {
      timeOut();
      return;
    }
    show({ ...pending(), secondsLeft: Math.ceil(left / SECOND) });
    tick = orderWait.start(look, left % SECOND || SECOND);
  };

  /** Has the order's next call go a second from now, or after the `asked` milliseconds that the server asked for. */
  const askLater = (order: Order, asked?: number) => {
    if (!rests() || late > 0) {
      const ms = asked ?? ASKS_AFTER_MS;
      waits = { ends: clock() + ms, asked: asked !== undefined };
      ask = orderWait.start(() => {
        next(order);
      }, ms);
    }
  };
  /** Asks again after a collect that left with the nonce `sent`, or with none: at once when the order's nonce has come since then, and else a second later. */
  const askAgain = (order: Order, sent: string | undefined) => {
    if (order.nonce === sent) {
      askLater(order);
    } else {
      next(order);
    }
  };
  /** Ends the page's wait, if one runs, when it is over already, though the browser has held it back, or when the order's nonce `hasCome` now and the wait is the page's own. */
  const hurry = (order: Order, hasCome: boolean) => {
    if (waits !== undefined && (waits.ends <= clock() || (hasCome && !waits.asked))) {
      orderWait.stop(ask);
      next(order);
    }
  };
  /** The order's next call: its start, until it has an id, and then a collect. */
  const next = (order: Order) => {
    waits = undefined;
    // The page may not have looked at the time yet, as when the computer wakes and this wait ends before the one for the next second.
    if (displayEnds !== undefined && displayEnds <= clock()) {
      timeOut();
      if (order.id === undefined) {
        return;
      }
    }
    // One of the few that go after the time of the code: it waits for no connection, and most of what it says shows nowhere.
    const isLate = rests();
    if (!given.online) {
      if (!isLate) {
        held = () => {
          next(order);
        };
      }
      return;
    }
    if (isLate) {
      late -= 1;
    }
    const { id, nonce } = order;
    const left = clock();
    const fails = (error: unknown) => {
      failed(order, failureOf(error), nonce, left, isLate);
    };
    if (id === undefined) {
      order.starting = true;
      given.use.start(order.kind, () => order === current).then((answer) => {
        started(order, answer);
      }, fails);
    } else {
      given.use.collect(id, nonce === undefined ? {} : { nonce }).then((answer) => {
        collected(order, id, answer, nonce, isLate);
      }, fails);
    }
  };
  const newOrder = (): Order => ({ kind, starting: false, cancelled: false, over: false, down: 0 });
  const begin = () => {
    stopAsking();
    current = newOrder();
    next(current);
  };
  /** Cancels an order that the server may still hold; one whose start runs, as it answers. */
  const cancelAtServer = (order: Order) => {
    if (order.id === undefined) {
      order.cancelled = true;
    } else if (!order.over) {
      given.use.cancel(order.id).catch(() => undefined);
    }
  };

  const started = (order: Order, { orderId, qrData, autoStartToken }: BankIdOrder) => {
    order.starting = false;
    order.id = orderId;
    if (order.cancelled) {
      cancelAtServer(order);
    }
    // The time may have run out while the start ran: "Avbryt" cancels the order then, and "Försök igen" takes it.
    if (order !== current || rests()) {
      return;
    }
    if (order.kind === "other-device") {
      show({ ...pending(), qrData, warning: undefined });
      displayEnds ??= clock() + DISPLAY_MS;
    } else {
      hears = hearNonce(
        given.use.purpose,
        (nonce) => {
          order.nonce = nonce;
          hurry(order, true);
        },
        () => {
          hurry(order, false);
        },
      );
      show({ ...pending(), autoStartToken, warning: undefined });
    }
    look();
    // The time may have run out as the start answered: nobody has seen this code, so there is no scan to ask about.
    if (!rests()) {
      askLater(order);
    }
  };

  /** Goes on with a complete order, in place of every other. */
  const goOn = async (orderId: string) => {
    stopAsking();
    stopTime();
    current = undefined;
    await given.use.complete(orderId);
    end({ why: "used" });
  };
  /** A collect of the order, which left with the nonce `sent` or with none, has its answer. */
  const collected = (order: Order, orderId: string, { status, hintCode, qrData }: BankIdLoginStatus, sent: string | undefined, isLate: boolean) => {
    if (status === "complete") {
      // A person quicker than the server's two seconds between its asks has signed before the page saw the scan: the last hint code, or none, would ask for one.
      const before = pending();
      show({ phase: "completing", hintCode: before.scanned ? before.hintCode : "processing" });
      void goOn(orderId);
      return;
    }
    if (order !== current) {
      return;
    }
    order.failing = undefined;
    if (status === "password-step") {
      stopAsking();
      stopTime();
      show({
        phase: "password-step",
        confirm: async (password) => {
          await given.use.confirm(orderId, password);
          await goOn(orderId);
        },
      });
      return;
    }
    if (status === "failed") {
      order.over = true;
      // Only an order for another device whose code nobody has scanned has time left.
      if (hintCode === "startFailed" && displayEnds !== undefined && displayEnds > clock()) {
        begin();
      } else if (!isLate || tellsOfScan(hintCode)) {
        end({ why: "failed", hintCode });
      }
      return;
    }
    const before = pending();
    const scanned = before.scanned || hintCode === "userSign";
    // An answer from after the time ran out counts when it says that the code was scanned before.
    if (rests() && !scanned) {
      askLater(order);
      return;
    }
    if (scanned) {
      stopTime();
    }
    show({ ...before, qrData: qrData ?? before.qrData, hintCode: hintCode ?? before.hintCode, scanned, secondsLeft: scanned ? undefined : before.secondsLeft, warning: undefined });
    look();
    askAgain(order, sent);
  };

  /** Whether the person may have been in the BankID app on this device while a call of the order ran that left at `left`: the page was hidden for a part of it, or all through it. */
  const wasAway = (order: Order, left: number) => order.kind === "this-device" && (turned >= left || document.visibilityState === "hidden");
  /** A call of the order, which left at `left` with the nonce `sent` or with none, failed. */
  const failed = (order: Order, failure: Failure, sent: string | undefined, left: number, isLate: boolean) => {
    order.starting = false;
    if (order !== current) {
      return;
    }
    if (isFinal(failure)) {
      // A refusal says that the order is unknown, used or failed.
      order.over = failure.kind === "refused";
      if (!isLate || (failure.kind === "refused" && failure.problem.code === "bankid-unknown-person")) {
        end({ why: "call", failure });
      }
      return;
    }
    const asked = asksToWait(failure) ? Math.max((failure.retryAfterSeconds ?? 0) * SECOND, ASKS_AFTER_MS) : undefined;
    if (rests()) {
      askLater(order, asked);
      return;
    }
    const took = clock() - left;
    // From the end of the failure before to this call's start is the page's own wait: a second, however long the page slept in it, or less when the nonce came.
    const failingFor = (order.failing === undefined ? 0 : order.failing.ms + Math.min(left - order.failing.at, ASKS_AFTER_MS)) + took;
    const { down } = order;
    order.failing = undefined;
    order.down = 0;
    if (failure.kind === "offline") {
      given.onOffline();
      askLater(order);
    } else if (asksToWait(failure)) {
      if (failure.problem.code === "bankid-unavailable") {
        order.down = down + 1;
      } else {
        show(shown.phase === "pending" ? { ...shown, warning: failure } : { phase: "starting", warning: failure });
      }
      if (order.down === DOWN_LIMIT) {
        end({ why: "call", failure });
      } else {
        askLater(order, asked);
      }
    } else if (order.id !== undefined && (sleptThrough(failure, took) || wasAway(order, left))) {
      askAgain(order, sent);
    } else if (order.id === undefined || failure.kind === "timeout" || failingFor >= FAILS_FOR_MS) {
      // A call that timed out has taken the 30 seconds by itself.
      end({ why: "call", failure });
    } else {
      order.failing = { ms: failingFor, at: clock() };
      askAgain(order, sent);
    }
  };

  const close = () => {
    stopAsking();
    stopTime();
    current = undefined;
    closed = true;
  };
  return {
    /** What the view gives has changed. */
    give: (now: Given) => {
      given = now;
      if (now.online) {
        const call = held;
        held = undefined;
        call?.();
      }
    },
    /** The view shows, with an order of `its` kind. */
    enter: (its: OrderKind) => {
      closed = false;
      kind = its;
      // Nothing of an order of another kind stays, such as its code or its scan.
      show(STARTING);
      const order = newOrder();
      current = order;
      // In a microtask: React's development mode opens a view, closes it and opens it again at once, and one start goes.
      queueMicrotask(() => {
        if (order === current) {
          next(order);
        }
      });
    },
    /** The view has gone, or takes another kind. */
    leave: close,
    /** The page went out of the person's sight, or came back into it. */
    turn: () => {
      turned = clock();
    },
    extend: () => {
      if (displayEnds === undefined || current === undefined) {
        return;
      }
      displayEnds = clock() + DISPLAY_MS;
      look();
      // A start that runs, or that waits to be sent again, gives the new order by itself.
      if (current.id !== undefined) {
        cancelAtServer(current);
        begin();
      }
    },
    retry: () => {
      if (shown.phase !== "ended" || shown.retrying) {
        return;
      }
      const { end: before } = shown;
      show({ ...shown, retrying: true });
      if (current?.starting === true) {
        return;
      }
      // After the time ran out the start itself cancels the order at the server.
      if (current !== undefined && before.why !== "time-out") {
        cancelAtServer(current);
      }
      begin();
    },
    cancel: () => {
      if (current !== undefined) {
        cancelAtServer(current);
      }
      close();
    },
  };
}

/**
 * Keeps the view's order: it starts as the view opens, and the page asks for
 * it until it ends or the view goes. Another `kind` starts one of that kind in
 * its place, and shows as starting from its first render on: the view calls
 * `cancel` first, for the order before.
 */
export function useOrder({ use, kind, online, onOffline }: OrderOptions): OrderControls {
  const [shown, setShown] = useState<Shown>({ kind, state: STARTING });
  const [orders] = useState(() => openOrders({ use, online, onOffline }, setShown));
  // With the change on the screen, not after it: once the page shows that the browser is offline, no call leaves.
  useLayoutEffect(() => {
    orders.give({ use, online, onOffline });
  }, [orders, use, online, onOffline]);
  useEffect(() => {
    orders.enter(kind);
    return orders.leave;
  }, [orders, kind]);
  useEffect(() => {
    document.addEventListener("visibilitychange", orders.turn);
    return () => {
      document.removeEventListener("visibilitychange", orders.turn);
    };
  }, [orders]);
  return { state: shown.kind === kind ? shown.state : STARTING, extend: orders.extend, retry: orders.retry, cancel: orders.cancel };
}
