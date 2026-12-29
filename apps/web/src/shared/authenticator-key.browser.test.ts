// SPDX-License-Identifier: AGPL-3.0-only

// The key in the address of an authenticator app's secret, as the page shows
// it and as "Kopiera" gives it. The keys are made up.

import { expect, it } from "vitest";
import { authenticatorKeyOf } from "./authenticator-key.ts";

const KEY = "MADEUPKEYMADEUPKEYMADEUPKEYMADEU";
const uriOf = (key: string) => `otpauth://totp/NortFox:elin.sten%40example.org?secret=${key}&issuer=NortFox`;

it.each([
  [KEY, "MADE UPKE YMAD EUPK EYMA DEUP KEYM ADEU"],
  ["MADEUPK", "MADE UPK"],
  ["MADEUPKE", "MADE UPKE"],
  ["MADE", "MADE"],
  ["", ""],
])("gives the key and its groups of four, with a space between them and none at the end: %s", (key, grouped) => {
  expect(authenticatorKeyOf(uriOf(key))).toEqual({ key, grouped });
});

it("is empty for an address with no key", () => {
  expect(authenticatorKeyOf("otpauth://totp/NortFox:elin.sten%40example.org?issuer=NortFox")).toEqual({ key: "", grouped: "" });
});

it("leaves no copy of the key in the browser's last match of a regular expression, which the page keeps until another one matches", () => {
  /made-up/u.exec("made-up");
  authenticatorKeyOf(uriOf(KEY));
  expect(Reflect.get(RegExp, "input")).toBe("made-up");
});
