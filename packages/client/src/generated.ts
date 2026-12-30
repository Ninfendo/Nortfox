// SPDX-License-Identifier: MIT

// Generated from openapi.json by scripts/generate.ts. Do not edit it by hand:
// change the API, then run `pnpm openapi`.

import type { CallOptions, Send, WriteOptions } from "./runtime.ts";

/**
 * Kontoaktivitet: the signed-in person's own events across companies, the 100 latest of the list that the call asks for.
 */
export interface AccountActivity {
  /**
   * The 100 latest events of the list, the newest first.
   */
  readonly events: readonly AccountEvent[];
}

/**
 * One event of the person's Kontoaktivitet.
 */
export interface AccountEvent {
  /**
   * What happened, as a stable code: docs/api.md, Kontoaktivitet, names each kind and its details.
   */
  readonly kind: "sign-in" | "sign-in-locked" | "verification-locked" | "recovery-locked" | "logout" | "password-changed" | "email-changed" | "mobile-changed" | "language-changed" | "personal-identity-number-added" | "totp-changed" | "two-step-changed" | "recovery-code-made" | "recovery-code-used" | "password-reset" | "oidc-linked" | "oidc-unlinked" | "api-token-created" | "api-token-revoked" | "consent-given" | "consent-revoked" | "mcp-token-revoked" | "refresh-token-reused" | "company-created" | "company-left";
  /**
   * When it happened, by the database's clock.
   */
  readonly at: string;
  readonly details: AccountEventDetails;
}

/**
 * The facts of an event of Kontoaktivitet: each kind has those that tell of it.
 */
export interface AccountEventDetails {
  /**
   * A sign-in's method: password-email, password-personnummer, bankid or oidc.
   */
  readonly method?: string;
  /**
   * A sign-in's second step, when it got that far: totp or known-device.
   */
  readonly secondStep?: string;
  /**
   * The application: web for the web app, mcp-client for an MCP client, or compatible-client for a client of the compatible API. A client's clientId and clientName stand beside it.
   */
  readonly application?: "web" | "mcp-client" | "compatible-client";
  /**
   * The client's public id, of an MCP client or of a compatible client.
   */
  readonly clientId?: string;
  /**
   * The client's name: an MCP client's as it registered itself, and a compatible client's as its company registered it.
   */
  readonly clientName?: string;
  /**
   * The address the request came from, when the server knows it.
   */
  readonly ipAddress?: string;
  /**
   * Whether a sign-in succeeded or failed.
   */
  readonly outcome?: "succeeded" | "failed";
  /**
   * new on a sign-in that was on a new device: a browser that NortFox did not know for the person. Left out on every other.
   */
  readonly device?: "new";
  /**
   * The new device's browser, as the browser told of itself. A browser can lie, so nothing is decided from it.
   */
  readonly browser?: "edge" | "opera" | "samsung" | "firefox" | "chrome" | "safari" | "unknown";
  /**
   * The new device's kind, as the browser told of itself. mac with the browser safari or unknown can also be an iPad.
   */
  readonly platform?: "iphone" | "ipad" | "android-phone" | "android-tablet" | "windows" | "chromeos" | "mac" | "linux" | "unknown";
  /**
   * The sign-in step that a lock stopped.
   */
  readonly step?: "password" | "totp";
  /**
   * When a lock ends.
   */
  readonly until?: string;
  /**
   * How often a password sign-in asks for a TOTP code: new_device_90_days on each new device and every 90 days on a known one, or every_login.
   */
  readonly twoStep?: "new_device_90_days" | "every_login";
  /**
   * The new value of Språk: sv (Svenska) or en (English).
   */
  readonly language?: "sv" | "en";
  /**
   * The company: one made or left, or the one a token or a consent works in.
   */
  readonly companyId?: string;
  /**
   * The name of the company made or left, or of the API token.
   */
  readonly name?: string;
  /**
   * The API token's id.
   */
  readonly tokenId?: string;
  /**
   * The consent's id.
   */
  readonly consentId?: string;
  /**
   * The scopes of the API token or the consent.
   */
  readonly scopes?: readonly string[];
  /**
   * The kind of MCP token that its client revoked.
   */
  readonly token?: "access" | "refresh";
  /**
   * The OIDC provider of an account linked or unlinked, or of a sign-in with it, by its id.
   */
  readonly provider?: string;
  /**
   * The label of the OIDC account linked or unlinked, or signed in with: its e-mail address or its username, as the link keeps it.
   */
  readonly accountLabel?: string;
}

/**
 * An API token of the company, without the token itself, which only the answer of createApiToken gives.
 */
export interface ApiToken {
  /**
   * The token's id, which revokeApiToken takes.
   */
  readonly id: string;
  /**
   * The token's name, which its maker gave it.
   */
  readonly name: string;
  /**
   * The token's scopes, each once, in the order of the list of scopes.
   */
  readonly scopes: readonly Scope[];
  /**
   * The person the token acts as: the one who made it.
   */
  readonly userId: string;
  /**
   * When the token was made.
   */
  readonly createdAt: string;
}

/**
 * Every setting's values in their order, each with its name in the person's language, and the locks, so every client offers the same options.
 */
export interface AppearanceCatalogue {
  readonly style: readonly ({
    /**
     * The value's id, which the values take.
     */
    readonly id: "vega" | "nova" | "maia" | "lyra" | "mira" | "luma" | "sera" | "rhea";
    /**
     * The value's name in the person's language.
     */
    readonly name: string;
  })[];
  readonly base: readonly ({
    /**
     * The value's id, which the values take.
     */
    readonly id: "neutral" | "stone" | "zinc" | "mauve" | "olive" | "mist" | "taupe";
    /**
     * The value's name in the person's language.
     */
    readonly name: string;
  })[];
  readonly accent: readonly ({
    /**
     * The value's id, which the values take.
     */
    readonly id: "neutral" | "stone" | "zinc" | "mauve" | "olive" | "mist" | "taupe" | "red" | "orange" | "amber" | "yellow" | "lime" | "green" | "emerald" | "teal" | "cyan" | "sky" | "blue" | "indigo" | "violet" | "purple" | "fuchsia" | "pink" | "rose";
    /**
     * The value's name in the person's language.
     */
    readonly name: string;
    /**
     * Whether it is a base colour's own grey: each base offers its own grey and the 17 hues.
     */
    readonly grey: boolean;
  })[];
  readonly chart: readonly ({
    /**
     * The value's id, which the values take.
     */
    readonly id: "neutral" | "stone" | "zinc" | "mauve" | "olive" | "mist" | "taupe" | "red" | "orange" | "amber" | "yellow" | "lime" | "green" | "emerald" | "teal" | "cyan" | "sky" | "blue" | "indigo" | "violet" | "purple" | "fuchsia" | "pink" | "rose";
    /**
     * The value's name in the person's language.
     */
    readonly name: string;
    /**
     * Whether it is a base colour's own grey: each base offers its own grey and the 17 hues.
     */
    readonly grey: boolean;
  })[];
  readonly mode: readonly ({
    /**
     * The value's id, which the values take.
     */
    readonly id: "light" | "dark" | "system";
    /**
     * The value's name in the person's language.
     */
    readonly name: string;
  })[];
  readonly radius: readonly ({
    /**
     * The value's id, which the values take.
     */
    readonly id: "default" | "none" | "small" | "medium" | "large";
    /**
     * The value's name in the person's language.
     */
    readonly name: string;
  })[];
  readonly menu: readonly ({
    /**
     * The value's id, which the values take.
     */
    readonly id: "default" | "inverted" | "default-translucent" | "inverted-translucent";
    /**
     * The value's name in the person's language.
     */
    readonly name: string;
  })[];
  readonly menuAccent: readonly ({
    /**
     * The value's id, which the values take.
     */
    readonly id: "subtle" | "bold";
    /**
     * The value's name in the person's language.
     */
    readonly name: string;
  })[];
  readonly body: readonly ({
    /**
     * The value's id, which the values take.
     */
    readonly id: "inter" | "noto-sans" | "nunito-sans" | "figtree" | "roboto" | "raleway" | "dm-sans" | "public-sans" | "outfit" | "jetbrains-mono" | "geist" | "geist-mono" | "lora" | "merriweather" | "playfair-display" | "noto-serif" | "roboto-slab" | "oxanium" | "manrope" | "space-grotesk" | "montserrat" | "ibm-plex-sans" | "source-sans-3" | "instrument-sans" | "eb-garamond" | "instrument-serif";
    /**
     * The value's name in the person's language.
     */
    readonly name: string;
    /**
     * Whether the font has tabular digits. Amounts in columns use Inter with a body font that has none.
     */
    readonly tabularDigits: boolean;
  })[];
  readonly heading: readonly ({
    /**
     * The value's id, which the values take.
     */
    readonly id: "inherit" | "inter" | "noto-sans" | "nunito-sans" | "figtree" | "roboto" | "raleway" | "dm-sans" | "public-sans" | "outfit" | "jetbrains-mono" | "geist" | "geist-mono" | "lora" | "merriweather" | "playfair-display" | "noto-serif" | "roboto-slab" | "oxanium" | "manrope" | "space-grotesk" | "montserrat" | "ibm-plex-sans" | "source-sans-3" | "instrument-sans" | "eb-garamond" | "instrument-serif";
    /**
     * The value's name in the person's language.
     */
    readonly name: string;
  })[];
  readonly density: readonly ({
    /**
     * The value's id, which the values take.
     */
    readonly id: "compact" | "standard";
    /**
     * The value's name in the person's language.
     */
    readonly name: string;
  })[];
  readonly rowTint: readonly ({
    /**
     * The value's id, which the values take.
     */
    readonly id: "off" | "action" | "all";
    /**
     * The value's name in the person's language.
     */
    readonly name: string;
  })[];
  readonly numberFormat: readonly ({
    /**
     * The value's id, which the values take.
     */
    readonly id: "browser" | "space-comma" | "comma-point";
    /**
     * The value's name in the person's language.
     */
    readonly name: string;
  })[];
  /**
   * The locks: a value that another one overrides when the values are used, never when they are saved, so a saved value comes back when its lock goes.
   */
  readonly locks: readonly ({
    /**
     * The lock's id.
     */
    readonly id: "lyra-square-corners" | "sera-square-corners" | "rhea-large-radius" | "dark-inverted-menu" | "translucent-menu-accent" | "numbers-in-inter";
    /**
     * The setting that the lock holds.
     */
    readonly setting: "style" | "base" | "accent" | "chart" | "mode" | "radius" | "menu" | "menuAccent" | "body" | "heading" | "density" | "rowTint" | "numberFormat";
    /**
     * Why, in the person's language, as the switcher shows it under the setting.
     */
    readonly reason: string;
  })[];
}

/**
 * A person's appearance: one id of the catalogue for each setting, and whether the one-key shortcuts work. Never CSS.
 */
export interface AppearanceValues {
  /**
   * The style: one of shadcn's styles, which shapes every component. Lyra and Sera have no radius, and Rhea no large one.
   */
  readonly style: "vega" | "nova" | "maia" | "lyra" | "mira" | "luma" | "sera" | "rhea";
  /**
   * The base colour, which tints the neutral scale.
   */
  readonly base: "neutral" | "stone" | "zinc" | "mauve" | "olive" | "mist" | "taupe";
  /**
   * The theme colour: the base colour's own grey or one of the 17 hues. A grey of another base gives the base's own grey.
   */
  readonly accent: "neutral" | "stone" | "zinc" | "mauve" | "olive" | "mist" | "taupe" | "red" | "orange" | "amber" | "yellow" | "lime" | "green" | "emerald" | "teal" | "cyan" | "sky" | "blue" | "indigo" | "violet" | "purple" | "fuchsia" | "pink" | "rose";
  /**
   * The chart colours: five shades of the base colour's grey or of one of the 17 hues. A grey of another base gives the base's own grey.
   */
  readonly chart: "neutral" | "stone" | "zinc" | "mauve" | "olive" | "mist" | "taupe" | "red" | "orange" | "amber" | "yellow" | "lime" | "green" | "emerald" | "teal" | "cyan" | "sky" | "blue" | "indigo" | "violet" | "purple" | "fuchsia" | "pink" | "rose";
  /**
   * Ljust, Mörkt, or System, which follows the device.
   */
  readonly mode: "light" | "dark" | "system";
  /**
   * The corners: the style's own (default), none, small, medium or large.
   */
  readonly radius: "default" | "none" | "small" | "medium" | "large";
  /**
   * The menu's colour: the default or the inverted menu, solid or of glass. In dark mode an inverted menu shows as the default one.
   */
  readonly menu: "default" | "inverted" | "default-translucent" | "inverted-translucent";
  /**
   * How the menu marks its current entry. A menu of glass always has the subtle accent.
   */
  readonly menuAccent: "subtle" | "bold";
  /**
   * The body font. With one that has no tabular digits, amounts in columns show in Inter.
   */
  readonly body: "inter" | "noto-sans" | "nunito-sans" | "figtree" | "roboto" | "raleway" | "dm-sans" | "public-sans" | "outfit" | "jetbrains-mono" | "geist" | "geist-mono" | "lora" | "merriweather" | "playfair-display" | "noto-serif" | "roboto-slab" | "oxanium" | "manrope" | "space-grotesk" | "montserrat" | "ibm-plex-sans" | "source-sans-3" | "instrument-sans" | "eb-garamond" | "instrument-serif";
  /**
   * The heading font, or inherit for the body font.
   */
  readonly heading: "inherit" | "inter" | "noto-sans" | "nunito-sans" | "figtree" | "roboto" | "raleway" | "dm-sans" | "public-sans" | "outfit" | "jetbrains-mono" | "geist" | "geist-mono" | "lora" | "merriweather" | "playfair-display" | "noto-serif" | "roboto-slab" | "oxanium" | "manrope" | "space-grotesk" | "montserrat" | "ibm-plex-sans" | "source-sans-3" | "instrument-sans" | "eb-garamond" | "instrument-serif";
  /**
   * The table rows' height: compact or standard.
   */
  readonly density: "compact" | "standard";
  /**
   * Which table rows show their status's tint: none, those with a warning or an error, or every row with a status.
   */
  readonly rowTint: "off" | "action" | "all";
  /**
   * Talformat: how amounts look on screen and how the amount input reads them. browser follows the browser's languages: the first that is Swedish or English decides, and the Swedish form holds with neither. space-comma is the Swedish form, -1 234,50, and comma-point the English, -1,234.50. Files and exports keep their fixed formats.
   */
  readonly numberFormat: "browser" | "space-comma" | "comma-point";
  /**
   * Kortkommandon med en tangent: whether a shortcut of one character with no modifier, such as ?, works. true by default. Esc and the keys with Ctrl work either way. The person's own: no lock, no company layer, and the contrast check ignores it.
   */
  readonly singleKeyShortcuts: boolean;
}

/**
 * Where the browser goes back to the client, with the answer to its authorization request.
 */
export interface AuthorizationRedirect {
  /**
   * The client's redirect URI with the answer's parameters after its own query: code, and state when the request gave one; or error=access_denied and state. An MCP client's names iss, the issuer, too, and a compatible client's gives error_description when NortFox refused what the person approved. Send the browser there. It is shown once: the code works once, for 10 minutes, and the state is the client's own value, which binds the answer to its request.
   */
  readonly redirectTo: string;
}

/**
 * A client's authorization request, as the person's step shows it: the client, where the browser goes back to, the scopes asked, and the companies to choose from.
 */
export interface AuthorizationRequest {
  /**
   * mcp for an MCP client's request, and compatible for one of a client of the compatible API.
   */
  readonly kind: "mcp" | "compatible";
  /**
   * The client's name: an MCP client's as it registered itself, and a compatible client's as its company registered it.
   */
  readonly clientName: string;
  /**
   * The host of the redirect URI that the browser goes back to, without its port: where the code goes.
   */
  readonly redirectHost: string;
  /**
   * The scopes the client asks for, each once: an MCP client's in the order of the list of scopes, every scope when it named none; a compatible client's in the order it asked for them.
   */
  readonly scopes: readonly ConsentScope[];
  /**
   * Whether a compatible client asks for its service account in the company, which acts as the client itself, and not for a consent that acts as the person. False for an MCP client.
   */
  readonly serviceAccount: boolean;
  /**
   * The companies where the person is an active member, by name: the approval takes one of them.
   */
  readonly companies: readonly CompanySummary[];
}

/**
 * Where a BankID sign-in stands.
 */
export interface BankIdLoginStatus {
  /**
   * pending: the BankID app has not signed yet; collect again. failed: the order works no more. password-step: the identity's first BankID login, which confirmBankIdLogin ends with the identity's password. complete: the session cookie is set.
   */
  readonly status: "pending" | "failed" | "password-step" | "complete";
  /**
   * BankID's hint code, which tells the screen what to show: such as outstandingTransaction or userSign while the order waits, or userCancel or expiredTransaction once BankID has failed the order. The order keeps BankID's last code: a collect that comes within two seconds of the last ask of BankID gives it, and every later collect of a failed order gives BankID's failed code. BankID's answer to the start has none, so the order keeps no code until a collect first asks BankID, two seconds after the start, and the collects before it give none. An order that NortFox failed, such as on a wrong nonce, gives none, and neither does an order for this device that BankID has completed while its nonce has not come. A code is letters, 1 to 64: one of another form that BankID sends is left out, and the server reports it.
   */
  readonly hintCode?: string;
  /**
   * While an order for another device is pending: the data of BankID's animated QR code now.
   */
  readonly qrData?: string;
}

/**
 * A BankID order that waits for the person's BankID app.
 */
export interface BankIdOrder {
  /**
   * NortFox's id of the BankID order, for its collect. It works for 10 minutes, and no answer gives it again.
   */
  readonly orderId: string;
  /**
   * How the person uses the BankID app. other-device: the app on another device scans the QR code, from qrData. this-device: the app on this device, which autoStartToken opens; when the person is done, the app opens the return URL, which carries the order's nonce.
   */
  readonly kind: "other-device" | "this-device";
  /**
   * Only for this-device: what starts the BankID app on this device, in the link https://app.bankid.com/?autostarttoken=<token> on a phone or a tablet, and bankid:///?autostarttoken=<token> on a computer, with no redirect parameter. No answer gives it again, and no answer of an order for another device gives it at all.
   */
  readonly autoStartToken?: string;
  /**
   * Only for other-device: the data of BankID's animated QR code now, for the BankID app on another device. Each collect gives fresh data.
   */
  readonly qrData?: string;
}

/**
 * Where a BankID verification stands.
 */
export interface BankIdVerificationStatus {
  /**
   * pending: the BankID app has not signed yet; collect again. failed: the order works no more. complete: the person signed, and the change may give the order as its verification.
   */
  readonly status: "pending" | "failed" | "complete";
  /**
   * BankID's hint code, which tells the screen what to show: such as outstandingTransaction or userSign while the order waits, or userCancel or expiredTransaction once BankID has failed the order. The order keeps BankID's last code: a collect that comes within two seconds of the last ask of BankID gives it, and every later collect of a failed order gives BankID's failed code. BankID's answer to the start has none, so the order keeps no code until a collect first asks BankID, two seconds after the start, and the collects before it give none. An order that NortFox failed, such as on a wrong nonce, gives none, and neither does an order for this device that BankID has completed while its nonce has not come. A code is letters, 1 to 64: one of another form that BankID sends is left out, and the server reports it.
   */
  readonly hintCode?: string;
  /**
   * While an order for another device is pending: the data of BankID's animated QR code now.
   */
  readonly qrData?: string;
}

