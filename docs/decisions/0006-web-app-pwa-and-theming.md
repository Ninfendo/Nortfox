# 6. One web app that is also the PWA

Status: accepted, 2026-11-01. Amended 2026-12-03, in slice 2d: the theme's catalogue, its resolution, the AA adjustment and the contrast check live in `packages/engine`, and a person's own values add Talformat.

## Context

People use NortFox at a desk and on a phone. Two apps would double the work. A company wants the app to look like its own.

## Decision

- One React 19 single-page app in `apps/web`, built with Vite and Tailwind v4. It is also the PWA. There is no separate mobile app.
- Components are shadcn/ui on Base UI, in `packages/ui`.
- Icons come from Lucide, and only from Lucide.
- Theming happens at runtime. A theme is a set of values: style, base colour, theme colour, chart colours, light or dark, radius, menu colour, menu accent and font. The app turns the values into CSS variables while it runs, without a rebuild.
- Company admins get a style builder. It stores values only, never raw CSS. Each value must come from an allowed list or range, and the server checks the colour contrast.
- Fonts are self-hosted. The app makes no request to another site.
- The theme's values are ids of one catalogue in `packages/engine`. The resolution of the values to the tokens of each mode, the AA adjustment and the contrast check live there too. The server and the web app both use it, so the API refuses a theme that fails a contrast pair, not just the screen, and both see the same tokens. A person's own values are the same set, with Talformat, how amounts look on screen.

## Consequences

- One code base serves desk and phone, so every layout must work at phone width.
- Self-hosted fonts come from two places (added 2026-12-03, slice 2d). 20 fonts come from Fontsource's packages at build time, as their latin and latin-ext subsets only. Six are their projects' own files, unchanged, in `packages/ui/fonts`. Five of these have a reserved font name, and cutting such a font into subsets would change it under that name. The sixth, Playfair, has no reserved font name in its licence, and it ships whole too, as the owner chose. Each font ships with its licence.
- A theme is data, so it can be set through the API and MCP like everything else.
- No field takes CSS, so a theme cannot inject CSS.
- Booking needs the server, also in the PWA, because the database gives the numbers.
