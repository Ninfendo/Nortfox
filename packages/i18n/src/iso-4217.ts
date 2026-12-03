// SPDX-License-Identifier: AGPL-3.0-only

// The minor unit of each currency, from ISO 4217, as decision 5 says
// (docs/decisions/0005-money.md): the number of decimals that a bigint of
// the currency's minor unit has. NortFox holds it here, not from Intl's
// currency data, since that data is the runtime's own and differs from ISO
// 4217 for some currencies: Node 24 gives HUF, IDR and COP 0 decimals, and
// IQD 0, where ISO 4217 gives 2, and 3. A code that is not here is refused:
// funds and metals with no minor unit, such as XAU, XDR and XXX, and codes
// that ISO 4217 has withdrawn, such as HRK.

/** The codes with no decimals. */
const ZERO = ["BIF", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW", "PYG", "RWF", "UGX", "UYI", "VND", "VUV", "XAF", "XOF", "XPF"];

/** The codes with three decimals. */
const THREE = ["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"];

/** The codes with four decimals. */
const FOUR = ["CLF", "UYW"];

/** The codes with two decimals. */
const TWO = [
  ...["AED", "AFN", "ALL", "AMD", "AOA", "ARS", "AUD", "AWG", "AZN", "BAM", "BBD", "BDT", "BGN", "BMD", "BND", "BOB", "BOV", "BRL", "BSD", "BTN"],
  ...["BWP", "BYN", "BZD", "CAD", "CDF", "CHE", "CHF", "CHW", "CNY", "COP", "COU", "CRC", "CUC", "CUP", "CVE", "CZK", "DKK", "DOP", "DZD", "EGP"],
  ...["ERN", "ETB", "EUR", "FJD", "FKP", "GBP", "GEL", "GHS", "GIP", "GMD", "GTQ", "GYD", "HKD", "HNL", "HTG", "HUF", "IDR", "ILS", "INR", "IRR"],
  ...["JMD", "KES", "KGS", "KHR", "KPW", "KYD", "KZT", "LAK", "LBP", "LKR", "LRD", "LSL", "MAD", "MDL", "MGA", "MKD", "MMK", "MNT", "MOP", "MRU"],
  ...["MUR", "MVR", "MWK", "MXN", "MXV", "MYR", "MZN", "NAD", "NGN", "NIO", "NOK", "NPR", "NZD", "PAB", "PEN", "PGK", "PHP", "PKR", "PLN", "QAR"],
  ...["RON", "RSD", "RUB", "SAR", "SBD", "SCR", "SDG", "SEK", "SGD", "SHP", "SLE", "SOS", "SRD", "SSP", "STN", "SVC", "SYP", "SZL", "THB", "TJS"],
  ...["TMT", "TOP", "TRY", "TTD", "TWD", "TZS", "UAH", "USD", "USN", "UYU", "UZS", "VED", "VES", "WST", "XCD", "XCG", "YER", "ZAR", "ZMW", "ZWG"],
];

/** The codes, by their minor unit. */
export const CODES_BY_MINOR_UNIT: Readonly<Record<0 | 2 | 3 | 4, readonly string[]>> = { 0: ZERO, 2: TWO, 3: THREE, 4: FOUR };

/** Each currency's minor unit: how many decimals it has. */
export const MINOR_UNITS: ReadonlyMap<string, number> = new Map(
  Object.entries(CODES_BY_MINOR_UNIT).flatMap(([decimals, codes]) => codes.map((code) => [code, Number(decimals)] as const)),
);
