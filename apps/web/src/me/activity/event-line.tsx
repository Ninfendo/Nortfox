// SPDX-License-Identifier: AGPL-3.0-only

// The line of an event of Kontoaktivitet (docs/design/screens/profile.md,
// section 3; issue #148's table): what happened, and at its end the one
// thing that the event is about, after " - ", as on the established page.
// An event about nothing else, and one that lacks its thing, has the words
// alone. A client's name, which an MCP client gave itself and a company gave
// a client of the compatible API, stands in quotes, so a client named "Webb"
// never reads as the page's own words. A double quote in the name shows as a
// single one, as does each other sign that NortFox knows to read as one
// (docs/design/screens/profile.md).
// What a person, a client or a provider's account is named is isolated, in
// a box of its own, so no character in it reorders the text around it or
// paints over it (shared/isolated.tsx).

import type { AccountEvent, AccountEventDetails } from "@nortfox/client";
import type { AnyTextKey, Translator } from "@nortfox/i18n";
import type { ReactNode } from "react";
import { Isolated, OwnWords, Placed, VALUE, Written } from "../shared/isolated.tsx";
import { useMeTexts } from "../texts.ts";
import { APPLICATION_WORDS, TWO_STEP_WORDS, eventWords, wordOf, type ListedKind } from "./event-words.ts";

interface Context {
  readonly texts: Translator<AnyTextKey>;
  /** The provider's name, or its id while no call has given its name. */
  readonly providerName: (id: string) => string;
}

/** The one thing that an event is about, or undefined when the event lacks it. */
type ThingOf = (details: AccountEventDetails, context: Context) => ReactNode;

const nothing: ThingOf = () => undefined;

/**
 * The marks that a reader takes for a double quote: Unicode's quotation
 * marks and their ornaments, and the marks that its list of look-alikes (UTS
 * 39) gives for one, with the six that hold a quote and an accent in one
 * character. Then what a drawing of each sign in the page's font showed, and
 * in Windows' where that font has none: two raised dots, also with an
 * accent, two or three raised strokes, and signs that are drawn as « and »
 * are, such as the brackets of a title in Chinese. That list's letters of
 * other scripts, such as the Hebrew yod, are not here: a name in their
 * script needs them (STRAY_LETTERS and ONE_YOD).
 */
const DOUBLE = "\"\u00A8\u00AB\u00BB\u02BA\u02DD\u02EE\u02F5\u02F6\u0385\u05F4\u0832\u1809\u1C7F\u1CD3\u1FC1\u1FCD-\u1FCF\u1FDD-\u1FDF\u1FED\u1FEE\u201C-\u201F\u2033\u2034\u2036\u2037\u2057\u226A\u226B\u275D\u275E\u2760\u27EA\u27EB\u2AA1\u2AA2\u2E42\u2E8C\u2E8D\u3003\u300A\u300B\u301D-\u301F\uA4C6\uFBB4\uFF02\u{10108}\u{10109}\u{107B7}\u{1F5E5}\u{1F676}-\u{1F678}";
/**
 * The same for a single one, of which two side by side read as a double one:
 * any small stroke or dot that stands clear of the line's foot and is no
 * letter's accent, such as a breath mark of sheet music or half a raised
 * bracket, every sign of Byzantine music, and signs that are drawn as ‹ and
 * › are. The first is a combining mark, the comma at the end of the letter
 * before it.
 */
