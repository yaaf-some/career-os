# Three designs for the notes, menus and loading screen (S9-10)

Flat HTML mock-ups with made-up jobs, outside the app. The owner picks one in S9-11.

| Page | Design | Who made these things in the world |
| --- | --- | --- |
| `a.html` | The Harbour Ledger | The harbour master, who writes down every boat and cargo |
| `b.html` | The Skipper's Scraps | The last skipper, who typed and pencilled on whatever was dry and pinned it up |
| `c.html` | Slate and Brass | The signal keeper, who chalks and engraves because paper does not last in salt air |

Open a page with `?s=report|log|empty|chart|catch|hud|load`; add `&t=2` for double-size text.
The loading screens hold still at 62%; real progress is S9-16.

## Sea buttons (design B)

The owner picked B, asked to rethink the buttons shown while sailing, and on 2026-12-23 picked
**iron and brass** from three takes. `iron.css` holds that look and `b.html?s=hud` uses it.
`b-sea.html?take=now|iron|planks|scraps` (`&down=1` for the pressed look) keeps the takes side by
side. In the game: these buttons (`apps/web/src/app/world/iron.css`), the job report
(`world/scraps.css`) and the logbook with its letter page (`world/logbook.css`).

## Checks

- `node shot.mjs <outdir>`: every screen at 390, 390 with double text, 1440 and 1920. Fails on
  text under 16 px, targets under 44 px, sideways overflow and overlapping sea buttons.
- `node contrast.mjs`: each run of text against the pixels behind it, at 390 (4.5:1).
- `node sheets.mjs <outdir>`: the comparison sheet and one sheet per design.

Checked in Chromium only, not Safari. Reduce Motion turns off the one short entrance movement.

## Sources

- Fonts, latin woff2 from the `@fontsource` npm packages, version 5.3.1: IM Fell English and
  IM Fell English SC, Libre Caslon Text, Courier Prime, Caveat, Alegreya and Alegreya SC,
  Gochi Hand and Oswald (all OFL 1.1). Licence texts in `fonts/LICENSES.txt`.
- Paper, seal, desk, lantern and wall (`art/`): cut from the project's own Wheelhouse paintings in
  `apps/wheelhouse/H/` (see `apps/wheelhouse/ASSETS.md`).
- `art/sea-*.webp`: screenshots of the game. `art/concept-sea.webp`: crop of
  `../art-references/A-last-watch.png`.
- No third-party textures.
