# WaterLine on iPhone and iPad

## What should anchor the next playable build?

### Takeaway
Prove one continuous voyage. A lit cabin rocks at rest. A pair of gulls settles beyond the breakwater. The player steers through the gap, coasts into shelter, feels the line go slack and lifts a wet note. A light in town shows the way home. Compare recordings before expanding the bay.

Build **one large bay with two visitable towns**. Tall cliffs surround the bay and form its visible, physical boundary. Match collision to the shoreline so the boat never hits an invisible wall. Sailing farther out takes the boat from shallow water through deep water to the abyss. Depth comes entirely from position. There is no reel depth control or underwater area. Test a round trip from each dock through all three bands, then trace the perimeter to check that every obstruction is visible ([#558](https://github.com/yaaf-some/career-os/issues/558)).

### Cited Findings
- Safari 26 shipped WebGPU on iOS and iPadOS. Three allows explicit WebGL 2 selection. [WebKit](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/) and [Three](https://threejs.org/docs/pages/WebGPURenderer.html). The project already has a dual renderer, adaptive resolution, GPU wakes with a fallback, analytic waves, a debug inspector and six still presets. [World guide](https://github.com/yaaf-some/career-os/blob/4d76c2d/apps/web/src/app/world/CONTEXT.md)
- The [design record, rounds 16–17](https://github.com/yaaf-some/career-os/blob/4d76c2d/docs/design/waterline-grill.md) asks for unobstructed fishing and a 200 KB untextured hero set. The [web guide](https://github.com/yaaf-some/career-os/blob/4d76c2d/apps/web/CONTEXT.md) gives broader build ceilings. Honour both.
- At 4d76c2d, six WebGL 2 captures at 393×852 reported zero errors. The [dusk frame](../../reports/frames/cove-dusk.png) shows pale rectangles on the horizon and a dark shape beneath the hull. The [harbour frame](../../reports/frames/harbour.png) clips the boat.
- [PlayCanvas Editor](https://playcanvas.com/products/editor) offers live browser scene editing across devices. [Blender’s Khronos exporter](https://github.com/KhronosGroup/glTF-Blender-IO) works with glTF natively and [Khronos Validator](https://github.com/KhronosGroup/glTF-Validator) checks the exported format.

### Inferences
**G1 · Compose and measure the dusk departure.** Keep Three/TSL. Only revisit PlayCanvas if placing and reviewing art is still the bottleneck after one Blender iteration. Reproduce the still on a named commit using synthetic data. Isolate fog, dry hull mask, wake and sky separately before diagnosing artefacts. Try two camera positions with the same light. Use foreground ropes or a cut rock, one bent pier mid-distance, then a distant beacon in the gap. Preserve quiet water around the intended fishing spot. Test the picture at thumbnail scale and greyscale. Owner chooses which route reads first.

Capture six presets and the same ten-minute departure, fishing and return route on a target iPhone and iPad in Safari and installed mode. Record actual backend and forced WebGL 2, first steering latency, median and p95 frame interval, resolution changes, interruptions and resume. Compare first and final minute. Propose p95 ≤33.4 ms while actively sailing, zero errors, and no stuck controls after backgrounding. If missed, isolate bloom, shadows, wake and resolution in separate runs. Retain a reduced-effects tier with identical actions. A desktop recording cannot certify iOS.

**G2 · Author a working boat before commissioning two towns.** After G1, compare the existing procedural boat, licensed CC0 blockout and original Blender silhouette under the same camera. Try a raked wheelhouse, one patched awning and a crooked davit, with a clear gap between mast and roof. Pick by readability at actual play size. Keep editable source and export recipe, attribution, waterline origin, forward axis, named lantern, line and rudder pivots, vertex tones and baked occlusion. Validate GLB with zero errors, review warnings, compare draw calls, transfer and startup with baseline. Reserve the 200 KB total for all heroes. Preserve procedural fallback on failed loading. Extend the chosen shape language to a tall narrow signal town and long low repair sheds only after visual approval. A generated mesh may compete as a blockout if rights are clear.

### Gaps
The local models directory contained only a licence file when inspected. Verify actual exports on the working branch. Test iPhone 17, iPhone 16 Pro, Pixel 10, iPad Pro M1 and Mac M2. Confirm the preferred camera. No hardware performance result is implied.

## How can steering, fishing and sound feel connected?

### Takeaway
Make each cue respond to the same simulated event. The boat turns into its wake, the line eases as the bow falls, and the sound of the reel stops at that instant.

### Cited Findings
- The [controller](https://github.com/yaaf-some/career-os/blob/4d76c2d/apps/web/src/app/world/stage/engine/boatController.ts#L123-L141) eases world velocity toward the requested vector separately from heading. Bounded simulation steps help contain frame-rate variation. [Glenn Fiedler](https://gafferongames.com/post/fix_your_timestep/)
- [Stage](https://github.com/yaaf-some/career-os/blob/4d76c2d/apps/web/src/app/world/Stage.tsx#L1312-L1338) presents a timing dialog. [W3C](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html) describes a separate single-pointer alternative for drag operations. [MDN](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API/Best_practices) recommends starting or resuming audio within a gesture.

### Inferences
**G3 · Compare two helms.** After G1 keep the 60 Hz step, three hull samples and shore sliding. Prototype heading-relative thrust with strong sideways damping, bounded yaw acceleration and slow-speed turn assist. Delay the rope, lantern and camera by different amounts. Compare against current steering using recorded throttle release, hard reversal, coast into dock and auto-approach. At 30/60/120 Hz playback measure stopping distance, turn radius, slip and settling time. Require matching end poses within one simulation step of travel, zero shore penetrations or stranded approaches, no camera banking under Reduce Motion. Defer a full rigid-body engine until dynamic contact needs justify it.

**G4 · Test a slack-line catch for #538.** Compare with the existing ring in demo mode. Replace default labels with a disturbed reflection, tap to approach and cast, watch a wet line bow and then lift on a returning swell. A miss leaves the catch nearby forever within the session while eligible. Offer assisted tap, keyboard and VoiceOver controls, direct Reduce Motion reveal and cancel. Revalidate an expired job gracefully. Test empty water, a single posting, a cluster, interruptions and repeated taps. No fabricated postings or score changes. Require explicit user action for job decisions. Measure whether a first-time player finds and opens the correct note and wants another cast.

**G5 · Score the voyage with water and wood.** Use gesture-enabled Web Audio. Layer a quiet wind bed, intermittent pier creak, hull slap driven by relative vertical speed, propeller sound driven by thrust, and a brief line-release sound. Use silence as the transition into the note. Require asset provenance, lazy loading, independent mute, suspension when hidden, interruption recovery without doubled voices, no sound required to play. Compare a silent and sound-on route on speakers and headphones.

### Gaps
Keep direct access to jobs available at all times alongside tactile fishing. Recreational fishing on empty days remains undecided. Use the repository verification suite and inspect all scene presets on every stage PR.