const SINGLE = "\u0315'`\u00B4\u02B9\u02BB-\u02BF\u02C2\u02C3\u02C8\u02CA\u02CB\u02D1-\u02D3\u02E1\u02F4\u02F9\u02FA\u0374\u0384\u0559-\u055D\u05F3\u07F4\u07F5\u0824\u0828\u0971\u1808\u1C78\u1C7E\u1D35\u1DA5\u1DA6\u1FBD\u1FBF\u1FEF\u1FFD\u1FFE\u2018-\u201B\u2032\u2035\u2039\u203A\u207D\u207E\u2329\u232A\u275B\u275C\u275F\u276E\u276F\u27E8\u27E9\u2CFF\u2E00-\u2E0D\u2E22\u2E23\u2E2F\u2E59\u2E5A\u3008\u3009\uA67F\uA717-\uA71A\uA720\uA724\uA725\uA78B\uA78C\uFBB2\uFE10\uFE11\uFE45\uFE46\uFF07\uFF40\u{10107}\u{1056F}\u{10782}\u{107B6}\u{10A50}\u{10EAD}\u{11A41}\u{11C43}\u{1D000}-\u{1D0F5}\u{1D105}\u{1D112}\u{1D13E}\u{1D18C}\u{1D19B}\u{1D19E}-\u{1D1A0}\u{1D1A5}\u{1D1A8}\u{1D1B4}\u{1D1B5}\u{1D1C1}-\u{1D1C3}\u{1E94B}";
/** A character that shows nothing, by Unicode's Default_Ignorable_Code_Point. */
const UNSEEN = "\\p{DI}";
/** What leaves two marks side by side: a character that shows nothing, a space narrower than a word's in the page's font, or a sign that takes no width, as one that is drawn under the letters before it. */
const BETWEEN = `${UNSEEN}\u0605\u070F\u2005\u2006\u2009\u200A\u202F\u205F\u23E1\u2E0F-\u2E11\uA721\uA8FA`;
/** A combining mark that shows, with no letter under it: it stands in its space as a quote does. */
const ON_A_SPACE = `(?!${UNSEEN})\\p{M}(?<=\\p{Zs}${UNSEEN}*\\p{M})`;
/**
 * A combining mark of no one script, at the start of the name, after the
 * empty pattern of Braille or after a character that shows nothing and is no
 * mark itself: the browser draws it beside the letter before it, not over
 * it. A mark of a script of its own may stand so in a word, as in Bengali.
 */
const ON_NOTHING = `[\u0300-\u034E\u0350-\u036F\u0483-\u0487\u1DC0-\u1DFF\u20D0-\u20F0\uFE20-\uFE2F\u1AB0-\u1AFF](?<=(?:^|\u2800|(?!\\p{M})${UNSEEN})\\p{M}*.)`;
/** A combining mark of two small strokes or dots on a sign, as on a full stop, where it reads as a small double quote. On a letter it is an accent, and another mark on a sign, as in an emoji, is no quote. */
const ON_A_SIGN = `[\u0308\u030B\u030E\u030F\u0344\u1DC0\u1DC1](?<=[\\p{P}\\p{S}]\\p{M}*.)`;
/** The voiced sound mark of Japanese, two small strokes, as a combining mark and as a sign of its own. */
const VOICED = "\u3099\u309B\uFF9E";
/** Shan's sign that a word is said twice, two raised strokes. */
const SAID_TWICE = "\uA9E6";
/** Small strokes that stand beside a letter and are no part of its word: the voiced sound mark after anything but a letter of kana, also a long one, and Shan's sign after anything but its script. */
const BESIDE_A_LETTER = `[${VOICED}](?<![\\p{sc=Hira}\\p{sc=Kana}][\u30FC\uFF70]*.)|${SAID_TWICE}(?<!\\p{sc=Mymr}.)`;
/** A Latin letter or a digit, with its marks. */
const LATIN = `[\\p{sc=Latin}0-9][\\p{M}${UNSEEN}]*`;
/** What a word may have between two of its letters: marks, characters that show nothing, and the quotes of a keyboard and of Hebrew, as in Hebrew's short forms. */
const IN_A_WORD = `\\p{M}${UNSEEN}"'\`\u00B4\u05F3\u05F4\u2018-\u201F\u2032\u2033`;
/**
 * Letters, digits and signs of other scripts that are small raised strokes
 * or dots, in no word of their script: right after a Latin letter or a
 * digit, and elsewhere with no other letter of the script before them in the
 * word, and none right after them. They are of Canada's syllabics, such as
 * Cree's, where most of them end a word and one begins it too, Runic,
 * Elymaic, Meroitic, Duployan's shorthand, Mongolian, Arabic, whose signs
 * above a letter have characters of their own, Bopomofo, whose light tone
 * may follow another syllable's tone, Braille, whose empty pattern shows
 * nothing and is no letter here, and Tifinagh.
 */
