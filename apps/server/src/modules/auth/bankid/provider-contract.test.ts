// SPDX-License-Identifier: AGPL-3.0-only

// The provider contract (issue, the plan's first done-when line; plan PL1,
// F12 and 2.6), once against the fake provider of the tests and once
// against the relying party provider, which speaks to the stand-in over
// mutual TLS. The suite lives in apps/server/test, which no Vitest project
// runs, so it runs from here.

import { FakeBankId } from "../../../../test/bankid.ts";
import { providerContract } from "../../../../test/bankid-contract.ts";
import { standIn } from "../../../../test/bankid-stand-in.ts";
import { relyingParty } from "./relying-party.ts";

providerContract("the fake provider", () => {
  const fake = new FakeBankId();
  return Promise.resolve({
    provider: fake,
    drive: {
      complete: (orderRef, personalIdentityNumber, deviceIpAddress) => {
        fake.complete(orderRef, personalIdentityNumber, deviceIpAddress);
      },
      fail: (orderRef, hintCode) => {
        fake.fail(orderRef, hintCode);
      },
      hint: (orderRef, hintCode) => {
        fake.hint(orderRef, hintCode);
      },
      errNext: (code, status) => {
        fake.errNext(code, status);
      },
    },
  });
});

providerContract("the relying party provider against the stand-in", async () => {
  const stand = await standIn();
  return {
    provider: relyingParty(stand.endpoint, stand.credentials),
    drive: {
      complete: (orderRef, personalIdentityNumber, deviceIpAddress) => {
        stand.complete(orderRef, personalIdentityNumber, deviceIpAddress);
      },
      fail: (orderRef, hintCode) => {
        stand.fail(orderRef, hintCode);
      },
      hint: (orderRef, hintCode) => {
        stand.hint(orderRef, hintCode);
      },
      errNext: (code, status, details) => {
        stand.answerNext(status, { errorCode: code, details });
      },
    },
    close: () => stand.close(),
  };
});
