// SPDX-License-Identifier: AGPL-3.0-only

// The install secret: a key id from 1 to 255 and at least 32 secret bytes.
// HKDF-SHA256 derives one key of 32 bytes for each use, with the use's name
// as its info, so no two uses share a key. The key never shows itself: not
// in a log line, not as JSON. The check value is a fixed text sealed under
// the key, which a later start opens to know it has the same key.

import { createHmac, hkdfSync } from "node:crypto";
import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { InstallKey, MAC_PURPOSES, SEAL_PURPOSES, checkValue, opensCheckValue } from "./install-key.ts";

const SECRET = Buffer.from("9f2c4e6a8b0d1f3a5c7e9b1d3f5a7c9e0b2d4f6a8c0e1f3b5d7a9c1e3f5b7d9a", "hex");
const KEY = new InstallKey(7, SECRET);

describe("an install key", () => {
  it("has a key id from 1 to 255 and a secret of at least 32 bytes", () => {
    expect(new InstallKey(1, SECRET).keyId).toBe(1);
    expect(new InstallKey(255, Buffer.alloc(32)).keyId).toBe(255);
    for (const keyId of [0, 256, -1, 1.5, Number.NaN]) {
      expect(() => new InstallKey(keyId, SECRET)).toThrow("The install secret's key id must be a whole number from 1 to 255.");
    }
    expect(() => new InstallKey(1, Buffer.alloc(31))).toThrow("The install secret must be at least 32 bytes.");
  });

  it("derives one 32-byte key for each use with HKDF-SHA256, the use's name as the info and no salt", () => {
    const uses = [...SEAL_PURPOSES, ...MAC_PURPOSES];
    expect(uses).toEqual([
      "totp-secret v1",
      "provider-secret v1",
      "key-check v1",
      "email-code v1",
      "recovery-code v1",
      "identifier v1",
      "idempotency-fingerprint v1",
    ]);
    const keys = uses.map((use) => KEY.key(use));
    for (const [index, use] of uses.entries()) {
      expect(keys[index]).toEqual(Buffer.from(hkdfSync("sha256", SECRET, Buffer.alloc(0), use, 32)));
    }
    expect(new Set(keys.map((key) => key.toString("hex"))).size).toBe(uses.length);
  });

  it("derives other keys from another secret, and the same from the same", () => {
    expect(new InstallKey(7, SECRET).key("totp-secret v1")).toEqual(KEY.key("totp-secret v1"));
    expect(new InstallKey(7, Buffer.alloc(32, 1)).key("totp-secret v1")).not.toEqual(KEY.key("totp-secret v1"));
  });

  it("gives a copy of a key, so a caller cannot change it", () => {
    KEY.key("identifier v1").fill(0);
    expect(KEY.key("identifier v1")).toEqual(Buffer.from(hkdfSync("sha256", SECRET, Buffer.alloc(0), "identifier v1", 32)));
  });

  it("keeps no copy of the secret that a change of the caller's buffer reaches", () => {
    const given = Buffer.from(SECRET);
    const key = new InstallKey(7, given);
    given.fill(0);
    expect(key.key("totp-secret v1")).toEqual(KEY.key("totp-secret v1"));
  });

  it("makes an HMAC-SHA256 under the key of its use, as 64 lower-case hexadecimal digits", () => {
    const mac = KEY.mac("identifier v1", "anna.lind@example.com");
    expect(mac).toBe(createHmac("sha256", KEY.key("identifier v1")).update("anna.lind@example.com").digest("hex"));
    expect(mac).toMatch(/^[0-9a-f]{64}$/);
    expect(KEY.mac("identifier v1", Buffer.from("anna.lind@example.com"))).toBe(mac);
    expect(KEY.mac("email-code v1", "anna.lind@example.com")).not.toBe(mac);
  });

  it("never shows its secret or a derived key: not inspected, not as JSON, not as text", () => {
    const shown = [inspect(KEY), inspect({ nested: { KEY } }, { depth: 5 }), JSON.stringify(KEY), JSON.stringify({ KEY }), String(KEY), String(KEY.keyId)];
    for (const text of shown) {
      expect(text).not.toContain(SECRET.toString("hex"));
      expect(text).not.toContain(SECRET.toString("base64"));
      for (const use of [...SEAL_PURPOSES, ...MAC_PURPOSES]) {
        expect(text).not.toContain(KEY.key(use).toString("hex"));
      }
    }
    expect(inspect(KEY)).toBe("InstallKey { keyId: 7 }");
    expect(JSON.stringify(KEY)).toBe('{"keyId":7}');
    expect(String(KEY)).toBe("InstallKey 7");
  });
});