const STRAY_LETTERS = ([
  ["\\p{sc=Cans}", "\u141F\u1420\u1425\u1426\u1449\u144A\u1483\u1484\u14A1\u14A2\u1505-\u150A\u153E\u15AE\u18D6-\u18DA\u18DE\u18DF"],
  ["\\p{sc=Runr}", "\u16CC\u16CD"],
  ["\\p{sc=Elym}", "\u{10FE9}"],
  ["\\p{sc=Merc}", "\u{109F6}\u{109F7}"],
  ["\\p{sc=Dupl}", "\u{1BC80}\u{1BC82}\u{1BC84}\u{1BC88}"],
  ["\\p{sc=Mong}", "\u1843"],
  ["\\p{sc=Arab}", "\u0674\u06E5\uFC5E-\uFC63\uFE70-\uFE7F"],
  ["\\p{sc=Bopo}", "\u02D9"],
  ["[\u2801-\u28FF]", "\u2801\u2808\u2809"],
  ["\\p{sc=Tfng}", "\u2D6F"],
] as const)
  .map(([script, letters]) => `[${letters}]+(?<!(?![${letters}])${script}[${letters}${IN_A_WORD}]*)(?:(?<=${LATIN}[${letters}]+)|(?!${script}))`)
  .join("|");
/** No word of Hebrew goes on here. Its double accent, two small strokes, is no part of one. */
const NO_HEBREW = "(?!(?!\u059E)\\p{sc=Hebr})";
/** Two of Hebrew's yod in one character, right after a Latin letter or a digit, with the yods after them. The yod is such a stroke too, but one alone stays there: it begins the Hebrew ending of a Latin word. */
const TWO_YODS = `\u05F2(?<=${LATIN}.)[\u05D9\u05F2]*${NO_HEBREW}`;
/** A letter of Hebrew that is no yod. */
const HEBREW = "(?=\\p{L})\\p{sc=Hebr}(?<![\u05D9\u05F2])";
/** What may stand between a yod and the letter that tells its script: more yods, a space, and what a word may have. */
const BESIDE_A_YOD = `[\u05D9\u05F2\\p{Zs}${IN_A_WORD}]*`;
/** A yod beside a quote or another yod, unless it stands in Hebrew: another letter of it is the nearest one before or after it, as in a word that ends with a quote and a yod, and round a yod in quotes. */
const ONE_YOD = `[\u05D9\u05F2](?<!${HEBREW}${BESIDE_A_YOD}.)(?!${BESIDE_A_YOD}${HEBREW})`;
/**
 * The scripts whose marks stay on a Latin letter: Latin's own and those of
 * Greek and of Cyrillic, which are accents, and those of India and its
 * neighbours, where a Latin word may have an ending that begins with a mark,
 * as in Hindi, Bengali or Sylheti.
 */
const KEPT = ["Latn", "Grek", "Cyrl", "Deva", "Beng", "Guru", "Gujr", "Orya", "Taml", "Telu", "Knda", "Mlym", "Sinh", "Sylo", "Cakm", "Mtei", "Newa", "Tirh", "Kthi", "Modi", "Takr", "Dogr", "Sind", "Khoj", "Saur", "Gong", "Gonm", "Gran"].map((script) => `\\p{scx=${script}}`).join("");
/**
 * A combining mark of another script on a Latin letter, a digit or a sign,
 * or at the start of the name: the browser draws it beside that, or on a ring
 * of dots of its own, and most of them are small strokes and dots. So are the
 * double accent and the triple one of Vedic's chant, which India's scripts
 * share. The marks on the signs of Bali's music, of Tibetan and of
 * SignWriting stay, since those are written with them. A script that Unicode
 * gets later is taken as soon as the browser knows its marks.
 */
