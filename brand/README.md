# EveryoneHome brand

| File | Use |
|---|---|
| `logo.svg`, `logo-1024.png`, `logo-256.png` | App icon and avatar (cream house, peach door, on teal) |
| `logo-light.svg`, `logo-light-1024.png` | The same on cream, for light backgrounds |
| `wordmark.svg` / `.png` | Logo with name, on light backgrounds |
| `wordmark-light.svg` / `.png` | Logo with name, on dark or teal backgrounds |

The website's [press page](../site) bundles these, the phone illustrations and
a short description in English, Italian and German as a ZIP.

## Colours

| Name | Hex | Use |
|---|---|---|
| Teal | `#2F6B66` | Brand, buttons, links |
| Teal dark | `#1F4D49` | Hover, dark backgrounds |
| Cream | `#F7F3EC` | Backgrounds |
| Sand | `#EFE8DC` | Surfaces |
| Ink | `#2B2A27` | Text |
| SOS | `#B4492F` | Only for SOS |
| Peach, Rose, Sky, Sage | `#E8B48C` `#D9A9BC` `#A9C6D8` `#A8C4A2` | People's colours |

## Type

Bricolage Grotesque for headings, Inter for text. Both SIL OFL.

## Voice

Warm, calm and respectful. We talk about *sharing*, *arriving* and *being
okay*, never about watching people. Avoid words like track, monitor, control,
spy or surveillance, in every language; the app and website tests fail on them.

## Rebuilding the PNGs

The wordmark paths come from Bricolage Grotesque Bold (converted to outlines,
so the SVG needs no font). After changing an SVG, with the web app's
dependencies installed:

```sh
node brand/render.mjs     # PNGs + site/assets/og.png
```
