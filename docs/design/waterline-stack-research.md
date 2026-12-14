# Pushing SVG + CSS + DOM springs for a calm 2D world on iOS Safari

Research date: 2026-12-14. Lines marked *(inference)* are my reasoning and are not stated by the cited source.

## 1. Award-level references and what they render with

- **Ponpon Mania** (Codrops, 2025) is an illustrated comic world with a mostly 2D look, built on **OGL** (a small WebGL library) with GSAP. Each illustration layer was exported as its own image, packed into texture atlases, compressed into GPU-friendly formats, and rebuilt as planes in a 3D scene. ScrollTrigger progress drives the camera. https://tympanus.net/codrops/2025/10/07/ponpon-mania-how-webgl-and-gsap-bring-a-comic-sheeps-dream-to-life/
- **Adrián Gubrica's WebGL worlds** (Codrops) use **ogl.js** rather than three.js on most commercial work, for smaller bundles. He fakes expensive effects: blurred background objects are pre-blurred textures, which removed the depth-of-field pass, and glass is a `fract` + noise + reflection texture. https://tympanus.net/codrops/?p=105045
- **HAOQI.DESIGN** (Codrops) is a DOM + WebGL hybrid built with React Three Fiber. Running two separate rAF loops gave a one-frame WebGL lag, so they merged them into one. Per-frame values live in refs and small stores, so React does not re-render. Effects far offscreen stop updating. https://tympanus.net/codrops/?p=118395
- **Igloo Inc** by abeto is WebGL, with custom tooling such as a fluid simulation. https://awwwards.com/igloo-inc-case-study.html. abeto's **Messenger** is a tiny-planet delivery world listed on Awwwards (https://www.awwwards.com/sites/messenger), but I found no source that confirms its stack.
- **Bruno Simon's portfolio** uses three.js. His rebuild uses TSL, so it runs on WebGPU where the browser supports it. https://medium.com/@bruno_simon/bruno-simon-portfolio-case-study-960402cc259b, https://www.awwwards.com/brunos-portfolio-case-study.html
- **Active Theory** replaced three.js with an in-house "Hydra 3D Engine" tuned for throughput with low CPU use. https://medium.com/active-theory/the-story-of-technology-built-at-active-theory-5d17ae0e3fb4
- **The Hobbit mobile WebGL case study** found that canvas size is "probably the single most effective parameter" on mobile, and rendered at half size scaled up with CSS. https://web.dev/case-studies/hobbit
- **PixiJS 2D worlds:** Codrops' "Golden Spiral City" from the Creative Cruise site. https://tympanus.net/codrops/2020/11/16/coding-the-golden-spiral-city-from-the-creative-cruise-website-with-pixi-js/
- **Ocean School** (Akufen) reportedly used WebGL with a Canvas2D fallback. That claim comes from a search snippet only, because the page returned 403. https://medium.com/@akufen/ocean-school-technical-case-study-ae391656b7ab
- **Lusion, Resn, Locomotive:** I found no technical write-up on how they render calm 2D worlds. Lusion's Awwwards page only promised a making-of. https://awwwards.com/case-study-for-lusion-by-lusion-winner-of-site-of-the-month-may.html

**Pattern:** at award level, illustrated "2D" worlds are almost always WebGL: illustration exported as atlased textures on planes, with OGL or three.js doing the drawing. I found no award-level example of a pure inline-SVG world of this complexity *(inference from absence)*.

## 2. Smooth camera pans and parallax on iOS Safari

- **Compositor-only properties.** Only `transform` and `opacity` avoid layout and paint, and the moving element needs its own layer. Every layer "requires memory and management", so promote only what moves. https://web.dev/articles/stick-to-compositor-only-properties-and-manage-layer-count
- **Layers cost memory in WebKit.** "Most DOM elements do not receive their own compositing layers because layers consume extra memory." Safari Web Inspector's Layers tab shows each layer's memory, its paint count, and why it was composited. https://support.apple.com/en-ie/guide/safari-developer/dev5d2cded95/mac
- **Memory ceiling.** In WebKit bug 312727 (iOS 26), WebKit engineer Simon Fraser traced jetsam (memory-kill) crashes to large layer backing store. Many `will-change: opacity, transform` layers were animated, and those animations "stop WebKit from releasing backing store for elements outside the viewport". https://bugs.webkit.org/show_bug.cgi?id=312727
  - *(inference)* The ~25 always-running keyframe animations, if any run on offscreen layers, plus the planned large moon layer, are exactly this risk.
