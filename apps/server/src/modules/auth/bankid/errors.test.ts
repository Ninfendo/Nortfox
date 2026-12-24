// SPDX-License-Identifier: AGPL-3.0-only

// The table of BankID's errors (slice 2f, part 3b; issue section 6; plan
// 2.14), as data: each source and kind of a provider's error gives its
// answer. The database tests walk the table through the API
// (bankid-errors.db.test.ts); these read it alone, with the kinds that only
// the table's edges give.

import { describe, expect, it } from "vitest";
import type { AfterAnswerTask } from "../../../api/after-answer.ts";
import { ok } from "../../../api/operation.ts";
import { BANKID_RETRY_AFTER_SECONDS, MAINTENANCE_LIMIT, answeringStart, cancelAtBankId, collectErrorAnswerOf, errorAnswerOf, ownErrorAgain, reportLater, startAnswers } from "./errors.ts";
import { BankIdProviderError, type BankIdProvider } from "./provider.ts";

/** A queue for work after the answer that keeps each task, and runs none. */
function queue(): { readonly later: (task: AfterAnswerTask) => void; readonly tasks: AfterAnswerTask[] } {
  const tasks: AfterAnswerTask[] = [];
  return { later: (task) => tasks.push(task), tasks };
}

/** What each queued task rejects with, by its message. */
async function rejections(tasks: readonly AfterAnswerTask[]): Promise<string[]> {
  const settled = await Promise.allSettled(tasks.map((task) => task(() => undefined)));
  return settled.map((each) => (each.status === "rejected" ? (each.reason as Error).message : "resolved"));
}

describe("the table of BankID's errors", () => {
  it.each([
    ["bankid", "alreadyInProgress", "already-in-progress"],
    ["bankid", "requestTimeout", "bankid-failed"],
    ["bankid", "internalError", "bankid-failed"],
    ["bankid", "somethingNew", "bankid-failed"],
    ["bankid", "unknown-code", "bankid-failed"],
    ["bankid", "maintenance", "maintenance"],
    ["bankid", "invalidParameters", "own-error"],
    ["bankid", "unauthorized", "own-error"],
    ["bankid", "notFound", "own-error"],
    ["bankid", "methodNotAllowed", "own-error"],
    ["bankid", "unsupportedMediaType", "own-error"],
    ["transport", "connection", "bankid-failed"],
    ["transport", "timeout", "bankid-failed"],
    ["transport", "unreadable-answer", "bankid-failed"],
    ["transport", "tls", "own-error"],
    ["transport", "a kind the transport does not give", "own-error"],
    ["other", "TypeError", "own-error"],
    ["other", "maintenance", "own-error"],
  ] as const)("answers the source %s with the kind %s as %s", (source, kind, answer) => {
    expect(errorAnswerOf(new BankIdProviderError("collect", source, kind, 400))).toBe(answer);
  });

  it("answers any error that is no provider's error as NortFox's own", () => {
    expect(errorAnswerOf(new Error("made up"))).toBe("own-error");
    expect(errorAnswerOf("made up")).toBe("own-error");
  });

  it("waits 5 seconds for BankID's maintenance at a start, and takes three maintenance answers in a row at a collect", () => {
    expect(BANKID_RETRY_AFTER_SECONDS).toBe(5);
    expect(MAINTENANCE_LIMIT).toBe(3);
  });
});

