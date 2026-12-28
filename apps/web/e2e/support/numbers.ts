// SPDX-License-Identifier: AGPL-3.0-only

// The test personnummer that a spec adds to a person (issue #148, U6). A
// number that is added never goes, and no other NortFox ID can have it, and
// all specs of a run share one install, so each spec that adds one has its
// own here. They are of the fixture guard's list
// (scripts/fixtures/test-values.txt), which has four in all. A number that
// is only typed, and never added, needs no entry.

/** The number that pin.spec.ts adds on Personuppgifter. */
export const ADDED = "19900101-2385";

/** The number, a samordningsnummer, that another person of pin.spec.ts has already. */
export const HELD = "20260161-2381";

/** The number of recovery-code.spec.ts's person, whose "Återställning" then has no code to make. */
export const FOR_THE_CODE_CARD = "20000101-2384";