describe("an install key with old keys", () => {
  const OLD_SECRET = Buffer.from("0a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9", "hex");
  const OLDER_SECRET = Buffer.from("f9e8d7c6b5a4938271605f4e3d2c1b0af9e8d7c6b5a4938271605f4e3d2c1b0a", "hex");

  it("carries each old key by its key id, gives none for another key id, and keeps its own keys for every new value", () => {
    const old = new InstallKey(4, OLD_SECRET);
    const older = new InstallKey(1, OLDER_SECRET);
    const key = new InstallKey(7, SECRET, [old, older]);
    expect(key.keyOf(7)).toBe(key);
    expect(key.keyOf(4)).toBe(old);
    expect(key.keyOf(1)).toBe(older);
    for (const keyId of [0, 2, 3, 5, 255, 1.5]) {
      expect(key.keyOf(keyId)).toBeUndefined();
    }
    expect(key.oldKeyIds).toEqual([1, 4]);
    expect(KEY.oldKeyIds).toEqual([]);
    expect(KEY.keyOf(7)).toBe(KEY);
    expect(KEY.keyOf(4)).toBeUndefined();
    // Its own keys are the install secret's, as without old keys.
    expect(key.keyId).toBe(7);
    for (const use of [...SEAL_PURPOSES, ...MAC_PURPOSES]) {
      expect(key.key(use)).toEqual(KEY.key(use));
    }
    expect(key.mac("identifier v1", "anna.lind@example.com")).toBe(KEY.mac("identifier v1", "anna.lind@example.com"));
    // An old key carries no old keys of its own.
    expect(old.keyOf(4)).toBe(old);
    expect(old.keyOf(1)).toBeUndefined();
  });

  it("refuses an old key of its own key id, two old keys of one key id, and an old key that carries old keys", () => {
    expect(() => new InstallKey(7, SECRET, [new InstallKey(7, OLD_SECRET)])).toThrow("An old key has key id 7, the install secret's own. An old key has a key id of its own.");
    expect(() => new InstallKey(7, SECRET, [new InstallKey(4, OLD_SECRET), new InstallKey(4, OLDER_SECRET)])).toThrow("Two old keys have key id 4. Each old key has a key id of its own.");
    expect(() => new InstallKey(7, SECRET, [new InstallKey(4, OLD_SECRET, [new InstallKey(1, OLDER_SECRET)])])).toThrow(
      "The old key of key id 4 carries old keys of its own. Give every old key to the install secret itself.",
    );
  });

  it("never shows a secret or a derived key of an old key: inspected, it names only the key ids", () => {
    const old = new InstallKey(4, OLD_SECRET);
    const key = new InstallKey(7, SECRET, [old]);
    const shown = [inspect(key), inspect({ nested: { key } }, { depth: 5 }), JSON.stringify(key), String(key)];
    for (const text of shown) {
      for (const secret of [SECRET, OLD_SECRET]) {
        expect(text).not.toContain(secret.toString("hex"));
        expect(text).not.toContain(secret.toString("base64"));
      }
      for (const use of [...SEAL_PURPOSES, ...MAC_PURPOSES]) {
        expect(text).not.toContain(old.key(use).toString("hex"));
        expect(text).not.toContain(key.key(use).toString("hex"));
      }
    }
    expect(inspect(key)).toBe("InstallKey { keyId: 7, oldKeyIds: [ 4 ] }");
    expect(JSON.stringify(key)).toBe('{"keyId":7}');
    expect(String(key)).toBe("InstallKey 7");
  });
});

describe("the key check value", () => {
  it("opens with the key that made it", () => {
    expect(opensCheckValue(KEY, checkValue(KEY))).toBe(true);
  });

  it("does not open with another secret under the same key id, nor under another key id", () => {
    const value = checkValue(KEY);
    expect(opensCheckValue(new InstallKey(7, Buffer.alloc(32, 1)), value)).toBe(false);
    expect(opensCheckValue(new InstallKey(8, SECRET), value)).toBe(false);
  });

  it("does not open when it is not a sealed value", () => {
    expect(opensCheckValue(KEY, Buffer.alloc(0))).toBe(false);
    expect(opensCheckValue(KEY, Buffer.alloc(60, 1))).toBe(false);
  });

  it("of an old key opens with that old key alone: the install secret that carries it opens no check value but its own", () => {
    const old = new InstallKey(4, Buffer.alloc(32, 4));
    const key = new InstallKey(7, SECRET, [old]);
    expect(opensCheckValue(old, checkValue(old))).toBe(true);
    expect(opensCheckValue(key, checkValue(old))).toBe(false);
    expect(opensCheckValue(key, checkValue(KEY))).toBe(true);
    expect([...checkValue(key).subarray(0, 2)]).toEqual([1, 7]);
  });

  it("is sealed, with the key's id in it, and holds no secret", () => {
    const value = checkValue(KEY);
    expect([...value.subarray(0, 2)]).toEqual([1, 7]);
    expect(value.includes(SECRET)).toBe(false);
    expect(value.toString("latin1")).not.toContain("NortFox");
  });
});