/**
 * The verification of a change of login data that BankID may approve too: the person's current password, or, in a session from a BankID login, a BankID order started for exactly this change. It works for that change alone. A wrong one gets 422 verification-failed, and counts against the person: after 5 wrong ones in an hour each next one waits, and 100 stop them until the hour has passed. It counts in the identity's cap of 100 failed sign-ins in an hour too, and while that cap holds a verification gets 429. An order that is pending, failed, for another change, used, past its end or another person's gets 422 verification-failed, and counts as a wrong code does, never in the cap of the sign-in. In a session from another sign-in, an order gets 422 bankid-login-required.
 */
export type ChangeVerification = {
  /**
   * The person's current password.
   */
  readonly password: string;
} | {
  /**
   * The id of a BankID order of the person's that startBankIdVerification started for exactly this change, and collectBankIdVerification collected as complete, in a session from a BankID login. It works once, for 10 minutes.
   */
  readonly bankIdOrderId: string;
};

/**
 * A client of the compatible API, registered in the company: a program that logs in with its client id and its secret. No answer but two gives the secret.
 */
export interface Client {
  /**
   * The client's id, nfg_ and 8 letters and digits, which NortFox gave it. It is public, and never changes.
   */
  readonly clientId: string;
  /**
   * The client's name, on one line, which the people who activate it see.
   */
  readonly name: string;
  /**
   * The one redirect URI: https, or http to 127.0.0.1, [::1] or localhost, with no user, no fragment and nothing outside visible ASCII, of at most 2000 characters. The authorization step sends the browser only here.
   */
  readonly redirectUri: string;
  /**
   * The scopes the client may ask for, each once, in the order of the list of client scopes.
   */
  readonly scopes: readonly ClientScope[];
  /**
   * Whether the client must send a PKCE challenge at the authorization step.
   */
  readonly pkceRequired: boolean;
  /**
   * Whether a company may activate the client as a service account, which acts as the client itself and as no person.
   */
  readonly serviceAccountsAllowed: boolean;
  /**
   * When the client was registered.
   */
  readonly createdAt: string;
}

/**
 * A scope that a client of the compatible API may register and ask for: a scope name of the established API. A name for a module that NortFox does not have yet grants nothing. A name is case-sensitive.
 */
export type ClientScope = "archive" | "article" | "assets" | "bookkeeping" | "companyinformation" | "connectfile" | "costcenter" | "currency" | "customer" | "deletevoucher" | "developerapi" | "inbox" | "invoice" | "offer" | "order" | "payment" | "price" | "print" | "profile" | "project" | "salary" | "settings" | "supplier" | "supplierinvoice" | "timereporting" | "warehouse" | "warehousecustomdocument";

/**
 * A company: its id, name, organisation number and tenant id, and its postal and visiting addresses and contact details when they are set.
 */
export interface Company {
  /**
   * The company's id.
   */
  readonly id: string;
  /**
   * The company's name.
   */
  readonly name: string;
  /**
   * The organisation number: ten digits with a hyphen after the sixth. For a sole trader it is the owner's personal identity number.
   */
  readonly organizationNumber: string;
  /**
   * The company's number for programs, its tenant id. It never changes.
   */
  readonly databaseNumber: number;
  /**
   * Adress: the postal address's street or box line. Absent when it is not set.
   */
  readonly address?: string;
  /**
   * Postnummer: the postal address's postal code. Absent when it is not set.
   */
  readonly zipCode?: string;
  /**
   * Ort: the postal address's town. Absent when it is not set.
   */
  readonly city?: string;
  /**
   * Land: the postal address's country, as its code in ISO 3166-1 alpha-2, two capital letters such as SE. Absent when it is not set.
   */
  readonly countryCode?: string;
  /**
   * Besöksadress: the visiting address's street. Absent when it is not set.
   */
  readonly visitAddress?: string;
  /**
   * The visiting address's postal code. Absent when it is not set.
   */
  readonly visitZipCode?: string;
  /**
   * The visiting address's town. Absent when it is not set.
   */
  readonly visitCity?: string;
  /**
   * The visiting address's country, as its code in ISO 3166-1 alpha-2, two capital letters such as SE. Absent when it is not set.
   */
  readonly visitCountryCode?: string;
  /**
   * Telefon: the company's phone number. Absent when it is not set.
   */
  readonly phone?: string;
  /**
   * E-post: the company's e-mail address. Absent when it is not set.
   */
  readonly email?: string;
}

/**
 * A company where the person is an active member, with the person's system administrator's level there when they have one.
 */
export interface CompanyChoice {
  readonly company: CompanySummary;
  readonly adminLevel?: SysAdmin;
}

/**
 * A company as the company lists give it: its id, name, organisation number and tenant id. getCompany gives its addresses and contact details.
 */
export interface CompanySummary {
  /**
   * The company's id.
   */
  readonly id: string;
  /**
   * The company's name.
   */
  readonly name: string;
  /**
   * The organisation number: ten digits with a hyphen after the sixth. For a sole trader it is the owner's personal identity number.
   */
  readonly organizationNumber: string;
  /**
   * The company's number for programs, its tenant id. It never changes.
   */
  readonly databaseNumber: number;
}

/**
 * A consent: the scopes a person approved for one client in one company, who approved them and when, and its kind.
 */
export interface Consent {
  /**
   * The consent's id, which revokeConsent takes.
   */
  readonly id: string;
  /**
   * mcp for an MCP client's consent; user for a compatible client's that acts as the person who gave it; serviceAccount for a compatible client's service account in the company, which acts as the client itself.
   */
  readonly kind: "mcp" | "user" | "serviceAccount";
  readonly client: ConsentClient;
  /**
   * The scopes approved, each once: an MCP client's in the order of the list of scopes, a compatible client's in the order the client asked for them.
   */
  readonly scopes: readonly ConsentScope[];
  /**
   * The person who approved them: the one the client's tokens act as, for the kinds mcp and user, or the one who activated the service account.
   */
  readonly userId: string;
  /**
   * When the person approved them.
   */
  readonly approvedAt: string;
}

/**
 * The client of a consent: an MCP client, a program that logs in to /mcp through NortFox's OAuth 2.1 server, or a client of the compatible API, which any company may have registered.
 */
export interface ConsentClient {
  /**
   * The client's id. It is public: an MCP client's, nfk_ and 22 characters, which it registered itself with, or a compatible client's, nfg_ and 8 letters and digits.
   */
  readonly clientId: string;
  /**
   * The client's name: an MCP client's as it registered itself, a compatible client's as its system administrator gave it.
   */
  readonly clientName: string;
}

/**
 * A scope that a consent holds: one of an MCP client's scopes, or of a compatible client's. A name is case-sensitive.
 */
export type ConsentScope = "companyinformation" | "profile" | "companies" | "users" | "tokens" | "bookkeeping" | "settings" | "costcenter" | "project" | "currency" | "supplier" | "supplierinvoice" | "payment" | "connectfile" | "inbox" | "archive" | "deletevoucher" | "integrations" | "article" | "assets" | "customer" | "developerapi" | "invoice" | "offer" | "order" | "price" | "print" | "salary" | "timereporting" | "warehouse" | "warehousecustomdocument";

/**
 * A new personal e-mail address that waits for its code: it takes the place of the person's address only once confirmPersonalEmail takes the code.
 */
export interface EmailChange {
  /**
   * The new personal e-mail address, which the code was sent to.
   */
  readonly email: string;
  /**
   * When the code stops working: 20 minutes after it was sent.
   */
  readonly expiresAt: string;
}

/**
 * What is wrong with one field of a request.
 */
export interface FieldProblem {
  /**
   * What is wrong with the field, as a stable kebab-case code.
   */
  readonly code: string;
  /**
   * The same in a sentence, in the language of the request's person, or in Swedish when the request names none.
   */
  readonly detail: string;
  /**
   * A JSON Pointer to the field in the operation's input: the path parameters, the query parameters, the body's fields and, for a write, idempotencyKey. An empty pointer is the whole input.
   */
  readonly pointer: string;
  /**
   * The facts behind the code, such as expected, minimum, maximum or allowed. Absent when there are none.
   */
  readonly data?: Readonly<Record<string, unknown>>;
}

/**
 * Whether the server is up.
 */
export interface Health {
  /**
   * Always "ok" when the server answers.
   */
  readonly status: "ok";
  /**
   * The version of the server that answered.
   */
  readonly version: string;
}

/**
 * Inbjudan: an invitation to a company, as its link shows it. The link works once, for 14 days, and a newer invitation of the same member stops it.
 */
export interface Invitation {
  /**
   * The whole name the invitation was sent to: the first name, a space and the last name, when the two are known.
   */
  readonly name: string;
  /**
   * The first name the invitation was sent to. Absent, with lastName, when NortFox knows only the whole name.
   */
  readonly firstName?: string;
  /**
   * The last name the invitation was sent to. Absent, with firstName, when NortFox knows only the whole name.
   */
  readonly lastName?: string;
  /**
   * The e-mail address the invitation was sent to. A new identity takes it as its e-mail address.
   */
  readonly email: string;
  /**
   * When the link stops working: 14 days after the invitation was sent.
   */
  readonly expiresAt: string;
  /**
   * The name of the company the invitation is to, as it was when the invitation was sent.
   */
  readonly companyName: string;
  /**
   * The name of the system administrator who sent the invitation, as it was then.
   */
  readonly inviterName: string;
}

/**
 * An accepted invitation: the person who now holds the membership, and the membership. For a new identity, also its TOTP secret, which no answer gives again: the person signs in next, with the password and a code. The TOTP enrolment is absent when the signed-in identity accepted.
 */
export interface InvitationAcceptance {
  readonly user: User;
  readonly membership: Membership;
  readonly totpEnrolment?: TotpEnrolment;
}

/**
 * The sign-in methods the install has beside the password, which every install has.
 */
export interface LoginMethods {
  /**
   * Whether the install has a BankID provider, so the login page offers BankID.
   */
  readonly bankId: boolean;
  /**
   * The install's OIDC providers, in the order of its providers file.
   */
  readonly oidcProviders: readonly ({
    /**
     * The provider's id, which startOidcLogin takes in its path.
     */
    readonly id: string;
    /**
     * The provider's name: a preset's own, such as Google, or the name the providers file gives one of the install's own.
     */
    readonly name: string;
    /**
     * google, microsoft or apple for a provider set up from NortFox's preset for it, so the login page shows that brand's button; oidc for one of the install's own.
     */
    readonly kind: "google" | "microsoft" | "apple" | "oidc";
  })[];
  /**
   * The brands whose logo file the install serves at /brand-logos/<brand>.svg, each checked by the server at start, in the order bankid, google, microsoft, apple. The login page shows a brand's logo only when its brand is here; without it the brand's button is NortFox's own, with the brand's title.
   */
  readonly logos: readonly ("bankid" | "google" | "microsoft" | "apple")[];
}

/**
 * The signed-in person, with their own login data, and the company the request works in with the person's membership and permissions there. For a service account of a compatible client, which only the compatible API lets in, it gives the account: as the user, its id, its own number, its client's name, an empty e-mail address and the language sv; its company and its permissions; and no twoStep and no membership.
 */
export interface Me {
  readonly user: User;
  /**
   * The person's personnummer, in twelve digits with a hyphen. Absent until one is added, and always through a token.
   */
  readonly personalIdentityNumber?: string;
  /**
   * The person's mobile number. Absent when none is set, and always through a token.
   */
  readonly mobile?: string;
  /**
   * How often a password sign-in asks for a TOTP code: new_device_90_days on each new device and every 90 days on a known one, or every_login.
   */
  readonly twoStep?: "new_device_90_days" | "every_login";
  readonly emailChange?: EmailChange;
  /**
   * The accounts of OIDC providers linked to the person's NortFox ID, by provider: an empty list when none is. Absent through a token.
   */
  readonly oidcLinks?: readonly OidcLink[];
  readonly company?: Company;
  readonly membership?: Membership;
  /**
   * The permissions the request holds in that company, in alphabetical order: a member's own, the admin level's, a program administrator's while the member administers a program, and the rights of the member's program grants. A session holds those it took when it chose the company, less a right whose grant has ended since. A token holds its person's there now, on every request. A service account's token holds those that the operations under its scopes need. Empty when the request works in no company.
   */
  readonly permissions: readonly string[];
}

/**
 * Användare: a member of the company, by the membership's id, with the person's name, the status, the system administrator's level, the idle logout, the work contacts, the roles, the program grants and the programs administered. A program administrator sees only the grants and the administration of the programs they administer, and the roles those give.
 */
export interface Member {
  /**
   * The membership's id: the member's id in the company, which the paths of /v1/users take as memberId.
   */
  readonly id: string;
  /**
   * The company's id.
   */
  readonly companyId: string;
  /**
   * The person's id. Absent while the membership is invited.
   */
  readonly userId?: string;
  /**
   * The person's name; for an invited member, the name the latest invitation was sent to. Absent for an invited member with no invitation.
   */
  readonly name?: string;
  /**
   * invited, active, inactive, removed or left.
   */
  readonly status: "invited" | "active" | "inactive" | "removed" | "left";
  readonly adminLevel?: SysAdmin;
  /**
   * Utloggning efter inaktivitet, in whole minutes: 15, 30, 60, 120 (2 hours, the default) or 480 (8 hours).
   */
  readonly idleTimeout: 15 | 30 | 60 | 120 | 480;
  /**
   * The person's work e-mail address in this company, where its notices go. Every active and inactive member has one. An invited member has one only when updateUser gave it, and accepting the invitation sets it to the invitation's address. A removed, a left or a disconnected member has none.
   */
  readonly workEmail?: string;
  /**
   * The person's work phone number in this company. Absent when none is set.
   */
  readonly workPhone?: string;
  /**
   * The roles the member holds now, in the roles' order: owner or admin by the admin level, bookkeeper by a Bokföring grant with Full behörighet, and approver, viewer and auditor by a grant of their program that has not ended.
   */
  readonly roles: readonly Role[];
  /**
   * The member's program grants as they are now, in the catalogue's order, also one that has ended.
   */
  readonly programs: readonly ProgramGrant[];
  /**
   * The programs the member administers, in the catalogue's order.
   */
  readonly programsAdministered: readonly ProgramAdmin[];
}

/**
 * Användare in one company: a person's membership there, with its status, the system administrator's level, the idle logout, the work contacts, the roles, the program grants and the programs administered.
 */
export interface Membership {
  /**
   * The membership's id: the member's id in the company, which the paths of /v1/users take as memberId.
   */
  readonly id: string;
  /**
   * The company's id.
   */
  readonly companyId: string;
  /**
   * The person's id. Absent while the membership is invited.
   */
  readonly userId?: string;
  /**
   * invited, active, inactive, removed or left.
   */
  readonly status: "invited" | "active" | "inactive" | "removed" | "left";
  readonly adminLevel?: SysAdmin;
  /**
   * Utloggning efter inaktivitet, in whole minutes: 15, 30, 60, 120 (2 hours, the default) or 480 (8 hours).
   */
  readonly idleTimeout: 15 | 30 | 60 | 120 | 480;
  /**
   * The person's work e-mail address in this company, where its notices go. Every active and inactive member has one. An invited member has one only when updateUser gave it, and accepting the invitation sets it to the invitation's address. A removed, a left or a disconnected member has none.
   */
  readonly workEmail?: string;
  /**
   * The person's work phone number in this company. Absent when none is set.
   */
  readonly workPhone?: string;
  /**
   * The roles the member holds now, in the roles' order: owner or admin by the admin level, bookkeeper by a Bokföring grant with Full behörighet, and approver, viewer and auditor by a grant of their program that has not ended.
   */
  readonly roles: readonly Role[];
  /**
   * The member's program grants as they are now, in the catalogue's order, also one that has ended.
   */
  readonly programs: readonly ProgramGrant[];
  /**
   * The programs the member administers, in the catalogue's order.
   */
  readonly programsAdministered: readonly ProgramAdmin[];
}

/**
 * The values a person's screens use, and whether they are the person's own.
 */
export interface MyAppearance {
  /**
   * own when the person has saved values; company when they have none, and the values are the company style's, which is NortFox's default until a company can set a style.
   */
  readonly source: "company" | "own";
  readonly values: AppearanceValues;
}

/**
 * A new API token: its facts, and the token itself, which no other answer gives.
 */
export interface NewApiToken {
  /**
   * The token's id, which revokeApiToken takes.
   */
  readonly id: string;
  /**
   * The token's name, which its maker gave it.
   */
  readonly name: string;
  /**
   * The token's scopes, each once, in the order of the list of scopes.
   */
  readonly scopes: readonly Scope[];
  /**
   * The person the token acts as: the one who made it.
   */
  readonly userId: string;
  /**
   * When the token was made.
   */
  readonly createdAt: string;
  /**
   * The token, nft_ and 43 characters: send it as Authorization: Bearer <token>. It is shown once, in this answer, and the server keeps only its hash.
   */
  readonly token: string;
}

/**
 * A client with its secret, which only the answers of createClient and rotateClientSecret give.
 */
export interface NewClient {
  /**
   * The client's id, nfg_ and 8 letters and digits, which NortFox gave it. It is public, and never changes.
   */
  readonly clientId: string;
  /**
   * The client's name, on one line, which the people who activate it see.
   */
  readonly name: string;
  /**
   * The one redirect URI: https, or http to 127.0.0.1, [::1] or localhost, with no user, no fragment and nothing outside visible ASCII, of at most 2000 characters. The authorization step sends the browser only here.
   */
  readonly redirectUri: string;
  /**
   * The scopes the client may ask for, each once, in the order of the list of client scopes.
   */
  readonly scopes: readonly ClientScope[];
  /**
   * Whether the client must send a PKCE challenge at the authorization step.
   */
  readonly pkceRequired: boolean;
  /**
   * Whether a company may activate the client as a service account, which acts as the client itself and as no person.
   */
  readonly serviceAccountsAllowed: boolean;
  /**
   * When the client was registered.
   */
  readonly createdAt: string;
  /**
   * The client's secret, nfx_ and 28 letters and digits: the program sends it with its client id in HTTP Basic. It is shown once, in this answer, and the server keeps only its hash.
   */
  readonly clientSecret: string;
}

/**
 * An account of an OIDC provider that is linked to the person's NortFox ID: the person signs in with it.
 */
export interface OidcLink {
  /**
   * The provider's id, as the install's providers file names it.
   */
  readonly provider: string;
  /**
   * The provider's name, such as Google. A provider that the install's providers file no longer names has its id as its name.
   */
  readonly name: string;
  /**
   * The kind of provider: google, microsoft or apple for a preset, and oidc for a provider of the install's own, or one that the providers file no longer names.
   */
  readonly kind: "google" | "microsoft" | "apple" | "oidc";
  /**
   * The linked account as the person knows it, when the link was made: the e-mail address, or else the preferred_username, of the ID token, or else of the provider's UserInfo; or else the subject. It never finds an account.
   */
  readonly accountLabel: string;
  /**
   * When the account was linked.
   */
  readonly linkedAt: string;
}

