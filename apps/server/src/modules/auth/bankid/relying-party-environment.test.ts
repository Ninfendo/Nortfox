// SPDX-License-Identifier: AGPL-3.0-only

// relyingPartyProvider, the one function that part 4's settings call (plan
// F4, S2): the provider of each environment calls that environment's own
// base URL, and its secure context trusts that environment's root alone.
// node:https's request and node:tls's createSecureContext are mocked here,
// so nothing reaches the network, and the PKCS#12 is never read: each
// request fails at once, as with no connection. The ENVIRONMENTS case in
// relying-party.test.ts pins the map; this file pins its use.

import { EventEmitter } from "node:events";
import type * as Https from "node:https";
import type * as Tls from "node:tls";
import { describe, expect, it, vi } from "vitest";
import { RelyingPartyError } from "./provider.ts";
import { relyingPartyProvider, type BankIdEnvironment } from "./relying-party.ts";
import { PRODUCTION_ROOT, TEST_ROOT, type PinnedRoot } from "./roots.ts";

/** What the mocks saw: each request's URL, and each secure context's options. */
const seen = vi.hoisted(() => ({ urls: [] as string[], contexts: [] as unknown[] }));

vi.mock("node:https", async (importOriginal) => {
  const actual = await importOriginal<typeof Https>();
  return {
    ...actual,
    request: (url: URL) => {
      seen.urls.push(url.href);
      const outgoing = Object.assign(new EventEmitter(), {
        end: () => {
          setImmediate(() => {
            outgoing.emit("error", Object.assign(new Error("This test makes no connection."), { code: "ECONNREFUSED" }));
          });
        },
        destroy: () => undefined,
      });
      return outgoing;
    },
  };
});

vi.mock("node:tls", async (importOriginal) => {
  const actual = await importOriginal<typeof Tls>();
  return {
    ...actual,
    createSecureContext: (options: Tls.SecureContextOptions) => {
      seen.contexts.push(options);
      return actual.createSecureContext();
    },
  };
});

/** A made-up PKCS#12 and passphrase: the mocked secure context never reads them. */
const PFX = Buffer.from("made-up, never read");
const PASSPHRASE = "made-up-passphrase";

describe("relyingPartyProvider", () => {
  const cases: readonly (readonly [BankIdEnvironment, string, PinnedRoot])[] = [
    ["production", "https://appapi2.bankid.com/rp/v6.0/", PRODUCTION_ROOT],
    ["test", "https://appapi2.test.bankid.com/rp/v6.0/", TEST_ROOT],
  ];

  it.each(cases)("the provider of %s calls %s, and trusts that environment's root alone", async (environment, baseUrl, root) => {
    seen.urls.length = 0;
    seen.contexts.length = 0;
    const provider = relyingPartyProvider(environment, PFX, PASSPHRASE);
    expect(seen.contexts).toEqual([{ pfx: PFX, passphrase: PASSPHRASE, ca: [root.pem], minVersion: "TLSv1.2", maxVersion: "TLSv1.3" }]);
    for (const call of [provider.start({ endUserIp: "192.0.2.10", kind: "other-device" }), provider.collect("made-up-order"), provider.cancel("made-up-order")]) {
      const error: unknown = await call.then(
        () => undefined,
        (caught: unknown) => caught,
      );
      expect(error).toBeInstanceOf(RelyingPartyError);
      expect(error).toMatchObject({ source: "transport", code: "connection" });
    }
    expect(seen.urls).toEqual([`${baseUrl}auth`, `${baseUrl}collect`, `${baseUrl}cancel`]);
  });
});
