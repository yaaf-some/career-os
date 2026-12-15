# Art style references

A growing collection of reference art, so later work stays consistent. The rules they illustrate are in
`../art-style.md`. These are reference copies (long side 1920 px), not game assets; all were made with
Nano Banana 3 and carry its invisible SynthID mark.

| File | Study | Verdict |
|---|---|---|
| `study-1-c-flat-haze.jpg` | The Boat at night: flat shapes and haze | **Chosen style** |
| `study-1-b-woodblock.jpg` | The same scene as a woodblock print | Not chosen; creature too obvious |
| `study-1-a-ink-gouache.jpg` | The same scene in ink and gouache | Not chosen; busiest |
| `study-2-a-night-wide.jpg` | Study 2: the Boat at night, wide 4:3 for the iPad | **Approved** (2026-12-15) |
| `study-2-b-day-wide.jpg` | Study 2: the same frame by day, nothing under the water | **Approved** (2026-12-15) |
| `study-2-c-day-shape.jpg` | Study 2: first day frame | Not chosen; creature too obvious |
| `study-2-d-day-faint-shape.jpg` | Study 2: day frame asking for a fainter shape | Not chosen; creature still too obvious |
| `study-2-e-layer-test.jpg` | Study 2: the night frame split into 5 layers, on a checkerboard, and stacked back (bottom right) | Test result, see `../art-style.md` |

The game assets live with the code: W2 cropped the five study 2 night layers (sources in the owner's
Drive) and the night frame as a poster into `apps/web/src/app/world/art/boat-night-*.webp`. They are
drawn sky, sea, far, below, boat; the lantern's reflection, lost in the split, is drawn live.

Add each new study here with its prompt (in `../art-style.md`) and the verdict on it, rejects included:
knowing what was turned down, and why, is part of the guide.