/**
 * Where the browser goes to link an account of an OIDC provider.
 */
export interface OidcLinkStart {
  /**
   * The provider's address, which the browser goes to: it holds the request's state, and asks the person to pick the account where the provider offers that. It works for 10 minutes, and no answer gives it again.
   */
  readonly location: string;
}

/**
 * The addresses of the texts that the operator, whoever runs the install, has written for its people.
 */
export interface OperatorLinks {
  /**
   * Integritetsmeddelande: the address of the operator's privacy notice, which tells people how their personal data is handled. Absent when the install has not set it.
   */
  readonly privacyNotice?: string;
  /**
   * Avtal och villkor: the address of the operator's terms for using NortFox. Absent when the install has not set it.
   */
  readonly terms?: string;
}

/**
 * What a right password gives: a session, or the TOTP step.
 */
export interface PasswordSignIn {
  /**
   * signed-in: the session cookie is set, on a known device inside its 90 days. totp-required: verifyTotp comes next, with the challenge.
   */
  readonly outcome: "signed-in" | "totp-required";
  /**
   * The login challenge, for verifyTotp, when the outcome is totp-required. It works for 20 minutes and for five codes.
   */
  readonly challenge?: string;
}

/**
 * Behörighet: a permission of the catalogue, with its group, its screen words and its marks.
 */
export interface Permission {
  readonly key: PermissionKey;
  readonly group: PermissionGroupKey;
  /**
   * The permission's words on the screen, such as Bokför.
   */
  readonly label: string;
  /**
   * Whether it is its group's view right, which every other permission of the group needs.
   */
  readonly view: boolean;
  /**
   * Whether it is only switched on by hand: Full behörighet never holds it.
   */
  readonly manualOnly: boolean;
}

/**
 * The permission catalogue: the roles, the programs with their sets, the groups and the permissions, in order.
 */
export interface PermissionCatalogue {
  /**
   * The plan's six roles, in their order.
   */
  readonly roles: readonly RoleDefinition[];
  /**
   * The programs, in the catalogue's order.
   */
  readonly programs: readonly ProgramDefinition[];
  /**
   * The groups, in the catalogue's order.
   */
  readonly groups: readonly PermissionGroup[];
  /**
   * Every permission, in the catalogue's order.
   */
  readonly permissions: readonly Permission[];
}

/**
 * A group of permissions, with its kind and its screen words.
 */
export interface PermissionGroup {
  readonly key: PermissionGroupKey;
  /**
   * program, for a Bokföring group of a program's own rights; reports, for Rapporter; or register, for Register/Övrigt.
   */
  readonly kind: "program" | "reports" | "register";
  /**
   * The group's words on the screen, such as Verifikationer.
   */
  readonly label: string;
}

/**
 * A group of the catalogue, by its key: vouchers (Verifikationer), supplier-invoices (Leverantörsfakturor), reports (Rapporter) or register (Register/Övrigt).
 */
export type PermissionGroupKey = "vouchers" | "supplier-invoices" | "reports" | "register";

/**
 * A permission of the catalogue, by its key, such as vouchers.view (Verifikationer) or vouchers.book (Bokför).
 */
export type PermissionKey = "vouchers.view" | "vouchers.book" | "vouchers.delete" | "vouchers.alter" | "vouchers.accrue" | "vouchers.created-by" | "vouchers.cash-register" | "vouchers.receipts" | "vouchers.accruals" | "vouchers.run-accruals-vouchers" | "vouchers.run-accruals-supplier-invoices" | "vouchers.run-accruals-customer-invoices" | "vouchers.reconcile" | "vouchers.delete-bank-transactions" | "vouchers.search-amount" | "vouchers.settings" | "vouchers.lock-period" | "vouchers.approve-own-series" | "vouchers.see-all-series" | "supplier-invoices.view" | "supplier-invoices.save" | "supplier-invoices.book" | "supplier-invoices.void" | "supplier-invoices.payment-file" | "supplier-invoices.undo-payment-file" | "supplier-invoices.accrue" | "supplier-invoices.delete-attachments" | "supplier-invoices.created-by" | "supplier-invoices.inbox" | "supplier-invoices.send-for-interpretation" | "supplier-invoices.disbursements" | "supplier-invoices.settings" | "reports.balance-sheet" | "reports.deleted-vouchers" | "reports.general-ledger" | "reports.opening-balance" | "reports.account-analysis" | "reports.liquidity" | "reports.vat" | "reports.accruals" | "reports.periodic-summary" | "reports.project-accounting" | "reports.budget" | "reports.income-statement" | "reports.income-statement-12-months" | "reports.income-statement-advanced" | "reports.system-documentation" | "reports.voucher-list" | "reports.show-struck-rows" | "reports.processing-history" | "reports.supplier-invoices" | "reports.supplier-statistics" | "reports.supplier-ledger" | "reports.supplier-due-list" | "register.suppliers" | "register.chart-of-accounts" | "register.cost-centres" | "register.projects" | "register.sie-export" | "register.sie-import" | "register.export-files" | "register.anonymise-fiscal-year" | "register.removed-users" | "register.delete-processing-history";

/**
 * Problem details (RFC 9457) with a stable code.
 */
export interface Problem {
  /**
   * A URI for the kind of problem. NortFox sends about:blank, and the code says what went wrong.
   */
  readonly type: string;
  /**
   * The status in words, such as Bad Request.
   */
  readonly title: string;
  /**
   * The HTTP status.
   */
  readonly status: number;
  /**
   * What went wrong, in a sentence in the language of the request's person: sv or en, and Swedish when the request names no person.
   */
  readonly detail: string;
  /**
   * What went wrong, as a stable kebab-case code. Clients rely on this.
   */
  readonly code: string;
  /**
   * For invalid-request: what is wrong with each field, the first 100 when there are more.
   */
  readonly errors?: readonly FieldProblem[];
  /**
   * For permission-missing: the permission the operation needs.
   */
  readonly permission?: string;
  /**
   * For scope-missing: the scope the operation needs, which the token lacks.
   */
  readonly scope?: string;
  /**
   * For answer-shown-once: the first answer to the idempotency key without the secret it held, such as the id of what it made.
   */
  readonly answer?: Readonly<Record<string, unknown>>;
  /**
   * For a rule's refusal that concerns one field: that field's JSON Pointer.
   */
  readonly pointer?: string;
  /**
   * For a rule's refusal: the facts behind it.
   */
  readonly data?: Readonly<Record<string, unknown>>;
  /**
   * For internal-error: the error's id, which the server's log of the error holds too, so the install's operator can find it.
   */
  readonly errorId?: string;
}

/**
 * The signed-in person's NortFox ID: their own login data, and a new personal e-mail address that waits for its code, while one does.
 */
export interface Profile {
  readonly user: User;
  /**
   * The person's personnummer, in twelve digits with a hyphen. Absent until one is added.
   */
  readonly personalIdentityNumber?: string;
  /**
   * The person's mobile number. Absent when none is set.
   */
  readonly mobile?: string;
  /**
   * How often a password sign-in asks for a TOTP code: new_device_90_days on each new device and every 90 days on a known one, or every_login.
   */
  readonly twoStep: "new_device_90_days" | "every_login";
  readonly emailChange?: EmailChange;
}

/**
 * A program: bookkeeping (Bokföring), approval-read (Bokföring - Attest & Läs), read (Läs) or auditor (Revisor).
 */
export type Program = "bookkeeping" | "approval-read" | "read" | "auditor";

/**
 * Programadministratör: the member grants, narrows and removes this program, and its Rapporter and Register/Övrigt rights.
 */
export interface ProgramAdmin {
  readonly program: Program;
}

/**
 * Program: a program of the catalogue, with its screen words, its end, and its set.
 */
export interface ProgramDefinition {
  readonly key: Program;
  /**
   * The program's words on the screen, such as Bokföring.
   */
  readonly label: string;
  /**
   * The days after which a grant of the program ends by itself: 30 for Revisor. Absent for a program whose grant has no end.
   */
  readonly lifetimeDays?: number;
  /**
   * The program's set: every permission a grant of it may hold, in the catalogue's order.
   */
  readonly permissions: readonly ({
    readonly key: PermissionKey;
    /**
     * Whether Full behörighet holds it. A permission that it does not hold is only switched on by hand.
     */
    readonly full: boolean;
  })[];
}

/**
 * Program: a program granted to a member, with the rights the grant holds.
 */
export interface ProgramGrant {
  readonly program: Program;
  /**
   * The rights the grant holds, as the catalogue's permission keys, in the catalogue's order.
   */
  readonly permissions: readonly string[];
  /**
   * Full behörighet: whether the grant holds every right of its program's Full behörighet, which a grant gets by default.
   */
  readonly full: boolean;
  /**
   * When the program was granted.
   */
  readonly grantedAt: string;
  /**
   * When the grant ends by itself, with no action by anyone: a Revisor grant 30 days after it was granted. From then on it gives nothing. Absent for a grant with no end.
   */
  readonly expiresAt?: string;
}

/**
 * The three companies the person chose last, where the person is still an active member.
 */
export interface RecentCompanies {
  /**
   * The companies, the latest chosen first.
   */
  readonly companies: readonly CompanyChoice[];
}

/**
 * A new recovery code, Återställning: with it the person changes the e-mail address or the mobile number while signed out.
 */
export interface RecoveryCode {
  /**
   * The recovery code: 128 random bits, as 26 characters of base32 in groups of four. No answer gives it again, so keep it where you can find it.
   */
  readonly code: string;
}

/**
 * Where the browser goes next.
 */
export interface Redirect {
  /**
   * The URL the browser goes to next. REST sends it in the Location header too.
   */
  readonly location: string;
}

/**
 * A Rapporter or Register/Övrigt right of the catalogue, by its key, such as reports.vat (Momsrapport) or register.sie-export (Sie-export). A right of a program's own group, such as vouchers.view, is not one.
 */
export type RightKey = "reports.balance-sheet" | "reports.deleted-vouchers" | "reports.general-ledger" | "reports.opening-balance" | "reports.account-analysis" | "reports.liquidity" | "reports.vat" | "reports.accruals" | "reports.periodic-summary" | "reports.project-accounting" | "reports.budget" | "reports.income-statement" | "reports.income-statement-12-months" | "reports.income-statement-advanced" | "reports.system-documentation" | "reports.voucher-list" | "reports.show-struck-rows" | "reports.processing-history" | "reports.supplier-invoices" | "reports.supplier-statistics" | "reports.supplier-ledger" | "reports.supplier-due-list" | "register.suppliers" | "register.chart-of-accounts" | "register.cost-centres" | "register.projects" | "register.sie-export" | "register.sie-import" | "register.export-files" | "register.anonymise-fiscal-year" | "register.removed-users" | "register.delete-processing-history";

/**
 * One of the plan's six roles: owner or admin, a system administrator's level; bookkeeper, Bokföring with Full behörighet; approver, Bokföring - Attest & Läs; viewer, Läs; auditor, Revisor.
 */
export type Role = "owner" | "admin" | "bookkeeper" | "approver" | "viewer" | "auditor";

/**
 * One of the plan's six roles, as a set in this model: owner and admin by the admin level that adminLevel names; the other four by a grant of the program that program names, with Full behörighet when full is true.
 */
export interface RoleDefinition {
  readonly key: Role;
  readonly adminLevel?: SysAdmin;
  readonly program?: Program;
  /**
   * For a program's role: whether only a grant with Full behörighet makes it, as for bookkeeper.
   */
  readonly full?: boolean;
}

/**
 * A scope: what a token may be used for. Each operation that a token may call names one. companyinformation and profile are the established API's, as are the scopes that no operation names yet; companies, users, tokens and integrations are NortFox's own. A name is case-sensitive.
 */
export type Scope = "companyinformation" | "profile" | "companies" | "users" | "tokens" | "bookkeeping" | "settings" | "costcenter" | "project" | "currency" | "supplier" | "supplierinvoice" | "payment" | "connectfile" | "inbox" | "archive" | "deletevoucher" | "integrations";

/**
 * The browser's session: the person it signed in, how, the company it works in once one is chosen, and its idle time.
 */
export interface Session {
  readonly user: User;
  readonly company?: Company;
  /**
   * How the session signed in: password-email or password-personnummer, with the password and its second step; bankid, with BankID; or oidc, with an OIDC provider's account. Only a session whose method is bankid may give a BankID verification.
   */
  readonly method: "password-email" | "password-personnummer" | "bankid" | "oidc";
  /**
   * The idle time in force for the session, in whole minutes: the session ends after so long without a request. It is the membership's Utloggning efter inaktivitet while the session works in a company, and 120 while it works in none; a session from a BankID login has at most 120.
   */
  readonly idleTimeout: 15 | 30 | 60 | 120 | 480;
}

/**
 * The first identity of the install, with its TOTP enrolment. The person signs in next, with the password and a code.
 */
export interface SetupResult {
  readonly user: User;
  readonly totpEnrolment: TotpEnrolment;
}

/**
 * Systemadministratör: owner, the person who made the company, or admin, a member made system administrator later. Both hold the same rights, and neither gives work rights by itself.
 */
export type SysAdmin = "owner" | "admin";

/**
 * A new TOTP secret, which the person adds to an authenticator app.
 */
export interface TotpEnrolment {
  /**
   * The TOTP secret as an otpauth URI, for an authenticator app: show it as a QR code. The first right code of it confirms it.
   */
  readonly otpauthUri: string;
}

/**
 * A person: their NortFox ID, the one login identity they use for every company. Me says what it holds for a service account.
 */
export interface User {
  /**
   * The person's id. The person stays the actor of every entry they made.
   */
  readonly id: string;
  /**
   * The person's whole name: the first name, a space and the last name, when the two are known.
   */
  readonly name: string;
  /**
   * The person's first name. Absent, with lastName, when NortFox knows only the whole name.
   */
  readonly firstName?: string;
  /**
   * The person's last name. Absent, with firstName, when NortFox knows only the whole name.
   */
  readonly lastName?: string;
  /**
   * The person's personal e-mail address. A password sign-in takes it as the identifier, in any letter case.
   */
  readonly email: string;
  /**
   * The person's user number: an integer of the install, unique among people and service accounts and never given out again. The compatible API gives it as the user's Id.
   */
  readonly number: number;
  /**
   * Språk: sv (Svenska) or en (English). It applies in every company.
   */
  readonly language: "sv" | "en";
}

/**
 * A member's Rapporter and Register/Övrigt rights, and the program grants that hold them.
 */
export interface UserRights {
  /**
   * The member's Rapporter and Register/Övrigt rights, as the grants hold them now, in the catalogue's order.
   */
  readonly permissions: readonly string[];
  /**
   * The member's grants as they are now, in the catalogue's order.
   */
  readonly programs: readonly ProgramGrant[];
}

/**
 * The verification of a change of login data that only the password approves: the person's current password, sent with the change, which it works for alone. A wrong one gets 422 verification-failed, and counts against the person: after 5 wrong ones in an hour each next one waits, and 100 stop them until the hour has passed. It counts in the identity's cap of 100 failed sign-ins in an hour too, and while that cap holds a verification gets 429.
 */
export interface Verification {
  /**
   * The person's current password.
   */
  readonly password: string;
}

/**
 * The change that a BankID order is started for: the body that the change will send, without its verification, and for linkOidc and unlinkOidc the provider of the path. The order works only for exactly this change.
 */
export interface VerifiedChangeBody {
  /**
   * The person's first name, on one line, with no space first or last. It comes with lastName, or not at all.
   */
  readonly firstName?: string;
  /**
   * The person's last name, on one line, with no space first or last. It comes with firstName, or not at all.
   */
  readonly lastName?: string;
  /**
   * A new personal e-mail address, which waits for the code that is sent to it. NortFox sends mail to it, so its local part, before the @, is in ASCII, and no character of it has a case fold other than its lower case, such as ß, ς or ſ.
   */
  readonly email?: string;
  /**
   * The person's mobile number, or null for none.
   */
  readonly mobile?: string | null;
  /**
   * Språk: sv (Svenska) or en (English). It applies in every company, and needs no verification.
   */
  readonly language?: "sv" | "en";
  /**
   * How often a password sign-in asks for a TOTP code: new_device_90_days on each new device and every 90 days on a known one, or every_login.
   */
  readonly twoStep?: "new_device_90_days" | "every_login";
  /**
   * true: the person confirms that the NortFox ID is to be deleted. Without it the call gets 400, and nothing changes.
   */
  readonly confirmation?: true;
  /**
   * The provider's authorization code, which came back to the web app's page /me/oidc/<provider>/callback.
   */
  readonly code?: string;
  /**
   * The state that came back with the code: the one in the address that startOidcLink gave.
   */
  readonly state?: string;
  /**
   * The provider's issuer, when it came back with the code: a provider that names itself in its answer (RFC 9207) needs it.
   */
  readonly iss?: string;
  /**
   * The OIDC provider's id, as the install's providers file names it: google, microsoft, apple, or a provider of the install's own.
   */
  readonly provider?: string;
}

export interface Operations {
  /**
   * List the API tokens
   *
   * Lists the live API tokens of the company, in the order they were made, without the tokens themselves: the actor's own, or every one of the company for a system administrator. A revoked token is not listed.
   *
   * `GET /v1/api-tokens`
   *
   * Needs the permission `tokens:own`, in the company that the credential names.
   *
   * A token needs the scope `tokens`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   */
  listApiTokens(
    input?: {
      /**
       * How many items a page holds: from 1 to 500. Any other whole number gives 100.
       */
      readonly limit?: number;
      /**
       * Where the page starts: the nextCursor of the page before. Leave it out for the first page.
       */
      readonly cursor?: string;
    },
    options?: CallOptions,
  ): Promise<{
  /**
   * The items of this page, in the list's order.
   */
  readonly items: readonly ApiToken[];
  /**
   * Where the next page starts. It is absent on the last page.
   */
  readonly nextCursor?: string;
  /**
   * How many items the whole list holds.
   */
  readonly total: number;
}>;

  /**
   * Create an API token
   *
   * Makes an API token for the company the session works in, with a name and scopes. The token acts as the signed-in person, in that company, on /v1: it may do what its scopes and the person's permissions there both allow, and it works until it is revoked or the person's membership stops. The answer shows the token once; the server keeps only its hash. It needs a browser session, so a token never makes a token: a token is refused it with 403 session-required. A session from a BankID login gets 422 bankid-session-not-allowed, and nothing changes.
   *
   * `POST /v1/api-tokens`
   *
   * Needs the permission `tokens:own`, in the company that the credential names.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Needs a browser session: a token is refused it with 403 `session-required`.
   *
   * The answer holds a secret, which no other answer gives: `/token`. A repeat with its idempotency key gets 409 `answer-shown-once`, without the secret.
   */
  createApiToken(
    input: {
      /**
       * The token's name, on one line, so its maker knows it again.
       */
      readonly name: string;
      /**
       * The token's scopes, one or more, each by its exact name. Each is kept once, in the order of the list of scopes.
       */
      readonly scopes: readonly Scope[];
    },
    options: WriteOptions,
  ): Promise<NewApiToken>;

