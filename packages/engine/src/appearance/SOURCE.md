# Where the appearance's values come from

The token values of the base colours, the theme colours and the chart colours, and the lists of the switcher's settings, come from shadcn-ui/ui (https://github.com/shadcn-ui/ui) at commit `c0d63c339d6cd2fc26135590a54cf1f362269451`, the commit that `docs/design/theming.md` pins. They were read as text on 2026-12-03, and no file of theirs was run.

`values.ts` is written by `scripts/vendor/write-shadcn-theme-values.ts` from a checkout of that commit. Never edit it by hand: `catalogue.test.ts` checks its SHA-256 against the table below.

## The files read

| Path at the commit | SHA-256 | What was read |
| --- | --- | --- |
| apps/v4/registry/themes.ts | 60cb5ed25f7b39d9973e2280f476dd2119a4268317f45bd7ee3cac7883db8ea0 | Each theme's token values, light and dark, which `values.ts` holds. |
| apps/v4/registry/base-colors.ts | befafe605a5ff322e774db9b9abf7c3355f28d66d97e4f473ce169bd743d5336 | The seven base colours. |
| apps/v4/registry/config.ts | 4b93e49cdb39c146a548396511da2c493fcd322acb63140b2f3fe34e27fd0c43 | The radii and their lengths, the four menu colours, the two menu accents, the default chart colour, and how a theme colour's values and a chart colour's go over a base colour's (`buildRegistryTheme`). |
| apps/v4/app/(app)/(create)/components/chart-color-picker.tsx | 2b4b7fa2081abe67615a16ca78c576fbe5a762d9b9721e7627af98027b6c62d4 | The chart colours: the base's own grey, then every hue. |
| apps/v4/app/(app)/(create)/components/menu-picker.tsx | 6a0b8eb169a72f9857be3423484957eee3bd859e046d5df26ba0e3b1c1d15aca | The four menu colours; the inverted menu is not offered in dark mode, and a menu of glass takes the subtle accent. |
| apps/v4/app/(app)/(create)/components/radius-picker.tsx | 27ecb3c6ea77748bf5c6d92506a46c562576a449973ea1c06844eddd7e25288c | Lyra and Sera lock the radius, and Rhea does not offer the large one. |
| apps/v4/app/(app)/(create)/components/design-system-provider.tsx | 2a9fcce4704ac4854a64fa1aa2c81b89cb355af3c5aec5c5cfd4dff0c9496a3a | Lyra and Sera get no radius, and Rhea's large radius gives the default. |
| apps/v4/registry/styles/style-nova.css | fd9803ec398290c306b377a46a769cad0c7ff024bf6a626993c113cacc20f16e | A menu of glass shows its colour at 70 %, over what is behind it. |
| LICENSE.md | 1564074e13439397221ffd522e2e504d56561994a23d371aa5e3ad43e4f5423f | The licence below. |

## The file written

| Path | SHA-256 |
| --- | --- |
| packages/engine/src/appearance/values.ts | 20734fccab2706752730b55b4f0eae8bf1f389ce611cd3a6c676d44bfc8f6602 |

## Licence

The values come from shadcn-ui/ui, under its MIT licence:

```text
MIT License

Copyright (c) 2023 shadcn

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
