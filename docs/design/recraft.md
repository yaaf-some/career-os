# Recraft: does it help the art? (P5)

Researched on 2026-12-15 from Recraft's own docs and two third-party pages found by search. No account
was made and nothing was generated, so nothing here is tested. Check the vendor's terms again before
any use.

## Answer

Not on the free plan, and only partly on a paid one.

- **For trying the style:** yes, cheaply. Recraft builds a saved style from up to 10 reference images
  (V4 styles, raster or vector), so `art-references/study-1-c-flat-haze.jpg` could seed it. Its hosted
  MCP server signs in with a Recraft account and works on a free one.
- **For art that ships in the app:** no, on the free plan. Free images are public in Recraft's community
  gallery, stay Recraft's property and are not licensed for commercial use. The app's art would be
  someone else's. A paid plan makes images private and the owner's, and they stay so after cancelling.
- **For vectors in this style:** a partial fit. Its vector model outputs real SVG paths in layers, which
  suits flat silhouettes and a few colours, and the layers could map onto parallax planes. The same page
  says it fails on complex gradient fields and heavy texture. Our haze and paper grain would come from
  the app (the scene's own layers and filters), not the SVG, and the two-tone gradients are untested.

## Free-plan limits

| Limit | Value | Source |
|---|---|---|
| Image rights | Public, Recraft's, not for commercial use | Recraft docs (commercial rights) |
| Credits | 30 a day, up to 100 a month (MCP server page); "limited, reset daily" (FAQ) | Recraft docs |
| Uploads | Up to three images a day; up to two images per prompt | Recraft docs (free plan) |
| SVG export | Raster export only, per a third-party page from March 2026; Recraft's own pages do not say | Unconfirmed |
| Top-ups | Paid plans only | Recraft docs (pricing) |

Paid prices were not on Recraft's pricing page when read; `stack-survey.md` has about $10–12 a month
for the lowest plan, and a third-party page has about $20–25 for Pro. Spending is the owner's call.

## If the owner wants to go further

1. Decide whether a paid month is worth it for owned SVG layers; on the free plan, use it only to see
   how the style comes out, never for art in the app.
2. Seed a V4 vector style from Study 1 and ask for one layer (the boat silhouette) to judge the paths
   and gradients before anything else.

Google AI Studio stays the first tool (`art-style.md`).

## Sources

- Recraft docs: [free plan](https://www.recraft.ai/docs/plans-and-billing/free-plan.md),
  [commercial rights and ownership](https://www.recraft.ai/docs/plans-and-billing/commercial-rights-and-ownership.md),
  [custom styles](https://www.recraft.ai/docs/recraft-studio/styles/custom-styles/how-to-create-a-custom-style.md),
  [remote MCP server](https://www.recraft.ai/docs/mcp-reference/remote-server),
  [FAQ](https://www.recraft.ai/docs/support-and-faq/FAQ.md), [pricing](https://www.recraft.ai/en/pricing)
- Third party: [vector output review](https://invideo.io/blog/recraft-ai-image-generator/),
  [plan comparison, March 2026](https://flowith.io/blog/recraft-pricing-2026-free-vs-pro-vs-team)