  /**
   * Revoke an API token
   *
   * Revokes a live API token of the company: the actor's own, or any of the company's for a system administrator. It is refused from the next request on. Any other id, also one of a revoked token or of another's for a member, gets 422 api-token-not-found.
   *
   * `DELETE /v1/api-tokens/{tokenId}`
   *
   * Needs the permission `tokens:own`, in the company that the credential names.
   *
   * A token needs the scope `tokens`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   */
  revokeApiToken(
    input: {
      /**
       * The token's id.
       */
      readonly tokenId: string;
    },
    options: WriteOptions,
  ): Promise<void>;

  /**
   * Read the appearance's catalogue
   *
   * Gives every appearance setting's values in their order, each with its name in the signed-in person's language, Talformat's among them; which fonts have tabular digits; and the locks with their reasons. So every client offers the same options.
   *
   * `GET /v1/appearance/catalogue`
   *
   * Needs a signed-in person, and works in no company.
   *
   * A token needs the scope `profile`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   */
  getAppearanceCatalogue(options?: CallOptions): Promise<AppearanceCatalogue>;

  /**
   * Start a BankID sign-in
   *
   * Starts a BankID order for a sign-in, bound to the browser's login cookie, which the answer sets for 10 minutes. The person signs in the BankID app, as kind says: on another device with the QR code, from qrData; or on this device with autoStartToken, and the app then opens the return URL, returnPath on the install's origin, or /login, with the order's nonce in its fragment. collectBankIdLogin follows, about once a second. BankID's failure gets 502 bankid-failed, and BankID's maintenance 503 bankid-unavailable with Retry-After. With no BankID provider set up for the install, it gets 422 bankid-not-configured.
   *
   * `POST /v1/auth/bankid`
   *
   * Needs no actor: anyone may call it, before signing in.
   *
   * Serves the browser's session: its MCP tool refuses every call.
   *
   * Asks BankID: its failure gets 502 `bankid-failed`, and its maintenance 503 `bankid-unavailable` with `Retry-After`.
   *
   * The answer holds a secret, which no other answer gives: `/orderId`, `/autoStartToken`, `/qrData`.
   */
  startBankIdLogin(
    input: {
      /**
       * At a client's authorization step: the id of its authorization request, which the page passes. The sign-in names the client as its application only while that request lives and this browser started it.
       */
      readonly authorizationRequestId?: string;
      /**
       * How the person uses the BankID app. other-device: the app on another device scans the QR code, from qrData. this-device: the app on this device, which autoStartToken opens; when the person is done, the app opens the return URL, which carries the order's nonce.
       */
      readonly kind: "other-device" | "this-device";
      /**
       * Only for this-device: the path, with its query, of the page that starts the order. The BankID app opens it on the install's origin when the person is done, so the app most likely returns to that tab. It starts with one /, and has no // at its start, no backslash, no # and no control character. The whole return URL, the install's origin, the path and #nonce= with the nonce, stays within BankID's 512 characters: a longer one gets 400 at /returnPath. Without it the path is /login for a sign-in and /me for a verification.
       */
      readonly returnPath?: string;
    },
    options?: CallOptions,
  ): Promise<BankIdOrder>;

  /**
   * Cancel a BankID sign-in
   *
   * Cancels a BankID sign-in, in the browser that started it, as the person's Avbryt does: a pending order fails here and then at BankID, and an order that BankID has signed while its nonce has not come, or that waits at the first login's password step, fails here alone, keeping no personnummer and no identity. An order that has failed answers the same, and nothing changes. BankID's error on its cancel is reported, and the order fails all the same. A new startBankIdLogin in the same browser cancels its earlier pending and held orders the same way, and leaves one at the password step as it is. An order that is unknown, used, past its 10 minutes or another browser's gets 422 sign-in-failed. With no BankID provider set up for the install, it gets 422 bankid-not-configured.
   *
   * `POST /v1/auth/bankid/{orderId}/cancel`
   *
   * Needs no actor: anyone may call it, before signing in.
   *
   * Serves the browser's session: its MCP tool refuses every call.
   */
  cancelBankIdLogin(
    input: {
      /**
       * The order's id, which startBankIdLogin gave.
       */
      readonly orderId: string;
    },
    options?: CallOptions,
  ): Promise<void>;

  /**
   * Collect a BankID sign-in
   *
   * Gives where a BankID sign-in stands, in the browser that started it: pending, with BankID's hint code and, for other-device, the QR data of this second; failed, with BankID's failed code, at every later collect of the failed order too, or with none when NortFox failed the order; or complete, with the session cookie, for the active identity that holds the personnummer that signed, with no second step. It sets a device cookie only when the browser holds none. At the identity's first BankID login it gives the password step, and confirmBankIdLogin follows. The server asks BankID at most once every two seconds per order, as BankID asks, and the start counts as the first ask: a collect in between answers from the order as it is, with the hint code it kept. An order for this device completes only with its nonce in the body: until it comes, an order that BankID has completed answers pending, with nothing about the person. A personnummer that no identity has fails the order with 422 bankid-unknown-person, and is kept nowhere. A nonce that is not the order's, and a device that BankID saw at another address than the order's public start address of the same family, fail the order with 422 sign-in-failed. An order that is unknown, used, past its 10 minutes or another browser's gets 422 sign-in-failed. While BankID is down for maintenance a collect answers pending, with the kept hint code; BankID's failure, and its third maintenance answer in a row, fail the order with 502 bankid-failed. With no BankID provider set up for the install, it gets 422 bankid-not-configured.
   *
   * `POST /v1/auth/bankid/{orderId}/collect`
   *
   * Needs no actor: anyone may call it, before signing in.
   *
   * Serves the browser's session: its MCP tool refuses every call.
   *
   * Asks BankID: its failure, and its third maintenance answer in a row, fail the order with 502 `bankid-failed`.
   *
   * The answer holds a secret, which no other answer gives: `/qrData`.
   */
  collectBankIdLogin(
    input: {
      /**
       * The order's id, which startBankIdLogin gave.
       */
      readonly orderId: string;
    } & {
      /**
       * Only for this-device, once the BankID app has opened the return URL: the nonce from its fragment, #nonce=<nonce>. Send it with every collect from then on, and {} before it comes. A nonce that is not the order's fails the order. Until it comes, an order that BankID has completed answers pending, with nothing about the person.
       */
      readonly nonce?: string;
    },
    options?: CallOptions,
  ): Promise<BankIdLoginStatus>;

  /**
   * Turn BankID on with your password
   *
   * Ends an identity's first BankID login with the identity's password, once, for an order that waits at the password step, in the browser that started it, within the order's 10 minutes. The right password turns BankID on and sets the session cookie, with no second step, and a device cookie only when the browser holds none; later BankID logins need no password. Every failure gets 422 sign-in-failed. A wrong password counts as a wrong password by the personnummer at loginWithPassword: after 5 in an hour each attempt waits longer, and after 100 the sign-in waits until the hour has passed. With no BankID provider set up for the install, it gets 422 bankid-not-configured.
   *
   * `POST /v1/auth/bankid/{orderId}/confirm`
   *
   * Needs no actor: anyone may call it, before signing in.
   *
   * Serves the browser's session: its MCP tool refuses every call.
   */
  confirmBankIdLogin(
    input: {
      /**
       * The order's id, which startBankIdLogin gave.
       */
      readonly orderId: string;
    } & {
      /**
       * The identity's password.
       */
      readonly password: string;
    },
    options?: CallOptions,
  ): Promise<void>;

  /**
   * Sign out
   *
   * Ends the browser's session, so its cookie is refused from the next request, and clears the cookie.
   *
   * `POST /v1/auth/logout`
   *
   * Needs a signed-in person, and works in no company.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Serves the browser's session: its MCP tool refuses every call.
   */
  logout(options: WriteOptions): Promise<void>;

  /**
   * List the sign-in methods
   *
   * Gives the sign-in methods the install has beside the password, which every install has: whether it has a BankID provider, and each OIDC provider of its providers file, in the file's order, with its id, its name and its kind; and the brands whose logo file the install serves. It gives nothing secret: no issuer, client id, client secret, key or tenant. Anyone may call it, also before sign-in.
   *
   * `GET /v1/auth/methods`
   *
   * Needs no permission: it reads no data.
   */
  getLoginMethods(options?: CallOptions): Promise<LoginMethods>;

  /**
   * End a sign-in with an OIDC provider
   *
   * Where the OIDC provider brings the browser back: it checks the login cookie and the state, uses the request once, exchanges the code, and checks the ID token. The account's identity, found only by the provider and the account's subject, never by an e-mail address, gets the session cookie with no second step, and the browser goes to the install's start page with 303, or back to the client's consent page while the request whose id the start took lives. It sets a device cookie only when the browser holds none. A refusal by a rule sends the browser with 303 to a page that shows it, with the refusal's code alone in error: the consent page, <origin>/oauth/authorize?request=<id>&error=<code>, while the request whose id the start took lives; the login page, <origin>/login?error=<code>, otherwise. An account that no NortFox ID has linked gets oidc-account-not-linked. No login cookie, a state that is unknown, used, past its 10 minutes, of another provider or of another browser, an error of the provider in place of a code, a code that the provider refuses and an ID token that fails a check get sign-in-failed. A provider that the install does not set up gets oidc-not-configured, on the login page. The answer of a refusal sets no cookie. The query's other parameters, which a provider may add, are ignored. A field problem of the query, such as no state, a state of another form or a parameter given twice, gets 400 problem details, since no rule refused it, and so do 403 origin-not-allowed, 429 too-many-requests, 500 and 503. A HEAD request gets 405: the operation writes.
   *
   * `GET /v1/auth/oidc/{provider}/callback`
   *
   * Needs no actor: anyone may call it, before signing in.
   *
   * Serves the browser's session: its MCP tool refuses every call.
   *
   * The answer holds a secret, which no other answer gives: `/location`.
   */
  completeOidcLogin(
    input: {
      /**
       * The OIDC provider's id, as the install's providers file names it: google, microsoft, apple, or a provider of the install's own.
       */
      readonly provider: string;
      /**
       * The provider's authorization code, when the person signed in there.
       */
      readonly code?: string;
      /**
       * The state that startOidcLogin sent to the provider, which comes back with the code.
       */
      readonly state: string;
      /**
       * The provider's issuer, when it names itself in its answer (RFC 9207).
       */
      readonly iss?: string;
      /**
       * The provider's error code in place of a code, such as access_denied when the person cancelled there.
       */
      readonly error?: string;
    },
    options?: CallOptions,
  ): Promise<Redirect>;

  /**
   * Start a sign-in with an OIDC provider
   *
   * Sends the browser to the OIDC provider to sign in, with 303: the authorization code flow with PKCE (S256), a state and a nonce. The request is bound to the browser's login cookie, which the answer sets for 10 minutes, and the provider brings the browser back to completeOidcLogin within them. At a client's authorization step the page passes the id of its request: while that request lives and this browser started it, the sign-in keeps its login cookie, names the client, and goes back to its consent page. A provider that the install does not set up sends the browser with 303 to the login page, <origin>/login?error=oidc-not-configured, sets no cookie and keeps no request. Only a refusal by a rule goes to the login page. A field problem, such as a query parameter that the operation does not declare, gets 400 problem details, as on every other operation, and so do 403 origin-not-allowed, 429 too-many-requests, 500 and 503. A HEAD request gets 405: the operation writes.
   *
   * `GET /v1/auth/oidc/{provider}/start`
   *
   * Needs no actor: anyone may call it, before signing in.
   *
   * Serves the browser's session: its MCP tool refuses every call.
   *
   * The answer holds a secret, which no other answer gives: `/location`.
   */
  startOidcLogin(
    input: {
      /**
       * The OIDC provider's id, as the install's providers file names it: google, microsoft, apple, or a provider of the install's own.
       */
      readonly provider: string;
      /**
       * At a client's authorization step: the id of its authorization request, which the page passes. The sign-in names the client as its application only while that request lives and this browser started it.
       */
      readonly authorizationRequestId?: string;
    },
    options?: CallOptions,
  ): Promise<Redirect>;

  /**
   * Sign in with a password
   *
   * Signs in with an identifier, the e-mail address in any letter case or the personnummer, and the password. A right password gives the TOTP step, or a session on a known device, where a code of the person has passed within 90 days, when the person's two-step choice allows it. Every failure gets the same answer. After 5 failures in an hour each attempt waits longer, and after 100 the sign-in waits until the hour has passed.
   *
   * `POST /v1/auth/password`
   *
   * Needs no actor: anyone may call it, before signing in.
   *
   * Serves the browser's session: its MCP tool refuses every call.
   *
   * The answer holds a secret, which no other answer gives: `/challenge`.
   */
  loginWithPassword(
    input: {
      /**
       * The e-mail address, or the personnummer in 10 or 12 digits.
       */
      readonly identifier: string;
      /**
       * The password.
       */
      readonly password: string;
      /**
       * At a client's authorization step: the id of its authorization request, which the page passes. The sign-in names the client as its application only while that request lives and this browser started it.
       */
      readonly authorizationRequestId?: string;
    },
    options?: CallOptions,
  ): Promise<PasswordSignIn>;

  /**
   * Ask for a password reset link
   *
   * Glömt ditt lösenord?: sends a link that sets a new password to the person's e-mail address. It answers 202 at once, the same for an address that no identity has, and does its work after the answer, so neither the answer nor its time tells whether an identity has the address. The link works once, for 20 minutes, with resetPassword. With no mail set up for the install, no link goes out.
   *
   * `POST /v1/auth/password/forgot`
   *
   * Needs no actor: anyone may call it, before signing in.
   *
   * Serves the browser's session: its MCP tool refuses every call.
   */
  requestPasswordReset(
    input: {
      /**
       * The person's e-mail address, in any letter case.
       */
      readonly email: string;
    },
    options?: CallOptions,
  ): Promise<void>;

  /**
   * Choose a new password with a reset link
   *
   * Sets a new password of 12 to 1024 characters with the token of the link that requestPasswordReset sent. The link works once, for 20 minutes: one that is unknown, used or past its end gets 422 reset-link-invalid. The new password ends every session of the person, and forgets every device, so the next password sign-in on each asks for a TOTP code.
   *
   * `POST /v1/auth/password/reset`
   *
   * Needs no actor: anyone may call it, before signing in.
   *
   * Serves the browser's session: its MCP tool refuses every call.
   */
  resetPassword(
    input: {
      /**
       * The token of the password reset link, which the mail holds.
       */
      readonly token: string;
      /**
       * The new password: 12 to 1024 characters.
       */
      readonly newPassword: string;
    },
    options?: CallOptions,
  ): Promise<void>;

  /**
   * Use your recovery code
   *
   * Återställning: a signed-out person without a personnummer changes the mobile number or the personal e-mail address with the e-mail address and the recovery code that createRecoveryCode gave. Each call takes one change. mobile sets the mobile number at once, and uses the recovery code up. email sends a code of six digits to the new address, which works for 20 minutes, and changes nothing yet: a second call with the same e-mail address and recovery code, and that code in emailCode, makes the new address the person's, and only then is the recovery code used up. An unknown e-mail address, an identity with a personnummer, and a wrong or used recovery code get one answer, 422 recovery-failed. After 5 failures by an address in an hour each next attempt waits, and 100 stop it until the hour has passed. A wrong e-mail code gets 422 verification-failed at /emailCode, and an address that another identity has 422 email-taken. With no mail set up for the install, email gets 422 mail-not-configured.
   *
   * `POST /v1/auth/recovery`
   *
   * Needs no actor: anyone may call it, before signing in.
   *
   * Serves the browser's session: its MCP tool refuses every call.
   */
  useRecoveryCode(
    input: {
      /**
       * The person's e-mail address, in any letter case.
       */
      readonly identifier: string;
      /**
       * The recovery code: its 26 characters, in any letter case, with or without the hyphens.
       */
      readonly recoveryCode: string;
      /**
       * A new mobile number. It holds at once, and uses the recovery code up.
       */
      readonly mobile?: string;
      /**
       * A new personal e-mail address, which waits for the code that is sent to it. NortFox sends mail to it, so its local part, before the @, is in ASCII, and no character of it has a case fold other than its lower case, such as ß, ς or ſ.
       */
      readonly email?: string;
      /**
       * The six digits that were sent to the new address, in the second call. Only then does the address hold, and the recovery code is used up.
       */
      readonly emailCode?: string;
    },
    options?: CallOptions,
  ): Promise<void>;

  /**
   * Give the TOTP code
   *
   * Ends a password sign-in with the six digits of the person's authenticator app. A right code sets the session cookie, and makes the browser a known device: it keeps its device cookie where a code of the person has passed before, and gets a new one otherwise. A code works once. A challenge takes five codes, and ten wrong codes in 15 minutes stop the TOTP step for 15 minutes.
   *
   * `POST /v1/auth/totp`
   *
   * Needs no actor: anyone may call it, before signing in.
   *
   * Serves the browser's session: its MCP tool refuses every call.
   */
  verifyTotp(
    input: {
      /**
       * The login challenge that loginWithPassword gave.
       */
      readonly challenge: string;
      /**
       * The six digits of the authenticator app.
       */
      readonly code: string;
    },
    options?: CallOptions,
  ): Promise<void>;

  /**
   * List the clients
   *
   * Lists the company's clients of the compatible API, in the order they were registered, without their secrets. A deleted client is not listed.
   *
   * `GET /v1/clients`
   *
   * Needs the permission `clients:admin`, in the company that the credential names.
   *
   * A token needs the scope `integrations`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   */
  listClients(
    input?: {
      /**
       * How many items a page holds: from 1 to 500. Any other whole number gives 100.
       */
      readonly limit?: number;
      /**
       * Where the page starts: the nextCursor of the page before. Leave it out for the first page.
       */
      readonly cursor?: string;
    },
    options?: CallOptions,
  ): Promise<{
  /**
   * The items of this page, in the list's order.
   */
  readonly items: readonly Client[];
  /**
   * Where the next page starts. It is absent on the last page.
   */
  readonly nextCursor?: string;
  /**
   * How many items the whole list holds.
   */
  readonly total: number;
}>;

  /**
   * Register a client
   *
   * Registers a client of the compatible API in the company the session works in, with its name, its redirect URI, its scopes and its two settings. NortFox gives it its client id and its secret. The answer shows the secret once; the server keeps only its hash, and a repeat with the key gets 409 answer-shown-once, with the client and no secret. It needs a browser session, so a token never gets a client's secret: a token is refused it with 403 session-required. A session from a BankID login gets 422 bankid-session-not-allowed, and nothing changes.
   *
   * `POST /v1/clients`
   *
   * Needs the permission `clients:admin`, in the company that the credential names.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Needs a browser session: a token is refused it with 403 `session-required`.
   *
   * The answer holds a secret, which no other answer gives: `/clientSecret`. A repeat with its idempotency key gets 409 `answer-shown-once`, without the secret.
   */
  createClient(
    input: {
      /**
       * The client's name, on one line, which the people who activate it see.
       */
      readonly name: string;
      /**
       * The one redirect URI: https, or http to 127.0.0.1, [::1] or localhost, with no user, no fragment and nothing outside visible ASCII, of at most 2000 characters. The authorization step sends the browser only here.
       */
      readonly redirectUri: string;
      /**
       * The scopes the client may ask for, one or more, each by its exact name. Each is kept once, in the order of the list of client scopes.
       */
      readonly scopes: readonly ClientScope[];
      /**
       * Whether the client must send a PKCE challenge at the authorization step.
       */
      readonly pkceRequired: boolean;
      /**
       * Whether a company may activate the client as a service account, which acts as the client itself and as no person.
       */
      readonly serviceAccountsAllowed: boolean;
    },
    options: WriteOptions,
  ): Promise<NewClient>;

