// SPDX-License-Identifier: AGPL-3.0-only

// A brand's logo on its sign-in button (plan D51, logo policy A). The
// repository holds no brand's logo: the install adds each file that its
// brand lets it use, and serves it at /brand-logos/<brand>.svg (deploy/
// README.md). The address comes from this module's own fixed map of the four
// brands, never from an id, a name or a path that an answer gives; it is the
// one module whose element takes a src that is not written as it stands
// (eslint.config.js). It imports no logo file.

/** The brands whose logo file an install may serve, in the order the login page shows their buttons. */
export const BRANDS = ["bankid", "google", "microsoft", "apple"] as const;

export type Brand = (typeof BRANDS)[number];

/** Where the install serves each brand's logo. */
const LOGO_ADDRESSES: Readonly<Record<Brand, string>> = {
  bankid: "/brand-logos/bankid.svg",
  google: "/brand-logos/google.svg",
  microsoft: "/brand-logos/microsoft.svg",
  apple: "/brand-logos/apple.svg",
};

/** Each logo's size on its button (docs/design/screens/login.md, section 2). Microsoft's file is 21 by 21 with its four squares 19 px across, so it is drawn at 21 px. */
const LOGO_SIZES: Readonly<Record<Brand, string>> = {
  bankid: "h-5 w-auto",
  google: "size-5",
  microsoft: "size-[21px]",
  apple: "h-[38px] w-auto",
};

/** A brand's logo, as the install serves it. Its button's title names the brand, so the image itself is not read aloud. */
export function BrandLogo({ brand }: { readonly brand: Brand }) {
  return <img data-slot="brand-logo" src={LOGO_ADDRESSES[brand]} alt="" className={LOGO_SIZES[brand]} />;
}