- **SVG internals are not composited.** WebKit's layer-based SVG engine (LBSE), which gives SVG elements compositing layers and accelerated transforms, has landed but is still off by default. https://blogs.igalia.com/nzimmermann/posts/2021-10-29-layer-based-svg-engine/, https://wpewebkit.org/blog/05-new-svg-engine.html
  - *(inference)* Transforms on `<g>` inside one big SVG re-rasterize. Each parallax plane should be an HTML wrapper around its own `<svg>`, moved with `translate3d`.
- **Plan for 60 Hz.** The "Prefer Page Rendering Updates near 60fps" flag is on by default on iPhone. https://bugs.webkit.org/show_bug.cgi?id=272165, https://www.tomsguide.com/phones/iphones/enable-120hz-safari-on-iphone. Reports conflict on whether Home Screen web apps can reach 120 Hz at all. https://bugs.webkit.org/show_bug.cgi?id=272226
  - A dt-based integrator is correct. Expect about 60 fps in practice.
- **Keep React out of the glide.** Motion values "update the DOM without triggering a React re-render." https://motion.dev/docs/react-motion-value
  - *(inference)* Changing "current place" state mid-glide re-renders panels on the frames that matter. Commit that state on settle, or drive it from a ref or store, as HAOQI does.
- **Pop-in.** *(inference, consistent with the sources above)* Flipping `visibility:hidden` to visible as a glide starts forces a large SVG rasterization on that frame. Instead, reveal the destination and its neighbours one or two frames before the camera moves, and keep the neighbours of the current place painted. Pause their animations rather than hiding them.
  - `content-visibility` has shipped in Safari 18 (https://developer.apple.com/documentation/safari-release-notes/safari-18-release-notes), but it did not prevent the jetsam in bug 312727 and it skips rendering, so it can cause the same pop-in.

## 3. Atmosphere without blur filters

- **Live SVG filters are the Safari bottleneck.** Filters rasterize vectors, and removing them fixed Safari lag in vendor testing (vendor advice, not benchmarked). https://www.svgator.com/help/technical-issues/how-to-fix-svg-animation-lag-in-safari
- **Grain and dithering.** Ana Tudor's grainy gradients use `feTurbulence` + `feDisplacementMap` to break banding, keeping `numOctaves` at 3–4 or lower for cost. https://blog.master.dev/grainy-gradients/
  - *(inference)* Under the no-filter rule, bake that noise once into a small tiled PNG or WebP. Overlay it at low opacity on the sky and fog layers, and do not move it relative to its layer, so it never repaints.
- **Fake blur with pre-blurred art.** Gubrica replaced a depth-of-field pass with pre-blurred textures (Codrops link above).
  - For a faded moon glow, use a radial gradient with several transparent stops, or a pre-rendered soft PNG. Both are cheap.
- **Blend modes.** Rive calls blend modes "particularly expensive on the web". https://rive.app/docs/getting-started/best-practices. PixiJS notes that blend-mode changes break batching. https://pixijs.com/8.x/guides/concepts/performance-tips
  - *(inference)* Prefer layered translucent fills with plain `opacity` over `mix-blend-mode` on large areas.
- **Palette easing repaints.** Animating a registered custom property invalidates style and repaints every frame. It is not composited. https://www.bram.us/2023/02/01/the-gotcha-with-property
  - *(inference; the trace in that post is Chrome, and I expect the same in WebKit)* If the sun palette eases during a camera glide, every large SVG repaints mid-travel.
  - Freeze palette transitions while travelling. Alternatively, crossfade two pre-tinted copies of a large layer with `opacity`.
- **Cheap vs costly in WebKit SVG** *(inference from the sources in this section)*:
  - Cheap: static gradients, few-stop radial glows, light shafts as translucent polygons with linear-gradient fills, star fields as one static SVG or PNG layer twinkled by opacity, water reflections as a flipped group with a gradient mask that is translated, not redrawn.
  - Costly: filters, masks or clip-paths that change per frame, `mix-blend-mode` over large areas, and many animated stops.

## 4. Long, calm motion (1.5–3 s)

- **Perceptual springs.** Apple's spring model uses two parameters, a perceptual duration and a bounce, where bounce 0 means critically damped. https://developer.apple.com/videos/play/wwdc2023/10158/
  - Motion's `visualDuration` "incorporates the velocity of any animation or gesture it interrupts", whereas a `duration` spring "starts from rest and ignores velocity". https://motion.dev/docs/spring
  - This is how a swipe and a tap produce the same glide. Use one spring with `visualDuration` around 2–2.5 s and bounce 0, or slightly negative for no overshoot. A swipe seeds the release velocity. A tap starts at 0.
- **Spring vs tween.** Physics smoothing "starts moving more slowly" and feels "smooth, organic though obviously less reactive"; plain lerp only eases out. https://icewyrmgames.github.io/research/scroll-back-the-theory-and-practice-of-cameras-in-side-scrollers
  - *(inference)* From rest, a critically damped spring front-loads its motion, so a 2.5 s glide reads as a quick jump followed by a long crawl. That crawl is what feels "laggy".
  - For deliberate travel, either ramp the spring's target in (a short ease-in on the target), or use an ease-in-out tween when starting from rest and blend the gesture velocity into its first segment.
- **Staggered layers as secondary motion.** Give far layers lower stiffness or a lag of about 80–150 ms, so the sky trails the foreground and settles last *(inference; this is classic follow-through)*.
  - Scroll Back's cue-focus "attractors" show cameras shifting gently toward points of interest. Mushroom 11 "cruises gently" when the player moves gently (same source).
- **Comfort.** Scroll Back ties discomfort to conflicting visual and vestibular signals (same source).
  - Keep parallax ratios modest on long moves *(inference)*, and honour `prefers-reduced-motion` with a crossfade.

## 5. "The world leads you" instead of buttons

- **Journey.** Thatgamecompany playtested by "moving the placement of a light or changing the angle of nearby visual signals" to steer the eye, and kept the interface "as minimal as possible." https://gamedeveloper.com/business/interview-tgc-s-hunicke-on-i-journey-i-s-unique-creative-hallmarks. Journey also uses central-vertical-line "centering" in its opening. https://gamedeveloper.com/design/framing-and-centering-directing-player-attention-in-open-3d-worlds
- **A Short Hike.** It guides with "curiosity-inducing landmarks" and collectables that draw players to new areas, and asks "Can I make gameplay out of the player noticing something?" https://www.gamedeveloper.com/disciplines/road-to-the-igf-adam-robinson-yu-s-i-a-short-hike-i-, https://www.gamesradar.com/games/open-world/a-short-hike-dev-says-wheres-waldo-moments-like-zelda-breath-of-the-wilds-korok-seeds-help-to-stop-you-getting-too-bored-when-traveling-around-in-open-world-games
- **Monument Valley.** "Everything you need to solve a puzzle is contained within a screen", and each screen carries one idea. https://architizer.com/blog/?p=2914
- **Florence.** "The feeling has to come from the interactions"; touch gestures act as metaphors in place of text. https://gamedeveloper.com/audio/designing-i-florence-i-to-convey-the-ineffable-feeling-of-being-in-love
- **Sky.** Players touch candle flames together, and one player can lead another by the hand. Secrets on alternate paths reward wandering. https://gamedeveloper.com/design/using-emotion-to-drive-social-play-in-i-sky-children-of-the-light-i-
- **Alto's Odyssey.** Weather, lighting and wildlife are used as "surprises and flourishes". https://www.cgmagonline.com/?p=125872, https://techcrunch.com/2018/02/12/altos-adventure-sequel-altos-odyssey-launches-on-ios-on-february-22/

**Applied** *(inference)*:
- Light is the affordance: a lantern, a gull or a glint in the direction of a neighbouring place, brightening when that place has something new.
- One idea per screen.
- Edge peeks of the adjacent place, as a sliver of the shore or a mast top, act as swipe hints.
- Tappable objects get idle secondary motion; inert decoration does not.

## 6. Verdict

- **Ceiling of inline SVG + CSS + DOM springs** *(inference)*:
  - It can deliver a calm 60 fps world if every moving plane is a separately composited HTML wrapper, nothing repaints during a glide (no palette easing, no React commits, no visibility flips), and the layer count and memory are audited in Web Inspector.
  - It does not scale to rich animated atmosphere: moving fog, shimmering water, many stars, soft glows. In SVG each of those is a repaint or a filter, and the memory ceiling on iPhone is real (bug 312727).
- **Moving off SVG:**
  - **Canvas2D** buys explicit control over redraw, at CPU raster cost.
  - **PixiJS or OGL (WebGL)** buy GPU batching, shaders for water and fog, real blur and glow, and grain for free. The cost is texture memory, which needs atlasing, and canvas resolution, which the Hobbit and Ponpon Mania write-ups both manage.
  - **Rive** suits interactive characters and objects. Its WebGL2 runtime is subject to the browser's context cap. https://rive.app/docs/runtimes/web/canvas-vs-webgl
- **Hybrid** *(recommended, inference)*:
  - One fixed full-screen canvas, Canvas2D or OGL at DPR ≤ 2, draws the sky gradient, moon, stars and water. It reads the camera from the same rAF and spring as the DOM, which is HAOQI's single-loop lesson.
  - SVG/DOM stays for foreground props, in-world affordances and accessibility.
  - Migration cost is moderate. Only the background layers move, the palette becomes shader uniforms, and the React tree for places is untouched.

## Ranked techniques to try

1. **Defer the React place-state update to spring settle** (or move it to a ref or store). Payoff: high, since it removes mid-glide re-renders. Cost: low.
2. **Pre-warm neighbours.** Keep the adjacent places painted and paused instead of `visibility:hidden`, and reveal the destination a frame or two before moving. Payoff: high against pop-in. Cost: low, with some extra memory.
3. **Freeze `@property` palette transitions during travel**, then resume them on settle. Payoff: high. Cost: low.
4. **Profile on a real device with Web Inspector's Layers tab.** Watch layer count, memory and paint counters during a glide, and apply `will-change` only while moving. Payoff: high, as it shows the real cause. Cost: low.
5. **Use one spring with `visualDuration` of about 2–2.5 s, bounce ≤ 0, seeded with gesture velocity** for both swipe and tap. Payoff: high for feel and parity. Cost: low.
6. **Add an ease-in on the spring target** (ramp it over about 300 ms) so a tap from rest does not jump. Payoff: medium-high for calm. Cost: low.
7. **One HTML wrapper and one `<svg>` per parallax plane**, never transforms on `<g>`. Payoff: high if currently violated. Cost: medium.
8. **Stagger far layers** with lower stiffness or a short lag. Payoff: medium for depth and calm. Cost: low.
9. **Use a baked grain tile plus multi-stop gradients for the moon glow and fog.** Payoff: medium for atmosphere. Cost: low.
10. **Use light-based diegetic cues** (glints, a lantern, edge peeks) in place of buttons. Payoff: medium-high for UX. Cost: medium for design work.
11. **Stop all offscreen keyframe animations**, not just hide them, to stay under the backing-store memory ceiling. Payoff: medium (stability). Cost: low.
12. **Move the sky, moon, stars and water to one fixed canvas** (Canvas2D first, OGL if shaders are needed) driven by the shared camera spring. Payoff: highest for atmosphere. Cost: high.