  /**
   * Read a client
   *
   * Reads one of the company's clients of the compatible API, without its secret. A client of another company, a deleted client and an id that names none get the same 422 client-not-found.
   *
   * `GET /v1/clients/{clientId}`
   *
   * Needs the permission `clients:admin`, in the company that the credential names.
   *
   * A token needs the scope `integrations`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   */
  getClient(
    input: {
      /**
       * The client's id, nfg_ and 8 letters and digits.
       */
      readonly clientId: string;
    },
    options?: CallOptions,
  ): Promise<Client>;

  /**
   * Delete a client
   *
   * Deletes one of the company's clients of the compatible API. Every token it gave is refused from the next request on, in every company that activated it, and those companies' lists of consents show its consents no more. The company's behandlingshistorik records the deletion. A client of another company, a deleted client and an id that names none get the same 422 client-not-found.
   *
   * `DELETE /v1/clients/{clientId}`
   *
   * Needs the permission `clients:admin`, in the company that the credential names.
   *
   * A token needs the scope `integrations`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   */
  deleteClient(
    input: {
      /**
       * The client's id, nfg_ and 8 letters and digits.
       */
      readonly clientId: string;
    },
    options: WriteOptions,
  ): Promise<void>;

  /**
   * Change a client
   *
   * Changes one of the company's clients of the compatible API: any of its name, its redirect URI, its scopes and its two settings. A field left out stays. Every consent and service account of the client keeps what it was given: a program gets new scopes with a new activation. A client of another company, a deleted client and an id that names none get the same 422 client-not-found.
   *
   * `PATCH /v1/clients/{clientId}`
   *
   * Needs the permission `clients:admin`, in the company that the credential names.
   *
   * A token needs the scope `integrations`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   */
  updateClient(
    input: {
      /**
       * The client's id, nfg_ and 8 letters and digits.
       */
      readonly clientId: string;
    } & {
      /**
       * The client's name, on one line, which the people who activate it see.
       */
      readonly name?: string;
      /**
       * The one redirect URI: https, or http to 127.0.0.1, [::1] or localhost, with no user, no fragment and nothing outside visible ASCII, of at most 2000 characters. The authorization step sends the browser only here.
       */
      readonly redirectUri?: string;
      /**
       * The scopes the client may ask for, one or more, each by its exact name. Each is kept once, in the order of the list of client scopes.
       */
      readonly scopes?: readonly ClientScope[];
      /**
       * Whether the client must send a PKCE challenge at the authorization step.
       */
      readonly pkceRequired?: boolean;
      /**
       * Whether a company may activate the client as a service account, which acts as the client itself and as no person.
       */
      readonly serviceAccountsAllowed?: boolean;
    },
    options: WriteOptions,
  ): Promise<Client>;

  /**
   * Give a client a new secret
   *
   * Gives one of the company's clients of the compatible API a new secret. The old one is refused from then on. The answer shows the new secret once; the server keeps only its hash, and a repeat with the key gets 409 answer-shown-once, with the client and no secret. A client of another company, a deleted client and an id that names none get the same 422 client-not-found. It needs a browser session, so a token never gets a client's secret: a token is refused it with 403 session-required. A session from a BankID login gets 422 bankid-session-not-allowed, and nothing changes.
   *
   * `POST /v1/clients/{clientId}/secret`
   *
   * Needs the permission `clients:admin`, in the company that the credential names.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Needs a browser session: a token is refused it with 403 `session-required`.
   *
   * The answer holds a secret, which no other answer gives: `/clientSecret`. A repeat with its idempotency key gets 409 `answer-shown-once`, without the secret.
   */
  rotateClientSecret(
    input: {
      /**
       * The client's id, nfg_ and 8 letters and digits.
       */
      readonly clientId: string;
    },
    options: WriteOptions,
  ): Promise<NewClient>;

  /**
   * List your companies
   *
   * Lists the companies where the signed-in person is an active member, by name, with the person's system administrator's level in each. query keeps the companies whose name holds it, in any letter case, or whose organisation number holds it, with or without the hyphen. Through a token it lists the token's company alone.
   *
   * `GET /v1/companies`
   *
   * Needs a signed-in person, and works in no company.
   *
   * A token needs the scope `companies`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   */
  listCompanies(
    input?: {
      /**
       * A part of the company's name, in any letter case, or of its organisation number, with or without the hyphen.
       */
      readonly query?: string;
      /**
       * How many items a page holds: from 1 to 500. Any other whole number gives 100.
       */
      readonly limit?: number;
      /**
       * Where the page starts: the nextCursor of the page before. Leave it out for the first page.
       */
      readonly cursor?: string;
    },
    options?: CallOptions,
  ): Promise<{
  /**
   * The items of this page, in the list's order.
   */
  readonly items: readonly CompanyChoice[];
  /**
   * Where the next page starts. It is absent on the last page.
   */
  readonly nextCursor?: string;
  /**
   * How many items the whole list holds.
   */
  readonly total: number;
}>;

  /**
   * Create a company
   *
   * Makes a company with its name and organisation number, and makes the signed-in person its owner, a system administrator, in the same transaction. The company gets its tenant id, a number that is never given out again. The organisation number never changes.
   *
   * `POST /v1/companies`
   *
   * Needs a signed-in person, and works in the company it makes.
   *
   * A token needs the scope `companies`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   */
  createCompany(
    input: {
      /**
       * The company's name, on one line.
       */
      readonly name: string;
      /**
       * The organisation number: ten digits with a hyphen after the sixth.
       */
      readonly organizationNumber: string;
    },
    options: WriteOptions,
  ): Promise<Company>;

  /**
   * Read the company
   *
   * Gives the company the request works in: its id, name, organisation number and tenant id, and its postal and visiting addresses and its phone number and e-mail address when they are set. The company comes from the request's credential.
   *
   * `GET /v1/company`
   *
   * Needs the permission `company:read`, in the company that the credential names.
   *
   * A token needs the scope `companyinformation`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   */
  getCompany(options?: CallOptions): Promise<Company>;

  /**
   * Change the company
   *
   * Changes the request's company: its name, its postal and visiting addresses, and its phone number and e-mail address. A field left out stays as it is, and null takes an address field or a contact detail away. The organisation number never changes, so the operation does not take it.
   *
   * `PATCH /v1/company`
   *
   * Needs the permission `company:update`, in the company that the credential names.
   *
   * A token needs the scope `companies`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   */
  updateCompany(
    input: {
      /**
       * The company's name, on one line.
       */
      readonly name?: string;
      /**
       * Adress: the postal address's street or box line. null takes it away.
       */
      readonly address?: string | null;
      /**
       * Postnummer: the postal address's postal code. null takes it away.
       */
      readonly zipCode?: string | null;
      /**
       * Ort: the postal address's town. null takes it away.
       */
      readonly city?: string | null;
      /**
       * Land: the postal address's country, as its code in ISO 3166-1 alpha-2, two capital letters such as SE. null takes it away.
       */
      readonly countryCode?: string | null;
      /**
       * Besöksadress: the visiting address's street. null takes it away.
       */
      readonly visitAddress?: string | null;
      /**
       * The visiting address's postal code. null takes it away.
       */
      readonly visitZipCode?: string | null;
      /**
       * The visiting address's town. null takes it away.
       */
      readonly visitCity?: string | null;
      /**
       * The visiting address's country, as its code in ISO 3166-1 alpha-2, two capital letters such as SE. null takes it away.
       */
      readonly visitCountryCode?: string | null;
      /**
       * Telefon: the company's phone number. null takes it away.
       */
      readonly phone?: string | null;
      /**
       * E-post: the company's e-mail address. null takes it away.
       */
      readonly email?: string | null;
    },
    options: WriteOptions,
  ): Promise<Company>;

  /**
   * List the consents
   *
   * Lists the live consents of the company, of MCP clients and of compatible clients, service accounts included, in the order they were given: the actor's own, or every one of the company for a system administrator. A revoked consent, and one of a deleted client, is not listed.
   *
   * `GET /v1/consents`
   *
   * Needs the permission `consents:own`, in the company that the credential names.
   *
   * A token needs the scope `tokens`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   */
  listConsents(
    input?: {
      /**
       * How many items a page holds: from 1 to 500. Any other whole number gives 100.
       */
      readonly limit?: number;
      /**
       * Where the page starts: the nextCursor of the page before. Leave it out for the first page.
       */
      readonly cursor?: string;
    },
    options?: CallOptions,
  ): Promise<{
  /**
   * The items of this page, in the list's order.
   */
  readonly items: readonly Consent[];
  /**
   * Where the next page starts. It is absent on the last page.
   */
  readonly nextCursor?: string;
  /**
   * How many items the whole list holds.
   */
  readonly total: number;
}>;

  /**
   * Revoke a consent
   *
   * Revokes a live consent of the company: the actor's own, or any of the company's for a system administrator. Every token it gave is refused from the next request on. Any other id, also one of a revoked consent, of a deleted client's or of another's for a member, gets 422 consent-not-found.
   *
   * `DELETE /v1/consents/{consentId}`
   *
   * Needs the permission `consents:own`, in the company that the credential names.
   *
   * A token needs the scope `tokens`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   */
  revokeConsent(
    input: {
      /**
       * The consent's id.
       */
      readonly consentId: string;
    },
    options: WriteOptions,
  ): Promise<void>;

  /**
   * Check that the server is up
   *
   * Answers as soon as the server runs. It reads no data.
   *
   * `GET /v1/health`
   *
   * Needs no permission: it reads no data.
   */
  getHealth(options?: CallOptions): Promise<Health>;

  /**
   * Read an invitation
   *
   * Gives the invitation that a link holds: the name and the e-mail address it was sent to, the company, who sent it, and when the link stops working. A link that is unknown, used, stopped by a newer invitation or past its 14 days gets one answer, 422 invitation-link-invalid.
   *
   * `GET /v1/invitations/{token}`
   *
   * Needs no actor: anyone may call it, before signing in.
   *
   * Serves the browser's session: its MCP tool refuses every call.
   *
   * The answer holds personal data: `/name`, `/firstName`, `/lastName`, `/email`, `/inviterName`.
   */
  getInvitation(
    input: {
      /**
       * The invitation link's token, from the invitation's mail.
       */
      readonly token: string;
    },
    options?: CallOptions,
  ): Promise<Invitation>;

  /**
   * Accept an invitation
   *
   * Accepts the invitation that a link holds, once. With newIdentity, Skapa ett nytt NortFox ID: a new identity with that name and a password of 12 to 1024 characters, which takes the invitation's e-mail address; the answer gives its TOTP secret, and sets no session, so the person signs in next with the password and a code. Without it, Koppla ihop med befintligt NortFox ID: the identity of the browser's session accepts, and with no session the call gets 422 sign-in-required. The member's work e-mail address becomes the invitation's. A link that is unknown, used, stopped by a newer invitation or past its 14 days gets one answer, 422 invitation-link-invalid. An e-mail address that another identity has gets 422 email-taken, and a person who is a member of the company already gets 422 already-member.
   *
   * `POST /v1/invitations/{token}/accept`
   *
   * Needs no actor: anyone may call it, before signing in.
   *
   * Serves the browser's session: its MCP tool refuses every call.
   *
   * The answer holds personal data: `/user/name`, `/user/firstName`, `/user/lastName`, `/user/email`, `/membership/workEmail`, `/membership/workPhone`.
   *
   * The answer holds a secret, which no other answer gives: `/totpEnrolment/otpauthUri`.
   */
  acceptInvitation(
    input: {
      /**
       * The invitation link's token, from the invitation's mail.
       */
      readonly token: string;
    } & {
      /**
       * Skapa ett nytt NortFox ID: the new identity's first name, last name and password. It takes the invitation's e-mail address. Left out, Koppla ihop med befintligt NortFox ID: the signed-in person accepts.
       */
      readonly newIdentity?: {
        /**
         * The person's first name, on one line, with no space first or last.
         */
        readonly firstName: string;
        /**
         * The person's last name, on one line, with no space first or last.
         */
        readonly lastName: string;
        /**
         * The password: 12 to 1024 characters.
         */
        readonly password: string;
      };
    },
    options?: CallOptions,
  ): Promise<InvitationAcceptance>;

  /**
   * Read yourself
   *
   * Gives the signed-in person: their name, e-mail address and language, their personnummer and mobile number when set, and their two-step choice. In a browser session it gives the new personal e-mail address that waits for its code too, while one does, and the accounts of OIDC providers linked to the NortFox ID. When the request works in a company, it gives that company too, with the person's membership there, its roles, program grants and programs administered, and the permissions the request holds there. Through a token it gives no personnummer and no mobile number, even when they are set, and the permissions are its person's in the token's company now. Nor does it give a token the e-mail change or the linked accounts. A service account's token works on the compatible API alone, and gets the account as its user, with its company and its permissions.
   *
   * `GET /v1/me`
   *
   * Needs a signed-in person, and works in the company that the credential names, or in none.
   *
   * A token needs the scope `profile`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   *
   * The answer holds personal data: `/user/name`, `/user/firstName`, `/user/lastName`, `/user/email`, `/personalIdentityNumber`, `/mobile`, `/emailChange/email`, `/oidcLinks/*\/accountLabel`, `/membership/workEmail`, `/membership/workPhone`.
   */
  getMe(options?: CallOptions): Promise<Me>;

  /**
   * Delete your NortFox ID
   *
   * Deletes the signed-in person's NortFox ID, after a confirmation, confirmation true, and with a verification: without the confirmation the call gets 400, and nothing changes. While the person is the last active system administrator of a company, it gets 422 last-system-administrator, and nothing changes. Otherwise the person leaves each company where they are an active or an inactive member, which revokes their API tokens and consents there, and then the identity is deleted: every session ends, every token is refused, and the login and profile data that no entry needs are erased. The person's id and name stay, so the person stays the actor on every entry they made. It changes login data, so it needs a browser session: a token is refused it with 403 session-required.
   *
   * `DELETE /v1/me`
   *
   * Needs a signed-in person, and works in no company.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Needs a browser session: a token is refused it with 403 `session-required`.
   *
   * Checks the person's password first, counted: too many attempts get 429 `too-many-attempts`, and a server that checks as many passwords as it can 503 `server-busy`, each with `Retry-After`.
   */
  deleteMe(
    input: {
      /**
       * true: the person confirms that the NortFox ID is to be deleted. Without it the call gets 400, and nothing changes.
       */
      readonly confirmation: true;
      readonly verification: ChangeVerification;
    },
    options: WriteOptions,
  ): Promise<void>;

  /**
   * Change your NortFox ID
   *
   * Changes the signed-in person's own name, personal e-mail address, mobile number and language (Språk). A field left out stays as it is, and null takes the mobile number away. The name is given as firstName and lastName together: one of them alone gets 400 missing-field at the other. Every field but the language needs a verification, in verification: without one the change gets 422 verification-required, and nothing changes. The password approves every change, and a BankID order the name and the mobile number; a new personal e-mail address needs the password, and an order for it gets 422 password-verification-required. The language alone needs none, and holds at once. A new personal e-mail address takes effect only with the code that is sent to it, which confirmPersonalEmail takes within 20 minutes; until then the answer gives it in emailChange. Whether another identity has the address is told only then. With no mail set up for the install, a call with email gets 422 mail-not-configured, also with the person's own address, and nothing changes. It changes login data, so it needs a browser session: a token is refused it with 403 session-required.
   *
   * `PATCH /v1/me`
   *
   * Needs a signed-in person, and works in no company.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Needs a browser session: a token is refused it with 403 `session-required`.
   *
   * Checks the person's password first, counted: too many attempts get 429 `too-many-attempts`, and a server that checks as many passwords as it can 503 `server-busy`, each with `Retry-After`.
   *
   * The answer holds personal data: `/user/name`, `/user/firstName`, `/user/lastName`, `/user/email`, `/personalIdentityNumber`, `/mobile`, `/emailChange/email`.
   */
  updateMe(
    input: {
      /**
       * The person's first name, on one line, with no space first or last. It comes with lastName, or not at all.
       */
      readonly firstName?: string;
      /**
       * The person's last name, on one line, with no space first or last. It comes with firstName, or not at all.
       */
      readonly lastName?: string;
      /**
       * A new personal e-mail address, which waits for the code that is sent to it. NortFox sends mail to it, so its local part, before the @, is in ASCII, and no character of it has a case fold other than its lower case, such as ß, ς or ſ.
       */
      readonly email?: string;
      /**
       * The person's mobile number, or null for none.
       */
      readonly mobile?: string | null;
      /**
       * Språk: sv (Svenska) or en (English). It applies in every company, and needs no verification.
       */
      readonly language?: "sv" | "en";
      readonly verification?: ChangeVerification;
    },
    options: WriteOptions,
  ): Promise<Profile>;

  /**
   * Read your Kontoaktivitet
   *
   * Gives the signed-in person's Kontoaktivitet: their own events across companies, the 100 latest, the newest first, such as each sign-in and failed sign-in, each change of their login data and of their language, each OIDC account linked or unlinked, each API token made or revoked, each consent given or revoked, and each company made or left. With list short it gives the 100 latest of the events that the page Kontoaktivitet lists: every one but a logout, and a sign-in that neither failed nor says that its device was new. It gives only the person's own events. It tells of the person's other companies, so it needs a browser session: a token is refused it with 403 session-required.
   *
   * `GET /v1/me/activity`
   *
   * Needs a signed-in person, and works in no company.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Needs a browser session: a token is refused it with 403 `session-required`.
   *
   * The answer holds personal data: `/events/*\/details/accountLabel`.
   */
  listMyActivity(
    input?: {
      /**
       * Which events to give: full, the 100 latest of every kind, which is also given without it, or short, the 100 latest of those that the page Kontoaktivitet lists. short leaves out each logout, and each sign-in that neither failed nor says that its device was new.
       */
      readonly list?: "short" | "full";
    },
    options?: CallOptions,
  ): Promise<AccountActivity>;

  /**
   * Read your appearance
   *
   * Gives the signed-in person's appearance values, Utseende, with Talformat among them, and whether they are the person's own. A person who has saved none gets the company style's values, which are NortFox's default until a company can set a style. The appearance is the person's own, and holds in every company.
   *
   * `GET /v1/me/appearance`
   *
   * Needs a signed-in person, and works in the company that the credential names, or in none.
   *
   * A token needs the scope `profile`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   */
  getMyAppearance(options?: CallOptions): Promise<MyAppearance>;