const OF_ANOTHER_SCRIPT = `(?:[\u1CDA\u1CDB]|(?![${UNSEEN}\\p{scx=Zyyy}\\p{scx=Zinh}${KEPT}])\\p{M})(?<=(?:^|[\\p{sc=Latin}0-9]|(?![\\p{sc=Bali}\\p{sc=Tibt}\\p{sc=Sgnw}])[\\p{P}\\p{S}])[\\p{M}${UNSEEN}]*.)`;
/** Those that show as a single quote by themselves. */
const ALONE = `${ON_A_SPACE}|${ON_NOTHING}|${ON_A_SIGN}|${BESIDE_A_LETTER}|${STRAY_LETTERS}|${TWO_YODS}|${OF_ANOTHER_SCRIPT}`;
/** The combining marks above a letter that are of no one script, India's and Cyrillic's shared ones among them: on a sign they stand as high as a quote does. Three blocks are whole, with the few marks under a letter that they have; the other marks under one, across it and round it are not here. */
const HIGH = "[\u0300-\u0314\u031A\u031B\u033D-\u0344\u0346\u034A-\u034C\u0350-\u0352\u0357\u0358\u035B\u035D\u035E\u0360\u0361\u0363-\u036F\u0483-\u0487\u0951\u0953\u0954\u1AB0-\u1ABD\u1AC1-\u1ACE\u1CD0-\u1CD2\u1CE0\u1CF4\u1DC0-\u1DFF\u20D0\u20D1\u20D4-\u20D7\u20DB\u20DC\u20E1\u20E7\u20E9\u20F0\u2DE0-\u2DFF\uA66F\uA674-\uA67D\uA69E\uA69F\uFE20-\uFE2F]";
/** A quote after it, or what shows as one, with only marks between them. */
const BEFORE_A_QUOTE = `(?=[${BETWEEN}\\p{M}]*(?:[${SINGLE}${DOUBLE}]|${ALONE}|${ONE_YOD}))`;
/** The first such mark on a sign, as on a full stop, before a quote: the two are as large as a double one. With nothing such after it, it is one mark, and stays. */
const HIGH_ON_A_SIGN = `${HIGH}(?<=[\\p{P}\\p{S}](?:(?!${HIGH})[\\p{M}${UNSEEN}])*.)${BEFORE_A_QUOTE}`;
/** The first yod after a Latin letter or a digit, before a quote or another yod. */
const YOD = `\u05D9(?<=${LATIN}.)${BEFORE_A_QUOTE}`;
/** A mark right after another, or with only what leaves two side by side between them: any that ALONE has too. */
const ONE_MORE = `(?:[${BETWEEN}]*(?:[${SINGLE}${DOUBLE}\\p{M}${VOICED}${SAID_TWICE}]|${STRAY_LETTERS}|${ONE_YOD}))`;
/**
 * What reads as a double quote: a double one, or marks side by side. Each
 * part takes its own character before it looks at what stands before that,
 * and the whole has less than 20,480 characters, over which Chromium runs a
 * pattern several times as slowly. So a long run of marks takes no long time.
 */
const DOUBLE_QUOTE = new RegExp(`(?:[${DOUBLE}]|${ALONE})${ONE_MORE}*|(?:[${SINGLE}]|${HIGH_ON_A_SIGN}|${YOD})${ONE_MORE}+`, "gu");
/** A single quote right after ď, ť, ľ or Ľ, whose caron is drawn as an apostrophe at the letter's upper right: the two would stand as a double quote does. The run before the caron ends at the first one, so a name of many carons takes no longer than another. */
const AFTER_A_CARON = new RegExp(`(?=[${SINGLE}${BETWEEN}])(?<=(?:[\u010F\u013D\u013E\u0165]|[dtlL](?:(?!\u030C)\\p{M})*\u030C)\\p{M}*)[${BETWEEN}]*[${SINGLE}]`, "gu");

