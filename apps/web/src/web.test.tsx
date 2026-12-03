// SPDX-License-Identifier: AGPL-3.0-only

import { ApiError, type Health } from "@nortfox/client";
import { message } from "@nortfox/i18n";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { App } from "./app.tsx";
import { HealthStatus } from "./health-status.tsx";
import { loadHealth, watchHealth, type HealthState } from "./health.ts";
import page from "../index.html?raw";

function client(answer: () => Promise<Health>) {
  return { getHealth: answer };
}

describe("loadHealth", () => {
  const signal = new AbortController().signal;

  it("reports the version of a server that is up", async () => {
    const up = client(() => Promise.resolve({ status: "ok", version: "1.2.3" }));
    await expect(loadHealth(up, signal)).resolves.toEqual({ kind: "up", version: "1.2.3" });
  });

  it("reports the status of a server that refuses", async () => {
    const refusing = client(() => Promise.reject(new ApiError(503, "GET /v1/health answered 503.")));
    await expect(loadHealth(refusing, signal)).resolves.toEqual({
      kind: "down",
      reason: message("health.answered", { status: 503 }),
    });
  });

  it("reports a server that cannot be reached", async () => {
    const gone = client(() => Promise.reject(new TypeError("fetch failed")));
    await expect(loadHealth(gone, signal)).resolves.toEqual({
      kind: "down",
      reason: message("health.unreachable"),
    });
  });
});

describe("watchHealth", () => {
  it("shows the health once it is loaded", async () => {
    const shown: HealthState[] = [];
    watchHealth(client(() => Promise.resolve({ status: "ok", version: "1.2.3" })), (state) => shown.push(state));
    await expect.poll(() => shown).toEqual([{ kind: "up", version: "1.2.3" }]);
  });

  it("shows nothing after the caller gave up, and cancels the call", async () => {
    const shown: HealthState[] = [];
    let seen: AbortSignal | undefined;
    let answer: (health: Health) => void = () => undefined;
    const slow = {
      getHealth: (options?: { signal?: AbortSignal }) => {
        seen = options?.signal;
        return new Promise<Health>((resolve) => {
          answer = resolve;
        });
      },
    };
    const stop = watchHealth(slow, (state) => shown.push(state));
    stop();
    answer({ status: "ok", version: "1.2.3" });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(seen?.aborted).toBe(true);
    expect(shown).toEqual([]);
  });
});

describe("HealthStatus", () => {
  it("shows each state", () => {
    expect(renderToStaticMarkup(<HealthStatus state={{ kind: "checking" }} />)).toContain(
      "Kontrollerar servern…",
    );
    expect(renderToStaticMarkup(<HealthStatus state={{ kind: "up", version: "1.2.3" }} />)).toContain(
      "<p>Servern är uppe. Version 1.2.3.</p>",
    );
    expect(
      renderToStaticMarkup(<HealthStatus state={{ kind: "down", reason: message("health.unreachable") }} />),
    ).toContain('<p role="alert" class="text-red-700 dark:text-red-400">Servern gick inte att nå.</p>');
  });
});

describe("App", () => {
  it("shows the name and checks the server", () => {
    const html = renderToStaticMarkup(
      <App client={client(() => Promise.resolve({ status: "ok", version: "1.2.3" }))} />,
    );
    expect(html).toContain("NortFox");
    expect(html).toContain("Kontrollerar servern…");
  });
});

describe("the page", () => {
  it("says that it is Swedish, the language of its texts before sign-in (D8)", () => {
    expect(page).toMatch(/<html lang="sv">/u);
  });
});