  /**
   * Change your appearance
   *
   * Saves the signed-in person's appearance values, every one of them, and answers them as the person's own. Each setting's value is an id of the catalogue: any other value, CSS text among them, gets 400 invalid-value at its field. singleKeyShortcuts is a boolean, and any other value gets 400 invalid-type. The values are resolved with their locks and the AA adjustment of the colours, and each contrast pair of the modes they use is checked: a pair below its minimum refuses the save with 422 contrast-too-low, with each failing pair in data.pairs, and nothing is saved. The appearance is the person's own, and holds in every company.
   *
   * `PUT /v1/me/appearance`
   *
   * Needs a signed-in person, and works in no company.
   *
   * A token needs the scope `profile`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   */
  updateMyAppearance(
    input: {
      /**
       * The style: one of shadcn's styles, which shapes every component. Lyra and Sera have no radius, and Rhea no large one.
       */
      readonly style: "vega" | "nova" | "maia" | "lyra" | "mira" | "luma" | "sera" | "rhea";
      /**
       * The base colour, which tints the neutral scale.
       */
      readonly base: "neutral" | "stone" | "zinc" | "mauve" | "olive" | "mist" | "taupe";
      /**
       * The theme colour: the base colour's own grey or one of the 17 hues. A grey of another base gives the base's own grey.
       */
      readonly accent: "neutral" | "stone" | "zinc" | "mauve" | "olive" | "mist" | "taupe" | "red" | "orange" | "amber" | "yellow" | "lime" | "green" | "emerald" | "teal" | "cyan" | "sky" | "blue" | "indigo" | "violet" | "purple" | "fuchsia" | "pink" | "rose";
      /**
       * The chart colours: five shades of the base colour's grey or of one of the 17 hues. A grey of another base gives the base's own grey.
       */
      readonly chart: "neutral" | "stone" | "zinc" | "mauve" | "olive" | "mist" | "taupe" | "red" | "orange" | "amber" | "yellow" | "lime" | "green" | "emerald" | "teal" | "cyan" | "sky" | "blue" | "indigo" | "violet" | "purple" | "fuchsia" | "pink" | "rose";
      /**
       * Ljust, Mörkt, or System, which follows the device.
       */
      readonly mode: "light" | "dark" | "system";
      /**
       * The corners: the style's own (default), none, small, medium or large.
       */
      readonly radius: "default" | "none" | "small" | "medium" | "large";
      /**
       * The menu's colour: the default or the inverted menu, solid or of glass. In dark mode an inverted menu shows as the default one.
       */
      readonly menu: "default" | "inverted" | "default-translucent" | "inverted-translucent";
      /**
       * How the menu marks its current entry. A menu of glass always has the subtle accent.
       */
      readonly menuAccent: "subtle" | "bold";
      /**
       * The body font. With one that has no tabular digits, amounts in columns show in Inter.
       */
      readonly body: "inter" | "noto-sans" | "nunito-sans" | "figtree" | "roboto" | "raleway" | "dm-sans" | "public-sans" | "outfit" | "jetbrains-mono" | "geist" | "geist-mono" | "lora" | "merriweather" | "playfair-display" | "noto-serif" | "roboto-slab" | "oxanium" | "manrope" | "space-grotesk" | "montserrat" | "ibm-plex-sans" | "source-sans-3" | "instrument-sans" | "eb-garamond" | "instrument-serif";
      /**
       * The heading font, or inherit for the body font.
       */
      readonly heading: "inherit" | "inter" | "noto-sans" | "nunito-sans" | "figtree" | "roboto" | "raleway" | "dm-sans" | "public-sans" | "outfit" | "jetbrains-mono" | "geist" | "geist-mono" | "lora" | "merriweather" | "playfair-display" | "noto-serif" | "roboto-slab" | "oxanium" | "manrope" | "space-grotesk" | "montserrat" | "ibm-plex-sans" | "source-sans-3" | "instrument-sans" | "eb-garamond" | "instrument-serif";
      /**
       * The table rows' height: compact or standard.
       */
      readonly density: "compact" | "standard";
      /**
       * Which table rows show their status's tint: none, those with a warning or an error, or every row with a status.
       */
      readonly rowTint: "off" | "action" | "all";
      /**
       * Talformat: how amounts look on screen and how the amount input reads them. browser follows the browser's languages: the first that is Swedish or English decides, and the Swedish form holds with neither. space-comma is the Swedish form, -1 234,50, and comma-point the English, -1,234.50. Files and exports keep their fixed formats.
       */
      readonly numberFormat: "browser" | "space-comma" | "comma-point";
      /**
       * Kortkommandon med en tangent: whether a shortcut of one character with no modifier, such as ?, works. true by default. Esc and the keys with Ctrl work either way. The person's own: no lock, no company layer, and the contrast check ignores it.
       */
      readonly singleKeyShortcuts: boolean;
    },
    options: WriteOptions,
  ): Promise<MyAppearance>;

  /**
   * Go back to the company style
   *
   * Återställ: deletes the signed-in person's saved appearance values, so the person gets the company style's values again, Talformat browser among them. The appearance is the person's own, and holds in every company.
   *
   * `DELETE /v1/me/appearance`
   *
   * Needs a signed-in person, and works in no company.
   *
   * A token needs the scope `profile`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   */
  resetMyAppearance(options: WriteOptions): Promise<void>;

  /**
   * List your recent companies
   *
   * Gives the three companies the signed-in person chose last, the latest first, of those where the person is still an active member. It tells of the person's other companies, so it needs a browser session: a token is refused it with 403 session-required.
   *
   * `GET /v1/me/companies/recent`
   *
   * Needs a signed-in person, and works in no company.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Needs a browser session: a token is refused it with 403 `session-required`.
   */
  listRecentCompanies(options?: CallOptions): Promise<RecentCompanies>;

  /**
   * Change your membership
   *
   * Changes the signed-in person's own membership in the company that the path names, where the person must be an active member: the work e-mail address and phone number there, and the idle logout. A field left out stays as it is. The work e-mail address is required, so it can be changed but not taken away; null takes the phone number away. Through a token, the path must name the token's own company: any other gets 422 company-not-available, as a company that does not exist does.
   *
   * `PATCH /v1/me/companies/{companyId}`
   *
   * Needs a signed-in person, and works in the company that `companyId` names, where the person must be an active member.
   *
   * A token needs the scope `companies`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   *
   * The answer holds personal data: `/workEmail`, `/workPhone`.
   */
  updateMyMembership(
    input: {
      /**
       * The company's id.
       */
      readonly companyId: string;
    } & {
      /**
       * The work e-mail address in this company. It is required, so null is refused: it can be changed but not taken away. A disconnect sends the member's new invitation to it, so its local part, before the @, is in ASCII, and no character of it has a case fold other than its lower case, such as ß, ς or ſ.
       */
      readonly workEmail?: string;
      /**
       * The work phone number in this company, or null for none.
       */
      readonly workPhone?: string | null;
      /**
       * Utloggning efter inaktivitet, in whole minutes: 15, 30, 60, 120 (2 hours, the default) or 480 (8 hours).
       */
      readonly idleTimeout?: 15 | 30 | 60 | 120 | 480;
    },
    options: WriteOptions,
  ): Promise<Membership>;

  /**
   * Leave a company
   *
   * The signed-in person leaves the company that the path names, where the person must be an active member. The membership stays, with the status left, its sessions end and its API tokens are revoked; the work contacts there are erased. Only a new invitation lets the person back. The company always keeps an active system administrator, so its last one cannot leave. Through a token, the path must name the token's own company: any other gets 422 company-not-available, as a company that does not exist does.
   *
   * `POST /v1/me/companies/{companyId}/leave`
   *
   * Needs a signed-in person, and works in the company that `companyId` names, where the person must be an active member.
   *
   * A token needs the scope `companies`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   */
  leaveCompany(
    input: {
      /**
       * The company's id.
       */
      readonly companyId: string;
    },
    options: WriteOptions,
  ): Promise<void>;

  /**
   * Confirm your new e-mail address
   *
   * Makes the new personal e-mail address that updateMe sent a code to the signed-in person's, with that code: six digits, which work for 20 minutes and once. A wrong code, a used one and one past its 20 minutes get 422 verification-failed; a change takes five codes, and each wrong one counts against the person as a wrong verification does. Only after the right code does it check that no other identity has the address, in any letter case: one that another has gets 422 email-taken. It changes login data, so it needs a browser session: a token is refused it with 403 session-required.
   *
   * `POST /v1/me/email/confirm`
   *
   * Needs a signed-in person, and works in no company.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Needs a browser session: a token is refused it with 403 `session-required`.
   *
   * Checks a code of the person's first, counted: too many attempts get 429 `too-many-attempts` with `Retry-After`.
   *
   * The answer holds personal data: `/user/name`, `/user/firstName`, `/user/lastName`, `/user/email`, `/personalIdentityNumber`, `/mobile`, `/emailChange/email`.
   */
  confirmPersonalEmail(
    input: {
      /**
       * The six digits that were sent to the new address.
       */
      readonly code: string;
    },
    options: WriteOptions,
  ): Promise<Profile>;

  /**
   * Link an OIDC account
   *
   * Links the provider's account to the signed-in person's NortFox ID, with the code and the state that the provider gave the web app's page, and the password as the verification: a new way to sign in needs the password. The state must be of a link that startOidcLink started for this provider, in this session, within its 10 minutes, and not used: any other gets 422 oidc-link-failed, and so does a code that the provider refuses. A wrong password gets 422 verification-failed, and uses nothing: the right password then links with the same code and state. An account that another NortFox ID has linked gets 422 oidc-account-taken. A link of a provider that the person has an account of linked already, the same account too, gets 422 oidc-provider-linked. The link keeps the account's e-mail address, or else its username, from the ID token or else from the provider's UserInfo, or else its subject, as its label, which never finds an account. It changes login data, so it needs a browser session: a token is refused it with 403 session-required.
   *
   * `POST /v1/me/oidc/{provider}`
   *
   * Needs a signed-in person, and works in no company.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Needs a browser session: a token is refused it with 403 `session-required`.
   *
   * Checks the person's password first, counted: too many attempts get 429 `too-many-attempts`, and a server that checks as many passwords as it can 503 `server-busy`, each with `Retry-After`.
   */
  linkOidc(
    input: {
      /**
       * The OIDC provider's id, as the install's providers file names it: google, microsoft, apple, or a provider of the install's own.
       */
      readonly provider: string;
    } & {
      /**
       * The provider's authorization code, which came back to the web app's page /me/oidc/<provider>/callback.
       */
      readonly code: string;
      /**
       * The state that came back with the code: the one in the address that startOidcLink gave.
       */
      readonly state: string;
      /**
       * The provider's issuer, when it came back with the code: a provider that names itself in its answer (RFC 9207) needs it.
       */
      readonly iss?: string;
      readonly verification: Verification;
    },
    options: WriteOptions,
  ): Promise<void>;

  /**
   * Unlink an OIDC account
   *
   * Unlinks the signed-in person's account of the provider from the NortFox ID, also of a provider that the install no longer sets up, with a verification: the password, or a BankID order for this unlink. A provider with no account linked gets 422 oidc-link-not-found. It changes login data, so it needs a browser session: a token is refused it with 403 session-required.
   *
   * `DELETE /v1/me/oidc/{provider}`
   *
   * Needs a signed-in person, and works in no company.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Needs a browser session: a token is refused it with 403 `session-required`.
   *
   * Checks the person's password first, counted: too many attempts get 429 `too-many-attempts`, and a server that checks as many passwords as it can 503 `server-busy`, each with `Retry-After`.
   */
  unlinkOidc(
    input: {
      /**
       * The OIDC provider's id, as the install's providers file names it: google, microsoft, apple, or a provider of the install's own.
       */
      readonly provider: string;
    } & {
      readonly verification: ChangeVerification;
    },
    options: WriteOptions,
  ): Promise<void>;

  /**
   * Start linking an OIDC account
   *
   * Starts linking an account of the OIDC provider to the signed-in person's NortFox ID: the answer gives the provider's address, which the browser goes to. The provider brings the browser back to the web app's page /me/oidc/<provider>/callback with a code and the state, which linkOidc takes with the password, within 10 minutes, in this session. For Google, Microsoft and a provider whose discovery document offers it, the address asks the person to pick the account. The answer gives the address once: a repeat of the request gets 409 answer-shown-once. A provider that the install does not set up gets 422 oidc-not-configured. It needs a browser session: a token is refused it with 403 session-required.
   *
   * `POST /v1/me/oidc/{provider}/start`
   *
   * Needs a signed-in person, and works in no company.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Needs a browser session: a token is refused it with 403 `session-required`.
   *
   * The answer holds a secret, which no other answer gives: `/location`. A repeat with its idempotency key gets 409 `answer-shown-once`, without the secret.
   */
  startOidcLink(
    input: {
      /**
       * The OIDC provider's id, as the install's providers file names it: google, microsoft, apple, or a provider of the install's own.
       */
      readonly provider: string;
    },
    options: WriteOptions,
  ): Promise<OidcLinkStart>;

  /**
   * Change your password
   *
   * Changes the signed-in person's password. The old password is the verification: a wrong one gets 422 verification-failed. The new one has 12 to 1024 characters. The change ends every other session of the person, and keeps the one that made it. It changes login data, so it needs a browser session: a token is refused it with 403 session-required.
   *
   * `POST /v1/me/password`
   *
   * Needs a signed-in person, and works in no company.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Needs a browser session: a token is refused it with 403 `session-required`.
   *
   * Checks the person's password first, counted: too many attempts get 429 `too-many-attempts`, and a server that checks as many passwords as it can 503 `server-busy`, each with `Retry-After`.
   */
  changePassword(
    input: {
      /**
       * The person's current password.
       */
      readonly oldPassword: string;
      /**
       * The new password: 12 to 1024 characters.
       */
      readonly newPassword: string;
    },
    options: WriteOptions,
  ): Promise<void>;

  /**
   * Add your personnummer
   *
   * Adds the signed-in person's personnummer, which a BankID sign-in needs, confirmed with the person's password. A personnummer is added once and never changed: an identity that has one gets 422 personal-identity-number-set, and a personnummer that another identity has gets 422 personal-identity-number-taken. A wrong password gets 422 verification-failed. It changes login data, so it needs a browser session: a token is refused it with 403 session-required.
   *
   * `POST /v1/me/personal-identity-number`
   *
   * Needs a signed-in person, and works in no company.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Needs a browser session: a token is refused it with 403 `session-required`.
   *
   * Checks the person's password first, counted: too many attempts get 429 `too-many-attempts`, and a server that checks as many passwords as it can 503 `server-busy`, each with `Retry-After`.
   *
   * The answer holds personal data: `/user/name`, `/user/firstName`, `/user/lastName`, `/user/email`, `/personalIdentityNumber`, `/mobile`, `/emailChange/email`.
   */
  addPersonalIdentityNumber(
    input: {
      /**
       * The personnummer, in twelve digits with a hyphen: a date from 1800 to 2099, or a coordination number's day plus 60, and a valid check digit. A number that cannot be one gets 400 bad-format.
       */
      readonly personalIdentityNumber: string;
      /**
       * The person's current password, which confirms the change.
       */
      readonly password: string;
    },
    options: WriteOptions,
  ): Promise<Profile>;

  /**
   * Make a recovery code
   *
   * Återställning: makes a recovery code for the signed-in person, and gives it once: no answer gives it again, and a repeat of the request gets 409 answer-shown-once. With it the person changes the e-mail address or the mobile number while signed out, with useRecoveryCode. It needs a verification. Only an identity without a personnummer makes one: an identity that has one gets 422 personal-identity-number-set. A new code takes the place of the old one, which works no more. It changes login data, so it needs a browser session: a token is refused it with 403 session-required.
   *
   * `POST /v1/me/recovery-code`
   *
   * Needs a signed-in person, and works in no company.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Needs a browser session: a token is refused it with 403 `session-required`.
   *
   * Checks the person's password first, counted: too many attempts get 429 `too-many-attempts`, and a server that checks as many passwords as it can 503 `server-busy`, each with `Retry-After`.
   *
   * The answer holds a secret, which no other answer gives: `/code`. A repeat with its idempotency key gets 409 `answer-shown-once`, without the secret.
   */
  createRecoveryCode(
    input: {
      readonly verification: Verification;
    },
    options: WriteOptions,
  ): Promise<RecoveryCode>;

  /**
   * Make a new TOTP secret
   *
   * Makes a new TOTP secret for the signed-in person, and gives it as an otpauth URI, once: no answer gives it again, and a repeat of the request gets 409 answer-shown-once. It needs a verification. The new secret waits for confirmTotp, and the old one stays the person's until then. A new enrolment takes the place of one that waits. It changes login data, so it needs a browser session: a token is refused it with 403 session-required.
   *
   * `POST /v1/me/totp`
   *
   * Needs a signed-in person, and works in no company.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Needs a browser session: a token is refused it with 403 `session-required`.
   *
   * Checks the person's password first, counted: too many attempts get 429 `too-many-attempts`, and a server that checks as many passwords as it can 503 `server-busy`, each with `Retry-After`.
   *
   * The answer holds a secret, which no other answer gives: `/otpauthUri`. A repeat with its idempotency key gets 409 `answer-shown-once`, without the secret.
   */
  enrolTotp(
    input: {
      readonly verification: Verification;
    },
    options: WriteOptions,
  ): Promise<TotpEnrolment>;

  /**
   * Confirm your new TOTP secret
   *
   * Makes the TOTP secret that enrolTotp made the signed-in person's, with a code of it: from then on the old secret's codes are refused. A code works once. A wrong code, or one when no secret waits, gets 422 verification-failed, and counts against the person as a wrong verification does. The change ends every other session of the person, and keeps the one that made it. It changes login data, so it needs a browser session: a token is refused it with 403 session-required.
   *
   * `POST /v1/me/totp/confirm`
   *
   * Needs a signed-in person, and works in no company.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Needs a browser session: a token is refused it with 403 `session-required`.
   *
   * Checks a code of the person's first, counted: too many attempts get 429 `too-many-attempts` with `Retry-After`.
   */
  confirmTotp(
    input: {
      /**
       * The six digits of the authenticator app, of the new secret.
       */
      readonly code: string;
    },
    options: WriteOptions,
  ): Promise<void>;

  /**
   * Change your two-step choice
   *
   * Changes how often a password sign-in of the signed-in person asks for a TOTP code: new_device_90_days, on each new device and every 90 days on a known one, or every_login. It needs a verification. The change ends every other session of the person, and keeps the one that made it. It changes login data, so it needs a browser session: a token is refused it with 403 session-required.
   *
   * `PUT /v1/me/two-step`
   *
   * Needs a signed-in person, and works in no company.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Needs a browser session: a token is refused it with 403 `session-required`.
   *
   * Checks the person's password first, counted: too many attempts get 429 `too-many-attempts`, and a server that checks as many passwords as it can 503 `server-busy`, each with `Retry-After`.
   */
  updateTwoStep(
    input: {
      /**
       * How often a password sign-in asks for a TOTP code: new_device_90_days on each new device and every 90 days on a known one, or every_login.
       */
      readonly twoStep: "new_device_90_days" | "every_login";
      readonly verification: Verification;
    },
    options: WriteOptions,
  ): Promise<void>;