// Issue #222: BankID refuses a further collect of an order that it has answered completed or failed with invalidParameters, and with no other answer.
describe("BankID's error at a collect, by what the claim gave", () => {
  it("reads invalidParameters of BankID's at a takeover as the earlier collect's answer, and as NortFox's own error at any other collect", () => {
    const error = new BankIdProviderError("collect", "bankid", "invalidParameters", 400);
    expect(collectErrorAnswerOf(error, "taken-over")).toBe("answered-before");
    expect(collectErrorAnswerOf(error, "claimed")).toBe("own-error");
  });

  it.each([
    ["bankid", "alreadyInProgress"],
    ["bankid", "requestTimeout"],
    ["bankid", "internalError"],
    ["bankid", "somethingNew"],
    ["bankid", "maintenance"],
    ["bankid", "unauthorized"],
    ["bankid", "notFound"],
    ["bankid", "methodNotAllowed"],
    ["bankid", "unsupportedMediaType"],
    ["transport", "connection"],
    ["transport", "timeout"],
    ["transport", "unreadable-answer"],
    ["transport", "tls"],
    ["transport", "invalidParameters"],
    ["other", "invalidParameters"],
  ] as const)("answers the source %s with the kind %s by the table, whatever the claim gave", (source, kind) => {
    const error = new BankIdProviderError("collect", source, kind, 400);
    for (const claim of ["claimed", "taken-over"] as const) {
      expect(collectErrorAnswerOf(error, claim)).toBe(errorAnswerOf(error));
    }
  });

  it("answers an error that is no provider's error as NortFox's own, also at a takeover", () => {
    expect(collectErrorAnswerOf(new Error("invalidParameters"), "taken-over")).toBe("own-error");
  });
});

describe("answeringStart", () => {
  it("answers a start's error by the table, and reports BankID's failure alone, after the answer", async () => {
    const answers = [];
    const { later, tasks } = queue();
    for (const kind of ["alreadyInProgress", "requestTimeout", "maintenance"]) {
      answers.push(await answeringStart(later, () => Promise.reject(new BankIdProviderError("start", "bankid", kind, 400))));
    }
    expect(answers).toEqual([
      { ok: false, refusal: { kind: "rule", refusal: { code: "bankid-already-in-progress", detail: { key: "problem.bankid-already-in-progress" } } } },
      { ok: false, refusal: { kind: "bankid-failed" } },
      { ok: false, refusal: { kind: "bankid-unavailable", retryAfterSeconds: 5 } },
    ]);
    expect(await rejections(tasks)).toEqual(["The BankID provider's start failed: requestTimeout (bankid), status 400."]);
  });

  it("throws on an error of NortFox's own, any other error, and a provider's error of another call, as they are", async () => {
    const { later, tasks } = queue();
    const own = new BankIdProviderError("start", "transport", "tls", undefined);
    await expect(answeringStart(later, () => Promise.reject(own))).rejects.toBe(own);
    const other = new Error("No address.");
    await expect(answeringStart(later, () => Promise.reject(other))).rejects.toBe(other);
    const cancel = new BankIdProviderError("cancel", "bankid", "requestTimeout", 408);
    await expect(answeringStart(later, () => Promise.reject(cancel))).rejects.toBe(cancel);
    expect(tasks).toEqual([]);
  });

  it("gives a start's own answer, and startAnswers gives a handler with the call's queue", async () => {
    const { later } = queue();
    expect(await answeringStart(later, () => Promise.resolve(ok("started")))).toEqual(ok("started"));
    const handler = startAnswers((_call: { readonly later: typeof later }, input: string) => Promise.reject(new BankIdProviderError("start", "bankid", input, 503)));
    expect(await handler({ later }, "maintenance")).toEqual({ ok: false, refusal: { kind: "bankid-unavailable", retryAfterSeconds: 5 } });
  });
});

describe("the rest", () => {
  it("reports a cancel's error after the answer, and never throws it", async () => {
    const { later, tasks } = queue();
    const refusing: BankIdProvider = {
      start: () => Promise.reject(new Error("unused")),
      collect: () => Promise.reject(new Error("unused")),
      cancel: () => Promise.reject(new BankIdProviderError("cancel", "bankid", "invalidParameters", 400)),
    };
    await cancelAtBankId(refusing, "a made-up order reference", later);
    await cancelAtBankId({ ...refusing, cancel: () => Promise.resolve() }, "a made-up order reference", later);
    expect(await rejections(tasks)).toEqual(["The BankID provider's cancel failed: invalidParameters (bankid), status 400."]);
  });

  it("reports a thrown value that is no Error by its text", async () => {
    const { later, tasks } = queue();
    reportLater(later, "made up");
    expect(await rejections(tasks)).toEqual(["made up"]);
  });

  it("names no error of the provider's in the notice of a later collect", () => {
    expect(ownErrorAgain().message).toBe("A BankID order that failed on an error of NortFox's own at an earlier collect was collected again.");
  });
});