/**
 * A client's name as it shows between the page's quotes, which are the
 * line's only double ones: one in the name shows as a single quote, as a
 * quote inside a quote is written. A letter that has such a stroke of its
 * own is kept apart from the quote after it by a space, and ŉ shows as the
 * apostrophe and the n that Unicode has for it, so the rule sees its stroke.
 */
export const asQuoted = (name: string): string =>
  name
    .replaceAll("ŉ", (letter) => letter.normalize("NFKD"))
    .replaceAll(DOUBLE_QUOTE, "’")
    .replaceAll(AFTER_A_CARON, "\u00A0’");

/** A client's name, in quotes. */
const client: ThingOf = ({ clientName }, { texts }) =>
  clientName === undefined ? undefined : (
    <Isolated text={texts.t("me.activity.client-name", { name: VALUE })} inBox>
      {asQuoted(clientName)}
    </Isolated>
  );

/** What a sign-in was for, when it was not for the web. The two codes of its device show nowhere: the web app has no name for them. */
const application: ThingOf = (details, context) => {
  if (details.application === undefined || details.application === "web") {
    return undefined;
  }
  const name = client(details, context);
  return (
    <>
      <OwnWords>{wordOf(context.texts, APPLICATION_WORDS, details.application)}</OwnWords>
      {name !== undefined && " "}
      {name}
    </>
  );
};

/** The name of a key or of a company, which the event holds itself. */
const ownName: ThingOf = ({ name }) => (name === undefined ? undefined : <Written>{name}</Written>);

/** The provider's name with the account's label, as "Google, elin@example.com". */
const account: ThingOf = ({ provider, accountLabel }, { texts, providerName }) => {
  if (provider === undefined) {
    return undefined;
  }
  const name = providerName(provider);
  return accountLabel === undefined ? name : <Isolated text={texts.t("me.activity.account", { provider: name, label: VALUE })}>{accountLabel}</Isolated>;
};

/** The two-step choice, in Säkerhet's words. */
const twoStepChoice: ThingOf = ({ twoStep }, { texts }) => (twoStep === undefined ? undefined : wordOf(texts, TWO_STEP_WORDS, twoStep));

/** What each kind is about, by the issue's table. */
const THINGS = {
  "sign-in": application,
  "sign-in-locked": nothing,
  "verification-locked": nothing,
  "recovery-locked": nothing,
  "password-changed": nothing,
  "password-reset": nothing,
  "email-changed": nothing,
  "mobile-changed": nothing,
  // Its words name the new language (event-words.ts), so its line has no end.
  "language-changed": nothing,
  "personal-identity-number-added": nothing,
  "totp-changed": nothing,
  "two-step-changed": twoStepChoice,
  "recovery-code-made": nothing,
  "recovery-code-used": nothing,
  "api-token-created": ownName,
  "api-token-revoked": ownName,
  "consent-given": client,
  "consent-revoked": client,
  "mcp-token-revoked": client,
  "refresh-token-reused": client,
  "company-created": ownName,
  "company-left": ownName,
  "oidc-linked": account,
  "oidc-unlinked": account,
} as const satisfies Record<ListedKind, ThingOf>;

/** What the event's kind is about; nothing for a kind that this page does not know or list. */
const thingOf = (kind: AccountEvent["kind"]): ThingOf => (Object.hasOwn(THINGS, kind) ? THINGS[kind as ListedKind] : nothing);

/** The id of the provider that the event's line names. */
export const providerOf = ({ kind, details }: AccountEvent): string | undefined => (thingOf(kind) === account ? details.provider : undefined);

export interface EventLineProps {
  readonly event: AccountEvent;
  /** The provider's name, or its id while no call has given its name. */
  readonly providerName: (id: string) => string;
}

export function EventLine({ event, providerName }: EventLineProps) {
  const texts = useMeTexts();
  const words = eventWords(texts, event);
  const thing = thingOf(event.kind)(event.details, { texts, providerName });
  return thing === undefined ? words : <Placed text={texts.t("me.activity.line", { event: words, thing: VALUE })}>{thing}</Placed>;
}