  /**
   * Start a BankID verification
   *
   * Starts a BankID order for the signed-in person's personnummer, which approves one change of login data: operation names it, and change holds the body it will send, without its verification. It works only in a session from a BankID login: any other session gets 422 bankid-login-required, and the password is its verification. BankID approves only what gives out no other way to sign in: updateMe's name and mobile number, unlinkOidc and deleteMe. A new personal e-mail address, enrolTotp, updateTwoStep, createRecoveryCode and linkOidc get 422 password-verification-required. kind says how the person uses the BankID app: other-device gives qrData, and this-device gives autoStartToken and a return URL with a nonce, to returnPath on the install's origin, or to /me. The order is bound to this session: no other session finds, collects or uses it. The answer gives the order's id once, and collectBankIdVerification follows. BankID's order for the personnummer that is already in progress gets 422 bankid-already-in-progress, BankID's failure 502 bankid-failed, and BankID's maintenance 503 bankid-unavailable with Retry-After. With no BankID provider set up for the install, it gets 422 bankid-not-configured. It changes login data, so it needs a browser session: a token is refused it with 403 session-required.
   *
   * `POST /v1/me/verifications/bankid`
   *
   * Needs a signed-in person, and works in no company.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Needs a browser session: a token is refused it with 403 `session-required`.
   *
   * Asks BankID: its failure gets 502 `bankid-failed`, and its maintenance 503 `bankid-unavailable` with `Retry-After`.
   *
   * The answer holds a secret, which no other answer gives: `/orderId`, `/autoStartToken`, `/qrData`. A repeat with its idempotency key gets 409 `answer-shown-once`, without the secret.
   */
  startBankIdVerification(
    input: {
      /**
       * The change of login data the order is for, by its operation's id.
       */
      readonly operation: "updateMe" | "enrolTotp" | "updateTwoStep" | "createRecoveryCode" | "deleteMe" | "linkOidc" | "unlinkOidc";
      readonly change: VerifiedChangeBody;
      /**
       * How the person uses the BankID app. other-device: the app on another device scans the QR code, from qrData. this-device: the app on this device, which autoStartToken opens; when the person is done, the app opens the return URL, which carries the order's nonce.
       */
      readonly kind: "other-device" | "this-device";
      /**
       * Only for this-device: the path, with its query, of the page that starts the order. The BankID app opens it on the install's origin when the person is done, so the app most likely returns to that tab. It starts with one /, and has no // at its start, no backslash, no # and no control character. The whole return URL, the install's origin, the path and #nonce= with the nonce, stays within BankID's 512 characters: a longer one gets 400 at /returnPath. Without it the path is /login for a sign-in and /me for a verification.
       */
      readonly returnPath?: string;
    },
    options: WriteOptions,
  ): Promise<BankIdOrder>;

  /**
   * Cancel a BankID verification
   *
   * Cancels the signed-in person's BankID verification, in the session that started it, as the person's Avbryt or Esc does: a pending order fails here and then at BankID, and an order that BankID has signed while its nonce has not come fails here alone, keeping no personnummer. An order that has failed or is complete answers the same, and nothing changes. BankID's error on its cancel is reported, and the order fails all the same. A new startBankIdVerification in the same session cancels its earlier orders the same way. An order that is unknown, used, past its 10 minutes, another person's or another session's gets 422 verification-failed. It takes no idempotency key: a cancel that is sent again answers the same. With no BankID provider set up for the install, it gets 422 bankid-not-configured. It changes login data, so it needs a browser session: a token is refused it with 403 session-required.
   *
   * `POST /v1/me/verifications/bankid/{orderId}/cancel`
   *
   * Needs a signed-in person, and works in no company.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Needs a browser session: a token is refused it with 403 `session-required`.
   *
   * Takes no idempotency key: a call that is sent again runs again.
   */
  cancelBankIdVerification(
    input: {
      /**
       * The order's id, which startBankIdVerification gave.
       */
      readonly orderId: string;
    },
    options?: CallOptions,
  ): Promise<void>;

  /**
   * Collect a BankID verification
   *
   * Gives where the signed-in person's BankID verification stands, in the session that started it: pending, with BankID's hint code and, for other-device, the QR data of this second; failed, with BankID's failed code, at every later collect of the failed order too, or with none when NortFox failed the order; or complete, once the person's own personnummer signed. The server asks BankID at most once every two seconds per order, as BankID asks, and the start counts as the first ask: a collect in between answers from the order as it is, with the hint code it kept. An order for this device completes only with its nonce in the body: until it comes, an order that BankID has completed answers pending, with no hint code. A nonce that is not the order's, and a device that BankID saw at another address than the order's public start address of the same family, fail the order with 422 verification-failed. A signature by another personnummer fails the order, with no hint code. An order that is unknown, used, past its 10 minutes, another person's or another session's gets 422 verification-failed. While BankID is down for maintenance a collect answers pending, with the kept hint code; BankID's failure, and its third maintenance answer in a row, fail the order with 502 bankid-failed. It takes no idempotency key: a collect that is sent again runs again, and answers the order as it is. With no BankID provider set up for the install, it gets 422 bankid-not-configured. It changes login data, so it needs a browser session: a token is refused it with 403 session-required.
   *
   * `POST /v1/me/verifications/bankid/{orderId}/collect`
   *
   * Needs a signed-in person, and works in no company.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Needs a browser session: a token is refused it with 403 `session-required`.
   *
   * Asks BankID: its failure, and its third maintenance answer in a row, fail the order with 502 `bankid-failed`.
   *
   * Takes no idempotency key: a call that is sent again runs again.
   *
   * The answer holds a secret, which no other answer gives: `/qrData`.
   */
  collectBankIdVerification(
    input: {
      /**
       * The order's id, which startBankIdVerification gave.
       */
      readonly orderId: string;
    } & {
      /**
       * Only for this-device, once the BankID app has opened the return URL: the nonce from its fragment, #nonce=<nonce>. Send it with every collect from then on, and {} before it comes. A nonce that is not the order's fails the order. Until it comes, an order that BankID has completed answers pending, with nothing about the person.
       */
      readonly nonce?: string;
    },
    options?: CallOptions,
  ): Promise<BankIdVerificationStatus>;

  /**
   * Read an authorization request
   *
   * Gives the authorization request of an MCP client or a compatible client, in the browser that started it: the client's name, the host of its redirect URI, the scopes it asks for, and the companies where the signed-in person is an active member. A request that is unknown, approved or denied already, past its 10 minutes, or started in another browser, whose login cookie this request does not carry, gets one answer, 422 authorization-request-invalid.
   *
   * `GET /v1/oauth/requests/{requestId}`
   *
   * Needs a signed-in person, and works in no company.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Serves the browser's session: its MCP tool refuses every call.
   */
  getAuthorizationRequest(
    input: {
      /**
       * The authorization request's id, from the query of the web app's page /oauth/authorize: nfq_ and 43 characters for an MCP client's request, and nfw_ and 43 for a compatible client's.
       */
      readonly requestId: string;
    },
    options?: CallOptions,
  ): Promise<AuthorizationRequest>;

  /**
   * Approve an authorization request
   *
   * Approves a client's authorization request, in the browser that started it, once: the signed-in person gives the client a consent in the company that companyId names, where the person must be an active member. An MCP client's gets the scopes given, which must be among those asked, or 422 scope-not-requested; a compatible client's gets the scopes as asked, so every one of them must be given, and no other, or 422 scopes-as-asked. The person's live consent for the same client and company is revoked: an MCP client's tokens are then refused from the next request. A compatible client's request for its service account (serviceAccount in getAuthorizationRequest) gives the account's consent in place of the person's, and makes the account the first time. Only a system administrator of the company, who holds clients:admin, may approve one: for anyone else the redirect holds error=access_denied and error_description=Missing system administrator, nothing is made, and the request is used. The company's behandlingshistorik gets the consent and the sign-in, with the client's name as the application. The answer is the redirect back to the client with the code, which works once for 10 minutes, and is shown once. A compatible client that asks, for the person's own login, for a scope whose operations the person may call none of in the company gets no consent and no code: the redirect holds error=access_denied and error_description=Not licensed for requested scope, and the request is used. Any other company, also one that does not exist, gets 422 company-not-available. A session from a BankID login gets 422 bankid-session-not-allowed, and nothing changes. A request that is unknown, approved or denied already, past its 10 minutes, or started in another browser, whose login cookie this request does not carry, gets one answer, 422 authorization-request-invalid.
   *
   * `POST /v1/oauth/requests/{requestId}/approve`
   *
   * Needs a signed-in person, and works in the company that `companyId` names, where the person must be an active member.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Serves the browser's session: its MCP tool refuses every call.
   *
   * The answer holds a secret, which no other answer gives: `/redirectTo`. A repeat with its idempotency key gets 409 `answer-shown-once`, without the secret.
   */
  approveAuthorizationRequest(
    input: {
      /**
       * The authorization request's id, from the query of the web app's page /oauth/authorize: nfq_ and 43 characters for an MCP client's request, and nfw_ and 43 for a compatible client's.
       */
      readonly requestId: string;
    } & {
      /**
       * The id of the company the client works in: one where the person is an active member.
       */
      readonly companyId: string;
      /**
       * The scopes the person approves. For an MCP client: one or more of those the request asks for, each kept once, in the order of the list of scopes. For a compatible client: exactly those it asks for, each once, in any order; the consent keeps the order it asked in.
       */
      readonly scopes: readonly ConsentScope[];
    },
    options: WriteOptions,
  ): Promise<AuthorizationRedirect>;

  /**
   * Deny an authorization request
   *
   * Denies the authorization request of an MCP client or a compatible client, in the browser that started it, once. The answer is the redirect back to the client with error=access_denied, which is shown once, since it holds the client's state. A request that is unknown, approved or denied already, past its 10 minutes, or started in another browser, whose login cookie this request does not carry, gets one answer, 422 authorization-request-invalid.
   *
   * `POST /v1/oauth/requests/{requestId}/deny`
   *
   * Needs a signed-in person, and works in no company.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Serves the browser's session: its MCP tool refuses every call.
   *
   * The answer holds a secret, which no other answer gives: `/redirectTo`. A repeat with its idempotency key gets 409 `answer-shown-once`, without the secret.
   */
  denyAuthorizationRequest(
    input: {
      /**
       * The authorization request's id, from the query of the web app's page /oauth/authorize: nfq_ and 43 characters for an MCP client's request, and nfw_ and 43 for a compatible client's.
       */
      readonly requestId: string;
    },
    options: WriteOptions,
  ): Promise<AuthorizationRedirect>;

  /**
   * Get the operator's links
   *
   * Gives the addresses of the privacy notice and the terms of the operator, whoever runs the install, each left out when the install has not set it. NortFox holds only the addresses, and never opens them. It reads no data. Anyone may call it, also before sign-in.
   *
   * `GET /v1/operator-links`
   *
   * Needs no permission: it reads no data.
   */
  getOperatorLinks(options?: CallOptions): Promise<OperatorLinks>;

  /**
   * List the permissions
   *
   * Gives the permission catalogue as the install holds it: the plan's six roles, the programs with each one's set and what Full behörighet holds, the groups, and every permission, each in the catalogue's order, with its view and manual-only marks.
   *
   * `GET /v1/permissions`
   *
   * Needs a signed-in person, and works in no company.
   *
   * A token needs the scope `users`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   */
  listPermissions(options?: CallOptions): Promise<PermissionCatalogue>;

  /**
   * Read the session
   *
   * Gives the browser's session: the person it signed in, its sign-in method, the company it works in once one is chosen, and the idle time in force for it.
   *
   * `GET /v1/session`
   *
   * Needs a signed-in person, and works in the company that the credential names, or in none.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Serves the browser's session: its MCP tool refuses every call.
   *
   * The answer holds personal data: `/user/name`, `/user/firstName`, `/user/lastName`, `/user/email`.
   */
  getSession(options?: CallOptions): Promise<Session>;

  /**
   * Choose the company
   *
   * Makes the browser's session work in the company that companyId names, where the person must be an active member, without a new sign-in. Any other company, also one that does not exist, gets the same refusal. The session takes the person's permissions there as they are now, and the company's behandlingshistorik gets the sign-in.
   *
   * `POST /v1/session/company`
   *
   * Needs a signed-in person, and works in the company that `companyId` names, where the person must be an active member.
   *
   * Credential: the cookie `__Host-nortfox-session`.
   *
   * Serves the browser's session: its MCP tool refuses every call.
   *
   * The answer holds personal data: `/user/name`, `/user/firstName`, `/user/lastName`, `/user/email`.
   */
  selectCompany(
    input: {
      /**
       * The id of the company to work in.
       */
      readonly companyId: string;
    },
    options: WriteOptions,
  ): Promise<Session>;

  /**
   * Make the first identity
   *
   * Makes the install's first identity from its setup link, with a first name, a last name, an e-mail address and a password of 12 to 1024 characters. The link works once, for 28 days, on an install with no identity, and a newer link stops it. A link that the setup command made while the install's only identity never confirmed its TOTP secret replaces that identity instead. The answer gives the new TOTP secret, and no answer gives it again. It sets no session: the person signs in next, with the password and a code.
   *
   * `POST /v1/setup/{token}`
   *
   * Needs no actor: anyone may call it, before signing in.
   *
   * Serves the browser's session: its MCP tool refuses every call.
   *
   * The answer holds personal data: `/user/name`, `/user/firstName`, `/user/lastName`, `/user/email`.
   *
   * The answer holds a secret, which no other answer gives: `/totpEnrolment/otpauthUri`.
   */
  completeSetup(
    input: {
      /**
       * The setup link's token, which the install's setup command printed.
       */
      readonly token: string;
    } & {
      /**
       * The person's first name, on one line, with no space first or last.
       */
      readonly firstName: string;
      /**
       * The person's last name, on one line, with no space first or last.
       */
      readonly lastName: string;
      /**
       * The person's personal e-mail address, one mailbox. No character of it has a case fold other than its lower case, such as ß, ς or ſ. Its local part may be in Unicode.
       */
      readonly email: string;
      /**
       * The password: 12 to 1024 characters.
       */
      readonly password: string;
    },
    options?: CallOptions,
  ): Promise<SetupResult>;

  /**
   * List the users
   *
   * Lists the company's invited, active and inactive members, in the order they were added, each with the person's name, the status, the admin level, the idle logout, the work contacts and the programs. A program administrator sees only the programs they administer.
   *
   * `GET /v1/users`
   *
   * Needs the permission `users:read`, in the company that the credential names.
   *
   * A token needs the scope `users`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   *
   * The answer holds personal data: `/items/*\/name`, `/items/*\/workEmail`, `/items/*\/workPhone`.
   */
  listUsers(
    input?: {
      /**
       * How many items a page holds: from 1 to 500. Any other whole number gives 100.
       */
      readonly limit?: number;
      /**
       * Where the page starts: the nextCursor of the page before. Leave it out for the first page.
       */
      readonly cursor?: string;
    },
    options?: CallOptions,
  ): Promise<{
  /**
   * The items of this page, in the list's order.
   */
  readonly items: readonly Member[];
  /**
   * Where the next page starts. It is absent on the last page.
   */
  readonly nextCursor?: string;
  /**
   * How many items the whole list holds.
   */
  readonly total: number;
}>;

  /**
   * Invite a user
   *
   * Lägg till användare: makes an invited member of the company, with a first name, a last name and an e-mail address, and sends the invitation to that address. The mail holds a link that works once, for 14 days, and stops the link of the member's earlier invitation. With no mail set up for the install, the call gets 422 mail-not-configured, and nothing changes. An address that a member of the company has, or that an open invitation of the company goes to, gets 422 already-member.
   *
   * `POST /v1/users`
   *
   * Needs the permission `users:admin`, in the company that the credential names.
   *
   * A token needs the scope `users`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   *
   * The answer holds personal data: `/name`, `/workEmail`, `/workPhone`.
   */
  inviteUser(
    input: {
      /**
       * Förnamn: the invited person's first name, on one line, with no space first or last.
       */
      readonly firstName: string;
      /**
       * Efternamn: the invited person's last name, on one line, with no space first or last.
       */
      readonly lastName: string;
      /**
       * E-postadress: where the invitation goes, one mailbox. A new identity that accepts takes it as its e-mail address, and the member takes it as the work e-mail address. Its local part, before the @, is in ASCII, and no character of it has a case fold other than its lower case, such as ß, ς or ſ.
       */
      readonly email: string;
    },
    options: WriteOptions,
  ): Promise<Member>;

  /**
   * Read a user
   *
   * Gives one invited, active or inactive member of the company, as listUsers gives it. Any other id, also one of a removed or a left member, gets 422 user-not-found.
   *
   * `GET /v1/users/{memberId}`
   *
   * Needs the permission `users:read`, in the company that the credential names.
   *
   * A token needs the scope `users`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   *
   * The answer holds personal data: `/name`, `/workEmail`, `/workPhone`.
   */
  getUser(
    input: {
      /**
       * The member's id: the membership's id, Membership.id.
       */
      readonly memberId: string;
    },
    options?: CallOptions,
  ): Promise<Member>;

  /**
   * Remove a user
   *
   * Ta bort användaren: removes a member of the company, never yourself. The membership stays, with the status removed, its sessions end and its API tokens are revoked. The member's work contacts are erased. The company always keeps an active system administrator.
   *
   * `DELETE /v1/users/{memberId}`
   *
   * Needs the permission `users:admin`, in the company that the credential names.
   *
   * A token needs the scope `users`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   */
  removeUser(
    input: {
      /**
       * The member's id: the membership's id, Membership.id.
       */
      readonly memberId: string;
    },
    options: WriteOptions,
  ): Promise<void>;

  /**
   * Change a user
   *
   * Changes a member of the company: Aktiv användare, the system administrator's level, the programs the member administers, the idle logout and the work contacts. A field left out stays as it is. adminLevel admin makes the member a system administrator, and null makes them no longer one; only creating a company gives the owner's level, which admin keeps. The work e-mail address is required, so null is refused for it. The company always keeps an active system administrator.
   *
   * `PATCH /v1/users/{memberId}`
   *
   * Needs the permission `users:admin`, in the company that the credential names.
   *
   * A token needs the scope `users`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   *
   * The answer holds personal data: `/name`, `/workEmail`, `/workPhone`.
   */
  updateUser(
    input: {
      /**
       * The member's id: the membership's id, Membership.id.
       */
      readonly memberId: string;
    } & {
      /**
       * Aktiv användare: true lets the member work in the company, false stops it, and keeps their rights. An invited member has not accepted yet, and takes neither.
       */
      readonly active?: boolean;
      /**
       * admin makes the member a system administrator, or keeps the level of one; null makes them no longer one. Only creating a company gives the owner's level.
       */
      readonly adminLevel?: "admin" | null;
      /**
       * Every program the member administers, Programadministratör: the list replaces the one there was.
       */
      readonly programsAdministered?: readonly ProgramAdmin[];
      /**
       * Utloggning efter inaktivitet, in whole minutes: 15, 30, 60, 120 (2 hours, the default) or 480 (8 hours).
       */
      readonly idleTimeout?: 15 | 30 | 60 | 120 | 480;
      /**
       * The work e-mail address in this company. It is required, so null is refused: it can be changed but not taken away. A disconnect sends the member's new invitation to it, so its local part, before the @, is in ASCII, and no character of it has a case fold other than its lower case, such as ß, ς or ſ.
       */
      readonly workEmail?: string;
      /**
       * The work phone number in this company, or null for none.
       */
      readonly workPhone?: string | null;
    },
    options: WriteOptions,
  ): Promise<Member>;

