// SPDX-License-Identifier: AGPL-3.0-only

// The message of a failed action on a page outside the app, which is not a
// sign-in (docs/design/rules.md, section 5; login.md, section 1): the
// server's text for a refusal, in the warning look for a 429 and a 503, and
// what did not happen, in the action's own words, when the server failed or
// gave no answer in 30 seconds. A 401 and offline give none. The message
// takes focus when it shows. The offline bar shows only while offline.

import { message, sv, translator } from "@nortfox/i18n";
import { describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { OfflineBar, PageMessage, actionMessage } from "./page-message.tsx";

const { t } = translator("sv", sv);

const NOT_DONE = message("consent.not-approved");
const WHAT = t("consent.not-approved");
const ERROR_ID = "0b6f3c2e-4d1a-4f8e-9c3b-2a1d0e9f8c7b";
const problem = (status: number) => ({ type: "about:blank", title: "Made up", status, detail: "Made-up detail of the refusal.", code: "made-up-code" });

describe("actionMessage", () => {
  it("gives each failure its look, or none, and says what did not happen when the server failed", () => {
    expect(actionMessage({ kind: "refused", status: 422, problem: problem(422) }, NOT_DONE)).toEqual({ look: "refusal", text: { written: "Made-up detail of the refusal.", keys: "problem.made-up-code" } });
    expect(actionMessage({ kind: "refused", status: 429, problem: problem(429) }, NOT_DONE)).toEqual({ look: "warning", text: { written: "Made-up detail of the refusal.", keys: "problem.made-up-code" } });
    expect(actionMessage({ kind: "refused", status: 503, problem: problem(503) }, NOT_DONE)).toEqual({ look: "warning", text: { written: "Made-up detail of the refusal.", keys: "problem.made-up-code" } });
    expect(actionMessage({ kind: "not-allowed", problem: problem(403) }, NOT_DONE)).toEqual({ look: "refusal", text: { written: "Made-up detail of the refusal.", keys: "problem.made-up-code" } });
    expect(actionMessage({ kind: "server-failed", errorId: ERROR_ID }, NOT_DONE)).toEqual({ look: "server", text: { why: "outside.server-failed-then", notDone: NOT_DONE }, errorId: ERROR_ID });
    expect(actionMessage({ kind: "timeout" }, NOT_DONE)).toEqual({ look: "server", text: { why: "outside.timeout-then", notDone: NOT_DONE } });
    expect(actionMessage({ kind: "signed-out" }, NOT_DONE)).toBeUndefined();
    expect(actionMessage({ kind: "offline" }, NOT_DONE)).toBeUndefined();
  });
});

describe("PageMessage", () => {
  it.each(["refusal", "warning"] as const)("shows a %s with the server's text, as an alert that takes focus", async (look) => {
    await render(<PageMessage message={{ look, text: { written: "Made-up detail of the refusal.", keys: "problem.made-up-code" } }} onRetry={() => undefined} />);
    const alert = page.getByRole("alert");
    await expect.element(alert.getByText("Made-up detail of the refusal.")).toBeVisible();
    await expect.element(alert).toHaveAttribute("data-look", look);
    await expect.element(alert).toHaveFocus();
  });

  it("shows the server-failed look with Försök igen as an outline button, which needs a connection while offline", async () => {
    const onRetry = vi.fn();
    const shown = await render(<PageMessage message={{ look: "server", text: { why: "outside.timeout-then", notDone: NOT_DONE } }} onRetry={onRetry} />);
    await expect.element(page.getByRole("alert").getByText(t("outside.timeout-then", { what: WHAT }))).toBeVisible();
    const retry = page.getByRole("button", { name: t("outside.retry") });
    await expect.element(retry).toHaveClass(/cn-button-variant-outline/);
    await retry.click();
    expect(onRetry).toHaveBeenCalledTimes(1);
    await shown.rerender(<PageMessage message={{ look: "server", text: NOT_DONE }} onRetry={onRetry} disabledReason={t("outside.needs-connection")} />);
    await expect.element(retry).toHaveAttribute("aria-disabled", "true");
  });
});

describe("OfflineBar", () => {
  it("shows only while the browser is offline", async () => {
    const shown = await render(<OfflineBar online={false} />);
    await expect.element(page.getByRole("status").getByText(t("outside.offline"))).toBeVisible();
    await shown.rerender(<OfflineBar online />);
    expect(page.getByText(t("outside.offline")).elements()).toEqual([]);
  });
});