  /**
   * Disconnect a user's identity
   *
   * Takes the identity from an active or inactive member, so it no longer reaches the company, and sends the member a new invitation, to the person's name and the member's work e-mail address: a new or an existing identity may accept it. The member keeps the admin level and the programs, and is invited again; their sessions end, their API tokens are revoked, and their work contacts are erased. The mail holds a link that works once, for 14 days, and stops the link of the member's earlier invitation. With no mail set up for the install, the call gets 422 mail-not-configured, and nothing changes. An invited member gets 422 user-invited. A member whose work e-mail address is not one that NortFox mails, one mailbox with its local part, before the @, in ASCII, gets 422 work-email-not-mailable: set another work e-mail first. The company always keeps an active system administrator.
   *
   * `POST /v1/users/{memberId}/disconnect`
   *
   * Needs the permission `users:admin`, in the company that the credential names.
   *
   * A token needs the scope `users`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   *
   * The answer holds personal data: `/name`, `/workEmail`, `/workPhone`.
   */
  disconnectUserIdentity(
    input: {
      /**
       * The member's id: the membership's id, Membership.id.
       */
      readonly memberId: string;
    },
    options: WriteOptions,
  ): Promise<Member>;

  /**
   * Send a new invitation
   *
   * Skicka en ny inbjudan: sends an invited member a new invitation, to the name of their latest one, and to the work e-mail address that updateUser gave them, or else to the address of their latest one. The mail holds a link that works once, for 14 days, and stops the link of the member's earlier invitation. With no mail set up for the install, the call gets 422 mail-not-configured, and nothing changes. A member who is not invited gets 422 user-not-invited.
   *
   * `POST /v1/users/{memberId}/invitation`
   *
   * Needs the permission `users:admin`, in the company that the credential names.
   *
   * A token needs the scope `users`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   */
  resendInvitation(
    input: {
      /**
       * The member's id: the membership's id, Membership.id.
       */
      readonly memberId: string;
    },
    options: WriteOptions,
  ): Promise<void>;

  /**
   * Grant a program
   *
   * Tilldela program: grants the program to a member, with Full behörighet (full: true), or with a list of its rights. For a member who holds the program, the list replaces the grant's, which keeps its time and its end; a grant that has ended is granted again. A program administrator grants only the programs they administer.
   *
   * `PUT /v1/users/{memberId}/programs/{program}`
   *
   * Needs the permission `programs:grant`, in the company that the credential names.
   *
   * A token needs the scope `users`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   */
  assignProgram(
    input: {
      /**
       * The member's id: the membership's id, Membership.id.
       */
      readonly memberId: string;
      /**
       * The program: bookkeeping, approval-read, read or auditor.
       */
      readonly program: "bookkeeping" | "approval-read" | "read" | "auditor";
    } & {
      /**
       * Full behörighet: every right of the program's Full behörighet.
       */
      readonly full?: true;
      /**
       * The rights the grant holds: the program's own, its Rapporter and its Register/Övrigt rights, as the catalogue's keys.
       */
      readonly permissions?: readonly PermissionKey[];
    },
    options: WriteOptions,
  ): Promise<ProgramGrant>;

  /**
   * Remove a program
   *
   * Ta bort program: takes the program's grant from a member. A program administrator removes only the programs they administer.
   *
   * `DELETE /v1/users/{memberId}/programs/{program}`
   *
   * Needs the permission `programs:grant`, in the company that the credential names.
   *
   * A token needs the scope `users`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   */
  removeProgram(
    input: {
      /**
       * The member's id: the membership's id, Membership.id.
       */
      readonly memberId: string;
      /**
       * The program: bookkeeping, approval-read, read or auditor.
       */
      readonly program: "bookkeeping" | "approval-read" | "read" | "auditor";
    },
    options: WriteOptions,
  ): Promise<void>;

  /**
   * Move a program
   *
   * Flytta program: gives a member's grant of the program to another member, who must not hold the program, and takes it from the first. The grant keeps its time and its end. With permissions, it is narrowed first: the list holds only rights the grant holds. A program administrator moves only the programs they administer.
   *
   * `POST /v1/users/{memberId}/programs/{program}/move`
   *
   * Needs the permission `programs:grant`, in the company that the credential names.
   *
   * A token needs the scope `users`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   */
  moveProgram(
    input: {
      /**
       * The member's id: the membership's id, Membership.id.
       */
      readonly memberId: string;
      /**
       * The program: bookkeeping, approval-read, read or auditor.
       */
      readonly program: "bookkeeping" | "approval-read" | "read" | "auditor";
    } & {
      /**
       * The member who gets the grant, by the membership's id.
       */
      readonly targetMemberId: string;
      /**
       * The rights the grant holds: the program's own, its Rapporter and its Register/Övrigt rights, as the catalogue's keys.
       */
      readonly permissions?: readonly PermissionKey[];
    },
    options: WriteOptions,
  ): Promise<ProgramGrant>;

  /**
   * Change a user's rights
   *
   * Anpassa Rapporter and Anpassa Register/Övrigt: sets a member's Rapporter and Register/Övrigt rights, the whole list. Each of the member's grants holds those its program covers, and keeps its own rights. A right that no grant of the member covers is refused. A program administrator sets them only in the grants of the programs they administer.
   *
   * `PUT /v1/users/{memberId}/rights`
   *
   * Needs the permission `programs:grant`, in the company that the credential names.
   *
   * A token needs the scope `users`.
   *
   * Credential: the cookie `__Host-nortfox-session`, or a bearer token in `Authorization`, which the option `token` sends.
   */
  updateUserRights(
    input: {
      /**
       * The member's id: the membership's id, Membership.id.
       */
      readonly memberId: string;
    } & {
      /**
       * Every Rapporter and Register/Övrigt right the member is to hold, as the catalogue's keys. A right of a program's own is refused.
       */
      readonly permissions: readonly RightKey[];
    },
    options: WriteOptions,
  ): Promise<UserRights>;
}

export function createOperations(send: Send): Operations {
  return {
    listApiTokens: async (input, options) => (await send({ method: "GET", path: "/v1/api-tokens", query: ["limit", "cursor"] }, input, options)) as {
  /**
   * The items of this page, in the list's order.
   */
  readonly items: readonly ApiToken[];
  /**
   * Where the next page starts. It is absent on the last page.
   */
  readonly nextCursor?: string;
  /**
   * How many items the whole list holds.
   */
  readonly total: number;
},
    createApiToken: async (input, options) => (await send({ method: "POST", path: "/v1/api-tokens", body: true, key: true }, input, options)) as NewApiToken,
    revokeApiToken: async (input, options) => { await send({ method: "DELETE", path: "/v1/api-tokens/{tokenId}", params: ["tokenId"], key: true, answer: "none" }, input, options); },
    getAppearanceCatalogue: async (options) => (await send({ method: "GET", path: "/v1/appearance/catalogue" }, undefined, options)) as AppearanceCatalogue,
    startBankIdLogin: async (input, options) => (await send({ method: "POST", path: "/v1/auth/bankid", body: true }, input, options)) as BankIdOrder,
    cancelBankIdLogin: async (input, options) => { await send({ method: "POST", path: "/v1/auth/bankid/{orderId}/cancel", params: ["orderId"], answer: "none" }, input, options); },
    collectBankIdLogin: async (input, options) => (await send({ method: "POST", path: "/v1/auth/bankid/{orderId}/collect", params: ["orderId"], body: true }, input, options)) as BankIdLoginStatus,
    confirmBankIdLogin: async (input, options) => { await send({ method: "POST", path: "/v1/auth/bankid/{orderId}/confirm", params: ["orderId"], body: true, answer: "none" }, input, options); },
    logout: async (options) => { await send({ method: "POST", path: "/v1/auth/logout", key: true, answer: "none" }, undefined, options); },
    getLoginMethods: async (options) => (await send({ method: "GET", path: "/v1/auth/methods" }, undefined, options)) as LoginMethods,
    completeOidcLogin: async (input, options) => (await send({ method: "GET", path: "/v1/auth/oidc/{provider}/callback", params: ["provider"], query: ["code", "state", "iss", "error"], answer: "redirect" }, input, options)) as Redirect,
    startOidcLogin: async (input, options) => (await send({ method: "GET", path: "/v1/auth/oidc/{provider}/start", params: ["provider"], query: ["authorizationRequestId"], answer: "redirect" }, input, options)) as Redirect,
    loginWithPassword: async (input, options) => (await send({ method: "POST", path: "/v1/auth/password", body: true }, input, options)) as PasswordSignIn,
    requestPasswordReset: async (input, options) => { await send({ method: "POST", path: "/v1/auth/password/forgot", body: true, answer: "none" }, input, options); },
    resetPassword: async (input, options) => { await send({ method: "POST", path: "/v1/auth/password/reset", body: true, answer: "none" }, input, options); },
    useRecoveryCode: async (input, options) => { await send({ method: "POST", path: "/v1/auth/recovery", body: true, answer: "none" }, input, options); },
    verifyTotp: async (input, options) => { await send({ method: "POST", path: "/v1/auth/totp", body: true, answer: "none" }, input, options); },
    listClients: async (input, options) => (await send({ method: "GET", path: "/v1/clients", query: ["limit", "cursor"] }, input, options)) as {
  /**
   * The items of this page, in the list's order.
   */
  readonly items: readonly Client[];
  /**
   * Where the next page starts. It is absent on the last page.
   */
  readonly nextCursor?: string;
  /**
   * How many items the whole list holds.
   */
  readonly total: number;
},
    createClient: async (input, options) => (await send({ method: "POST", path: "/v1/clients", body: true, key: true }, input, options)) as NewClient,
    getClient: async (input, options) => (await send({ method: "GET", path: "/v1/clients/{clientId}", params: ["clientId"] }, input, options)) as Client,
    deleteClient: async (input, options) => { await send({ method: "DELETE", path: "/v1/clients/{clientId}", params: ["clientId"], key: true, answer: "none" }, input, options); },
    updateClient: async (input, options) => (await send({ method: "PATCH", path: "/v1/clients/{clientId}", params: ["clientId"], body: true, key: true }, input, options)) as Client,
    rotateClientSecret: async (input, options) => (await send({ method: "POST", path: "/v1/clients/{clientId}/secret", params: ["clientId"], key: true }, input, options)) as NewClient,
    listCompanies: async (input, options) => (await send({ method: "GET", path: "/v1/companies", query: ["query", "limit", "cursor"] }, input, options)) as {
  /**
   * The items of this page, in the list's order.
   */
  readonly items: readonly CompanyChoice[];
  /**
   * Where the next page starts. It is absent on the last page.
   */
  readonly nextCursor?: string;
  /**
   * How many items the whole list holds.
   */
  readonly total: number;
},
    createCompany: async (input, options) => (await send({ method: "POST", path: "/v1/companies", body: true, key: true }, input, options)) as Company,
    getCompany: async (options) => (await send({ method: "GET", path: "/v1/company" }, undefined, options)) as Company,
    updateCompany: async (input, options) => (await send({ method: "PATCH", path: "/v1/company", body: true, key: true }, input, options)) as Company,
    listConsents: async (input, options) => (await send({ method: "GET", path: "/v1/consents", query: ["limit", "cursor"] }, input, options)) as {
  /**
   * The items of this page, in the list's order.
   */
  readonly items: readonly Consent[];
  /**
   * Where the next page starts. It is absent on the last page.
   */
  readonly nextCursor?: string;
  /**
   * How many items the whole list holds.
   */
  readonly total: number;
},
    revokeConsent: async (input, options) => { await send({ method: "DELETE", path: "/v1/consents/{consentId}", params: ["consentId"], key: true, answer: "none" }, input, options); },
    getHealth: async (options) => (await send({ method: "GET", path: "/v1/health" }, undefined, options)) as Health,
    getInvitation: async (input, options) => (await send({ method: "GET", path: "/v1/invitations/{token}", params: ["token"] }, input, options)) as Invitation,
    acceptInvitation: async (input, options) => (await send({ method: "POST", path: "/v1/invitations/{token}/accept", params: ["token"], body: true }, input, options)) as InvitationAcceptance,
    getMe: async (options) => (await send({ method: "GET", path: "/v1/me" }, undefined, options)) as Me,
    deleteMe: async (input, options) => { await send({ method: "DELETE", path: "/v1/me", body: true, key: true, answer: "none" }, input, options); },
    updateMe: async (input, options) => (await send({ method: "PATCH", path: "/v1/me", body: true, key: true }, input, options)) as Profile,
    listMyActivity: async (input, options) => (await send({ method: "GET", path: "/v1/me/activity", query: ["list"] }, input, options)) as AccountActivity,
    getMyAppearance: async (options) => (await send({ method: "GET", path: "/v1/me/appearance" }, undefined, options)) as MyAppearance,
    updateMyAppearance: async (input, options) => (await send({ method: "PUT", path: "/v1/me/appearance", body: true, key: true }, input, options)) as MyAppearance,
    resetMyAppearance: async (options) => { await send({ method: "DELETE", path: "/v1/me/appearance", key: true, answer: "none" }, undefined, options); },
    listRecentCompanies: async (options) => (await send({ method: "GET", path: "/v1/me/companies/recent" }, undefined, options)) as RecentCompanies,
    updateMyMembership: async (input, options) => (await send({ method: "PATCH", path: "/v1/me/companies/{companyId}", params: ["companyId"], body: true, key: true }, input, options)) as Membership,
    leaveCompany: async (input, options) => { await send({ method: "POST", path: "/v1/me/companies/{companyId}/leave", params: ["companyId"], key: true, answer: "none" }, input, options); },
    confirmPersonalEmail: async (input, options) => (await send({ method: "POST", path: "/v1/me/email/confirm", body: true, key: true }, input, options)) as Profile,
    linkOidc: async (input, options) => { await send({ method: "POST", path: "/v1/me/oidc/{provider}", params: ["provider"], body: true, key: true, answer: "none" }, input, options); },
    unlinkOidc: async (input, options) => { await send({ method: "DELETE", path: "/v1/me/oidc/{provider}", params: ["provider"], body: true, key: true, answer: "none" }, input, options); },
    startOidcLink: async (input, options) => (await send({ method: "POST", path: "/v1/me/oidc/{provider}/start", params: ["provider"], key: true }, input, options)) as OidcLinkStart,
    changePassword: async (input, options) => { await send({ method: "POST", path: "/v1/me/password", body: true, key: true, answer: "none" }, input, options); },
    addPersonalIdentityNumber: async (input, options) => (await send({ method: "POST", path: "/v1/me/personal-identity-number", body: true, key: true }, input, options)) as Profile,
    createRecoveryCode: async (input, options) => (await send({ method: "POST", path: "/v1/me/recovery-code", body: true, key: true }, input, options)) as RecoveryCode,
    enrolTotp: async (input, options) => (await send({ method: "POST", path: "/v1/me/totp", body: true, key: true }, input, options)) as TotpEnrolment,
    confirmTotp: async (input, options) => { await send({ method: "POST", path: "/v1/me/totp/confirm", body: true, key: true, answer: "none" }, input, options); },
    updateTwoStep: async (input, options) => { await send({ method: "PUT", path: "/v1/me/two-step", body: true, key: true, answer: "none" }, input, options); },
    startBankIdVerification: async (input, options) => (await send({ method: "POST", path: "/v1/me/verifications/bankid", body: true, key: true }, input, options)) as BankIdOrder,
    cancelBankIdVerification: async (input, options) => { await send({ method: "POST", path: "/v1/me/verifications/bankid/{orderId}/cancel", params: ["orderId"], answer: "none" }, input, options); },
    collectBankIdVerification: async (input, options) => (await send({ method: "POST", path: "/v1/me/verifications/bankid/{orderId}/collect", params: ["orderId"], body: true }, input, options)) as BankIdVerificationStatus,
    getAuthorizationRequest: async (input, options) => (await send({ method: "GET", path: "/v1/oauth/requests/{requestId}", params: ["requestId"] }, input, options)) as AuthorizationRequest,
    approveAuthorizationRequest: async (input, options) => (await send({ method: "POST", path: "/v1/oauth/requests/{requestId}/approve", params: ["requestId"], body: true, key: true }, input, options)) as AuthorizationRedirect,
    denyAuthorizationRequest: async (input, options) => (await send({ method: "POST", path: "/v1/oauth/requests/{requestId}/deny", params: ["requestId"], key: true }, input, options)) as AuthorizationRedirect,
    getOperatorLinks: async (options) => (await send({ method: "GET", path: "/v1/operator-links" }, undefined, options)) as OperatorLinks,
    listPermissions: async (options) => (await send({ method: "GET", path: "/v1/permissions" }, undefined, options)) as PermissionCatalogue,
    getSession: async (options) => (await send({ method: "GET", path: "/v1/session" }, undefined, options)) as Session,
    selectCompany: async (input, options) => (await send({ method: "POST", path: "/v1/session/company", body: true, key: true }, input, options)) as Session,
    completeSetup: async (input, options) => (await send({ method: "POST", path: "/v1/setup/{token}", params: ["token"], body: true }, input, options)) as SetupResult,
    listUsers: async (input, options) => (await send({ method: "GET", path: "/v1/users", query: ["limit", "cursor"] }, input, options)) as {
  /**
   * The items of this page, in the list's order.
   */
  readonly items: readonly Member[];
  /**
   * Where the next page starts. It is absent on the last page.
   */
  readonly nextCursor?: string;
  /**
   * How many items the whole list holds.
   */
  readonly total: number;
},
    inviteUser: async (input, options) => (await send({ method: "POST", path: "/v1/users", body: true, key: true }, input, options)) as Member,
    getUser: async (input, options) => (await send({ method: "GET", path: "/v1/users/{memberId}", params: ["memberId"] }, input, options)) as Member,
    removeUser: async (input, options) => { await send({ method: "DELETE", path: "/v1/users/{memberId}", params: ["memberId"], key: true, answer: "none" }, input, options); },
    updateUser: async (input, options) => (await send({ method: "PATCH", path: "/v1/users/{memberId}", params: ["memberId"], body: true, key: true }, input, options)) as Member,
    disconnectUserIdentity: async (input, options) => (await send({ method: "POST", path: "/v1/users/{memberId}/disconnect", params: ["memberId"], key: true }, input, options)) as Member,
    resendInvitation: async (input, options) => { await send({ method: "POST", path: "/v1/users/{memberId}/invitation", params: ["memberId"], key: true, answer: "none" }, input, options); },
    assignProgram: async (input, options) => (await send({ method: "PUT", path: "/v1/users/{memberId}/programs/{program}", params: ["memberId", "program"], body: true, key: true }, input, options)) as ProgramGrant,
    removeProgram: async (input, options) => { await send({ method: "DELETE", path: "/v1/users/{memberId}/programs/{program}", params: ["memberId", "program"], key: true, answer: "none" }, input, options); },
    moveProgram: async (input, options) => (await send({ method: "POST", path: "/v1/users/{memberId}/programs/{program}/move", params: ["memberId", "program"], body: true, key: true }, input, options)) as ProgramGrant,
    updateUserRights: async (input, options) => (await send({ method: "PUT", path: "/v1/users/{memberId}/rights", params: ["memberId"], body: true, key: true }, input, options)) as UserRights,
  };
}
