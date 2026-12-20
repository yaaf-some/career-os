/* Everything the wheelhouse says. Source: Career OS Field Notes v46 (private mirror) + the status brief of 20 Dec 2026.
   Plain data, no behaviour. app.js reads window.WL. */
window.WL = (function () {
  const P = (n) => 'p/' + n + '.webp';

  /* ---------- live state: baked-in defaults, overlaid by db doc board/state (read only) ---------- */
  const defaults = {
    stamp: 'Bay report as of 20 Dec, 13:28',
    log: [
      [
        '13:28',
        'The studio’s frontier research handoff is on the Mac in FRONTIER-CHECKS.md. The weekly scan is paused; no new scan is scheduled yet.',
      ],
      ['13:24', '#578 merged as 6f5cab4 and the release deployed to Cloudflare. The catch fix is live.'],
      ['13:12', '#578 marked ready after CI went green, WebKit included.'],
      ['12:55', 'Field Notes v46 copied to the Mac: 25 pages, 115 images. Nothing committed.'],
      ['12:41', '#579 opened: Dependabot patch and minor updates merge on their own.'],
      ['12:27', '#578 test rebuilt on a manual clock. Passes 12 of 12 with the fix and fails on main.'],
      ['12:24', '#568 dependency updates merged and deployed.'],
      ['12:16', 'Audit confirmed the catch bug on main: re-renders rewound the ring.'],
    ],
    landed: [
      '#578 · merged as 6f5cab4 · deployed (release run 50618586265)',
      '#568 · merged · deployed',
      '#579 · reported closed · not confirmed',
    ],
    dock: 'No open PRs. Stage 1 is not accepted. The weekly scan is paused.',
    nOpen: 0,
    nMerged: 3,
  };

  /* ---------- the walk ---------- */
  const stops = [
    { id: 'landing', name: 'Bellwatch landing', short: 'Landing', bg: 'bellwatch-inbound' },
    { id: 'hut', name: 'Harbourmaster’s hut', short: 'Hut', bg: 'bellwatch-inbound' },
    { id: 'shed', name: 'Tally shed', short: 'Shed', bg: 'bellwatch-inbound' },
    { id: 'boiler', name: 'Boiler room', short: 'Boiler', bg: 'bay-copper-dusk' },
    { id: 'drawer', name: 'Chart drawer', short: 'Charts', bg: 'bay-copper-dusk' },
    { id: 'loft', name: 'Net loft', short: 'Loft', bg: 'bay-copper-dusk' },
    { id: 'lamp', name: 'Lamp post', short: 'Lamp', bg: 'millhaven-yard' },
    { id: 'end', name: 'End of the pier', short: 'Pier end', bg: 'millhaven-yard' },
  ];

  /* ---------- tally shed: chits ---------- */
  const chits = [
    /* PRs */
    {
      id: 'pr568',
      group: 'PRs',
      tag: '#568',
      mark: '✓',
      state: 'Merged · deployed',
      title: 'Dependency updates',
      body: [
        'Dependency updates merged and deployed (12:24).',
        'Routine patch work; nothing on the game path.',
      ],
    },
    {
      id: 'pr570',
      group: 'PRs',
      tag: '#570',
      mark: '✓',
      state: 'Merged · docs only',
      title: 'Split verification from release',
      body: [
        'CI Gate passed. Main 6fb1168. A documentation change; GitHub skipped deployment.',
        'Tests that ran for the baseline were against runtime 631e41f. Only documentation changed between that build and main after #570.',
      ],
    },
    {
      id: 'pr578',
      group: 'PRs',
      tag: '#578',
      mark: '✓',
      state: 'Merged 6f5cab4 · deployed',
      title: 'Catch fix',
      body: [
        'Audit confirmed the bug on main: re-renders rewound the ring.',
        'The test was rebuilt on a manual clock: 12 of 12 pass with the fix, and it fails on main.',
        'Marked ready once CI went green, WebKit included (13:12). Merged as 6f5cab4; release run 50618586265 deployed it to Cloudflare (13:24). The catch fix is live.',
      ],
    },
    {
      id: 'pr579',
      group: 'PRs',
      tag: '#579',
      mark: '?',
      state: 'Reported closed · unconfirmed',
      title: 'Dependabot updates',
      body: [
        'Opened 12:41: Dependabot patch and minor updates merge on their own.',
        'Reported closed. Nobody has confirmed that from GitHub yet, so this chit stays chalked with a question mark.',
      ],
    },
    /* Briefs */
    {
      id: 'b572',
      group: 'Batch 01',
      tag: '#572',
      mark: '◇',
      state: 'Grilling brief · decided',
      title: 'World and towns',
      body: [
        'Which cues make the bay feel like WaterLine, and Bellwatch and Millhaven unmistakable without names?',
        'Decided: quiet water, working shores. The open bay is refuge; industry shows as you approach. Bellwatch reads tall: bell gallery, a staircase of amber light. Millhaven reads low and wide: turning wheel, crane, lit workshops. The contrast must work with sound off. The first prototype changes lighting only, not sound or geometry.',
      ],
    },
    {
      id: 'b573',
      group: 'Batch 01',
      tag: '#573',
      mark: '◇',
      state: 'Grilling brief · decided',
      title: 'Jobs and documents',
      body: [
        'Where does a wet note feel like part of the world, and where must reading, checking, editing and exporting feel like a fast tool?',
        'Decided: atmosphere at the doorway, clarity at the desk. The wet note is optional and tactile; the same readable working document opens from fishing or the one-tap Jobs button. No separate illustrated reader. Prototype both with one fictional job, including a qualification the applicant lacks.',
      ],
    },
    {
      id: 'b574',
      group: 'Batch 01',
      tag: '#574',
      mark: '◇',
      state: 'Benchmark · local result',
      title: 'Career engine reads',
      body: [
        'With the real Jobs handler and two synthetic local D1 workloads, one scratch index cut reads from 1,940 to 1,002 at 1,000 jobs and from 19,377 to 5,002 at 10,000. All 17 compared pages matched. One extra row-write per tested insert and rerank.',
        'Decision: keep the schema unchanged. Measure a full paginated Jobs session and a representative intake/rerank cycle together, including the 5,000-row scan cap. Local fixtures, not production. Like adding an index to a read-heavy service: the read-to-update ratio decides.',
      ],
    },
    /* Work packages */
    {
      id: 'wp1',
      group: 'Work packages',
      tag: 'WP1',
      mark: '◔',
      state: 'Baseline · handset open',
      title: 'Lock the baseline, protect Jobs',
      issues: '#549 · #553 · #561',
      body: [
        'Pin the revision and a repeatable route. Capture dusk, a contrasting weather preset, a moving turn, cold start and resume. Verify one-tap Jobs and both renderer paths.',
        'Where it stands: phone-sized WebKit checks pass (28), dusk and harbour scenes render on WebGPU and WebGL2 without reported errors. No real-iPhone run yet.',
      ],
    },
    {
      id: 'wp2',
      group: 'Work packages',
      tag: 'WP2',
      mark: '◑',
      state: 'Pilot checked · keep refining',
      title: 'Bay and towns recognisable',
      issues: '#558 · #544',
      img: 'pilot-bell',
      img2: 'pilot-mill',
      body: [
        'Pilot both shore approaches against an offshore control, then improve shoreline, depth bands and town silhouettes as one map. Bellwatch rises around stairs and a bell; Millhaven hugs the water around the wheel and crane. Remove the labels and check the route still reads.',
        'Pilot: the waterfront went from 3,792 to 3,124 triangles with the same draw counts at both approaches; the offshore control did not differ beyond the image tolerance. Check reverse bearings and shoreline clearance before adoption. 328 web tests passed.',
      ],
    },
    {
      id: 'wp3',
      group: 'Work packages',
      tag: 'WP3',
      mark: '✕',
      state: 'Trawler GLB · hold',
      title: 'One signature trawler',
      issues: '#554 · #552',
      img: 'pilot-day',
      img2: 'pilot-turn',
      body: [
        'Blender offline as the editable source, one compact GLB to compare. Keep the procedural fallback, collision and controls. Check the warm cabin and silhouette in motion, keel at the waterline, attachment points, bytes, load time and draw cost.',
        'Hold: the deck and derrick read, but mast and cabin lose contrast at play size. Draws fell from 89 to 60, but the 153.6 KB model is 3.8× the 40 KB cap. The fallback rendered identically when the model was blocked. Export passed a smoke test; the trawler itself is not validated. 329 web tests passed.',
      ],
    },
    {
      id: 'wp4',
      group: 'Work packages',
      tag: 'WP4',
      mark: '○',
      state: 'Not piloted',
      title: 'Atmosphere that helps',
      issues: '#555 · #454',
      body: [
        'Warm working lights against quiet water. Tune fog, wake, weather, cue timing and sound one at a time. Check the same landmarks at dusk and in bad visibility, sound off, Reduce Motion on. Reject effects that hide navigation or add hitching.',
        'Nothing in Field Notes reports a pilot for this package.',
      ],
    },
    {
      id: 'wp5',
      group: 'Work packages',
      tag: 'WP5',
      mark: '◔',
      state: 'Concept + samples · not in game',
      title: 'Catch and Logbook in the game',
      issues: '#573 · Role Catch concept',
      body: [
        'Keep the painted dispatch and clipped bulletin as in-world objects with real text. A fictional replay must reach the same role from a catch or from direct Jobs; test sources, the editing/review path, and return. Fishing never changes eligibility or blocks access. Verify an empty day too.',
        'The art and prototypes exist (see the net loft). The runtime Jobs list does not yet carry fit evidence.',
      ],
    },
    {
      id: 'wp6',
      group: 'Work packages',
      tag: 'WP6',
      mark: '○',
      state: 'Waiting on a real iPhone',
      title: 'Integrate and verify independently',
      issues: '#455',
      img: 'pilot-contact-audit',
      body: [
        'Replay from both docks through the same route on the integrated build. Touch and keyboard, accessibility, narrow phone and tablet framing, WebGL2 as well as WebGPU. Log real iPhone Safari and installed-mode startup, sustained frame pacing, heat, wake/resume and input.',
        'Voyage audit: six legs pass, but the route verifier checked 1,977 perimeter locations and found two places where the boat could overlap visible rock — the western bluff and the eastern stack. Shoreline contact needs correction.',
      ],
    },
  ];

  const signedOff = [
    [
      'Looks',
      'Matched frames and a moving comparison at game size, same route and settings. Ports, heading and fishing cue read clearly, with the concept art’s shapes, materials and light.',
    ],
    [
      'Runs',
      'Repeated baseline and candidate runs against repo budgets: startup, the slow end of frame times, renderer fallback. Desktop-profile diagnosis stays separate from the device pass.',
    ],
    [
      'Plays',
      'The whole loop and direct Jobs still work with a fictional catch or none. The final handback names the exact candidate, samples, test and device evidence, and unresolved exceptions.',
    ],
  ];

  /* ---------- boiler room: stages + gauge raps ---------- */
  const stages = [
    {
      n: 1,
      name: 'Establish the view',
      cur: true,
      text: 'Capture the same dusk framing on a real iPhone and verify cold steering, one-tap Jobs, and graphics fallback. The emulated baseline is available; handset evidence is still open.',
    },
    {
      n: 2,
      name: 'Shape the voyage',
      text: 'Check both docks, wake, stopping and shoreline contact along a continuous out-and-back route.',
    },
    {
      n: 3,
      name: 'Establish landmarks',
      text: 'Confirm town and trawler silhouettes read while moving; check landing contact without blowing the rendering budget.',
    },
    {
      n: 4,
      name: 'Prove atmosphere',
      text: 'Replay a matched route in mist, dusk, and rain. Isolate effects and record the renderer before comparing performance.',
    },
    {
      n: 5,
      name: 'Play one whole minute',
      text: 'Prove the loop end to end: depart, cast, note, return. Cover an empty day, mute, Reduce Motion, and tablet orientations.',
    },
  ];
  const raps = [
    {
      k: 'in',
      t: 'On the gauge',
      b: 'Emulated baseline is in. 20 focused checks passed for the fixture, including two iPhone-sized WebKit tests; a Tailscale HTTPS check opened Jobs on WebGPU, WebGL2 and a simulated graphics fallback. Later: 28 phone-sized WebKit checks on Jobs access, the fishing-to-logbook flow and Reduce Motion.',
    },
    {
      k: 'out',
      t: 'Not on the gauge',
      b: 'Physical touch, motion smoothness, installed Safari and authenticated behaviour are not signed off. Software-renderer captures do not establish frame rate on a phone: they check the controls, not phone performance.',
    },
    {
      k: 'need',
      t: 'What crosses the line',
      b: 'The same dusk framing on a real iPhone: cold steering, one-tap Jobs, graphics fallback. The repo target is p95 ≤ 33.4 ms over a ten-minute dusk route, WebGPU and forced WebGL2 at matched render scale, then installed mode.',
    },
    {
      k: 'build',
      t: 'Which build',
      b: 'Last verified runtime 631e41f, a fictional-jobs fixture on the Mac, not a production session. At fixed resolution software WebGL2 held 491 × 1,065 px; adaptive stepped down to 393 × 852. In synthetic timing, 180 missed 60 Hz slots still fell inside the old 30 Hz budget, so the verifier reports them separately.',
    },
    {
      k: 'line',
      t: 'Rule',
      b: 'The needle is allowed past the line only by a real-iPhone measurement. There is none yet. Stage 1 is not accepted.',
    },
  ];

  /* ---------- chart drawer: plates ---------- */
  const groups = ['Boards', 'Trawler', 'Towns', 'Bay & light', 'Weather', 'Sea signs', 'Studies'];
  const S_APP = 'Approved',
    S_PROG = 'In progress · painted approach available',
    S_BAY = 'Painted · game-camera checks pending',
    S_WX = 'Painted · build checks pending',
    S_SIGN = 'Painted · play-scale checks pending',
    S_PROP = 'Proposed · not in the game',
    S_STUDY = 'Direction study · not a shipped asset';
  const plates = [
    {
      id: 'original-last-watch',
      g: 'Boards',
      t: 'A · Last Watch',
      s: S_APP,
      c: 'Rain-dark basalt, a lighthouse beam, and working fishing sheds and crane. Reference for working-shore silhouettes and restraint in dark weather.',
    },
    {
      id: 'original-sunken-sun',
      g: 'Boards',
      t: 'B · Sunken Sun',
      s: S_APP,
      c: 'Coral sunset over violet water and glowing turquoise shallows. Reference for the sky-to-water colour shift, not for making every scene this saturated.',
    },
    {
      id: 'original-bell-marsh',
      g: 'Boards',
      t: 'C · Bell Marsh',
      s: S_APP,
      c: 'Green marsh and fog beneath hanging cliffs, with the exposed bell and an industrial waterwheel. The approved visual base: a landmark glimpsed through fog.',
    },
    {
      id: 'original-bay-at-dusk',
      g: 'Boards',
      t: 'Bay at Dusk',
      s: S_APP,
      c: 'The combined sunset benchmark: bell tower, working harbour, red trawler. Reference for the shared atmosphere and for quiet water against lively shores.',
    },
    {
      id: 'trawler-aft',
      g: 'Trawler',
      t: 'The working trawler, aft',
      s: 'Approved silhouette · aft painting · game-camera checks pending',
      c: 'The approved trawler from aft: low working stern, deck winch and crane, verdigris wheelhouse, high bow and a wisp of steam from the chimney. Keep hull, mast and cabin; steam and foam stay separate from geometry.',
    },
    {
      id: 'bellwatch-inbound',
      g: 'Towns',
      t: 'Inbound to Bellwatch',
      s: S_PROG,
      c: 'A tall open bell scaffold above a lit landing, layered workshops on stilts, curved bridges, mossy cliffs with waterfalls behind. Every occupied support enters the water; cliffs and falls are geology, not foundations.',
    },
    {
      id: 'bellwatch-bridge-interior',
      g: 'Towns',
      t: 'The covered crossing',
      s: S_PROG,
      c: 'A roofed timber walkway extends over water from the workshop toward the bell structure. It should read as a continuous plank path between two occupied structures, with water visible through the piles.',
    },
    {
      id: 'millhaven-yard',
      g: 'Towns',
      t: 'Arriving at Millhaven',
      s: S_PROG,
      c: 'Past a low berth: a working crane and ship shed, and a red mill wheel with its paddles dipping in the water. A broad, low waterfront; the visitor landing stays outside the work face.',
    },
    {
      id: 'two-working-shores',
      g: 'Towns',
      t: 'Two working shores',
      s: S_STUDY,
      c: 'Paired blue-hour paintings: Bellwatch climbs the cliff; Millhaven spreads along the quay. Recognisable before you can read the dock names.',
    },
    {
      id: 'bay-first-light',
      g: 'Bay & light',
      t: 'First light',
      s: S_BAY,
      c: 'From the trawler at dawn, marker buoys lead past pale submerged rock into deep water. Bellwatch’s tower rises at left, an island sits ahead, Millhaven’s shipyard spreads along the far right shore.',
    },
    {
      id: 'bay-clear-noon',
      g: 'Bay & light',
      t: 'Clear noon',
      s: S_BAY,
      c: 'Bright water reveals the submerged green shelf; short shadows define the cliff edges; the two harbours read without their lights.',
    },
    {
      id: 'bay-copper-dusk',
      g: 'Bay & light',
      t: 'Copper dusk',
      s: S_BAY,
      c: 'Copper afterglow lights the water between the two towns. The near marker and shoal stay distinct in cooler foreground water. Keep the copper reflection broken.',
    },
    {
      id: 'bay-night',
      g: 'Bay & light',
      t: 'Night bearings',
      s: S_BAY,
      c: 'Bellwatch’s high lantern left of the island, a low line of warm Millhaven windows on the right, a channel marker near the dark shallows. Night relies on distinct bearings, not blanket brightness.',
    },
    {
      id: 'weather-bellwatch-fog',
      g: 'Weather',
      t: 'Fog at the Bellwatch Cut',
      s: S_WX,
      c: 'Low green-grey fog above dark water. A near bell marker stands clear against the mist, and the elevated harbour light stays visible beyond it: two different bearings.',
    },
    {
      id: 'weather-squall',
      g: 'Weather',
      t: 'Squall on the Outer Reach',
      s: S_WX,
      c: 'A curtain of rain crosses wind-ruffled water toward Millhaven. A readable entrance and calmer water inside the harbour give the squall somewhere to end.',
    },
    {
      id: 'weather-southern-breakers',
      g: 'Weather',
      t: 'The Southern Breakers',
      s: S_WX,
      c: 'Low swells break against the southern basalt. White water belongs to the reef; the darker lane of open water is the way back.',
    },
    {
      id: 'sighting-silver-shoal',
      g: 'Sea signs',
      t: 'A Turn of Silver',
      s: S_SIGN,
      c: 'Small silver fish turn together just below teal water beside a submerged shelf. A living shoal, not a marker floating on the surface.',
    },
    {
      id: 'sighting-cast-ring',
      g: 'Sea signs',
      t: 'The cast ring',
      s: S_SIGN,
      c: 'A small broken ring sits apart from broader swells. Treat it as Jobs interaction, not as a Chart sighting.',
    },
    {
      id: 'sighting-gilded-twilight',
      g: 'Sea signs',
      t: 'A Flank of Gold',
      s: S_SIGN,
      c: 'One bronze-lit fish banks away from a cooler silver school and catches the last warm light. The gap is as important as its colour.',
    },
    {
      id: 'sighting-leviathan',
      g: 'Sea signs',
      t: 'Something Beneath the Reach',
      s: S_SIGN,
      c: 'A dark elongated ridge interrupts a pale wave line far out. There isn’t enough of it to tell what passed.',
    },
    {
      id: 'sighting-proposal-whale',
      g: 'Sea signs',
      t: 'A whale passing',
      s: S_PROP,
      c: 'A dark whale back rises briefly. Unlike the leviathan, this should clearly be an animal. A proposal; not a rollout requirement.',
    },
    {
      id: 'sighting-proposal-star',
      g: 'Sea signs',
      t: 'One falling star',
      s: S_PROP,
      c: 'One faint meteor streak above dark headlands: not an event the boat has to chase. A proposal.',
    },
    {
      id: 'sighting-proposal-heron',
      g: 'Sea signs',
      t: 'Heron on the ledge',
      s: S_PROP,
      c: 'A grey heron on a wet shore ledge, feet clearly connected to the ledge. A proposal.',
    },
    {
      id: 'signs-on-the-water',
      g: 'Studies',
      t: 'Signs on the water',
      s: S_STUDY,
      c: 'Three small studies: a fishing disturbance, a fog bank, and a fading wake with rain rings. A ripple marks a cast; wake and rain stay local so the distant bay remains calm.',
    },
    {
      id: 'ship-log-study',
      g: 'Studies',
      t: 'The captain’s working ledger',
      s: S_STUDY,
      c: 'An open brass-bound ledger and damp folded note on a boat’s timber writing desk. Same stock on both pages, warm ink and brass; the UI stays readable even when the prop has character.',
    },
  ];
  const drawerNote =
    'Concept first, model second. A page being live is not a green light to model it. Only the steam trawler and the boards are approved; everything else here is painted, in progress, or proposed.';

  /* ---------- net loft: samples (all fictional) ---------- */
  const bands = [
    {
      score: 90,
      label: '90+',
      role: 'Platform Engineer',
      co: 'Sounding Line · 91 fit',
      from: 'Harbour bulletin',
      line: 'Build checks that caught a bad merge.',
      doThis: 'Own shared CI gates and support rollouts.',
      margin: [
        'Good match',
        'Your parser test stopped a bad merge. After the fix, lint, tests and the container build passed in the lab.',
      ],
      ask: 'Who deploys on day one? The posting doesn’t say who owns live rollouts.',
      letter: 'Start with the failed check and the clean rerun. Say it was a lab.',
      img: 'catch-fish-90',
    },
    {
      score: 80,
      label: '80s',
      role: 'Release Engineer',
      co: 'North Pier Works · 80 fit',
      from: 'Millhaven dispatch',
      line: 'Your rollback rehearsal is worth showing.',
      doThis: 'Maintain release checklists and run rehearsals before scheduled deploys.',
      margin: [
        'Good match',
        'In staging, you rolled back a bad release and recorded how you checked recovery.',
      ],
      ask: 'How often are the weekend releases? The posting doesn’t give a schedule.',
      letter: 'Show how you verified recovery after the staging rollback.',
      img: 'catch-fish-80',
    },
    {
      score: 70,
      label: '70s',
      role: 'Associate SRE',
      co: 'Lantern Quay Labs · 75 fit',
      from: 'Careers board',
      line: 'Ask who backs your first pager shift.',
      doThis: 'Write incident timelines and join the pager rotation after shadowing.',
      margin: ['On the record', 'Your third practice report traces a cache timeout from alert to recovery.'],
      ask: 'Is the first pager shift supervised? Paid on-call is preferred, and you haven’t shown it.',
      letter: 'Use the timeout report. Don’t imply you’ve held a pager.',
      img: 'catch-fish-70',
    },
    {
      score: 60,
      label: '60s',
      role: 'Build Systems Engineer',
      co: 'Grey Shoal Foundry · 64 fit',
      from: 'Bellwatch bulletin',
      line: 'The hands-on fit is there. The scale isn’t.',
      doThis: 'Run a shared build fleet and own capacity during peak release windows.',
      margin: [
        'On the record',
        'You ran a small build-runner lab. They need someone who’s operated a fleet across teams.',
      ],
      ask: 'Missing from the log: multi-team fleet ownership is required. Leave this in Jobs unless you have a stronger example.',
      letter: 'Hold the draft. A lab runner isn’t evidence of fleet ownership.',
      img: 'catch-fish-60',
    },
  ];
  const tags = [
    {
      id: 'catch',
      t: 'Role catch',
      sub: 'Four score bands',
      c: 'Compare the four score bands, then open the in-world role note.',
    },
    {
      id: 'log',
      t: 'Ship’s Log',
      sub: 'Painted catches + letter desk',
      c: 'Hand-painted catches, short evidence notes in the margin, and a themed letter desk. Open a catch or go straight to Jobs.',
    },
    {
      id: 'margin',
      t: 'Two margins',
      sub: '91 against 75',
      c: 'Platform Engineer leads with something useful for the draft. Associate SRE leads with the on-call question. The captain’s own note stays separate.',
    },
    {
      id: 'lamps',
      t: 'Shore lamps',
      sub: 'Before / after',
      c: 'The shoreline lamps get warmer and brighter as the boat approaches. Millhaven’s waterfront shows the clearest difference. Offshore stays unchanged.',
    },
    {
      id: 'bundle',
      t: 'Earlier books',
      sub: 'Ledger · Harbour log · Logbook',
      c: 'The earlier Ship’s Log, Harbour Log, Captain’s Ledger and original Logbook studies, kept as history.',
    },
  ];
  const catchNotes =
    'Band art never sets fit or changes the 75 keep line. The same fish family stays recognisable across all four bands: body, posture, markings and size change from 60–69, 70–79, 80–89 and 90–100, and the numeric score is always written. The 64 example stays available for review below the line. The demo uses fictional analysis; in the game, verified posting quotes and approved supporting facts would ground the notes; a score is not evidence.';
  const loftFine =
    'Fictional examples. Demo only: nothing here is sent or saved to Career OS, and none of it is the playable game.';
  const lampShots = [
    {
      id: 'off',
      t: 'Offshore',
      a: 'offshore-before',
      b: 'offshore-after',
      c: 'Offshore: the source frames were identical. The effect starts near shore.',
    },
    {
      id: 'bell',
      t: 'Bellwatch',
      a: 'pilot-bell',
      b: null,
      c: 'Bellwatch · dusk, western approach: matched baseline and candidate (one image, both halves).',
    },
    {
      id: 'mill',
      t: 'Millhaven',
      a: 'pilot-mill',
      b: null,
      c: 'Millhaven · dusk, eastern approach: matched baseline and candidate (one image, both halves).',
    },
  ];
  const lampProof = [
    'Proves: six matched Chromium/WebGL2 frames at 393 × 852, DPR 2, fixed at 12 seconds. No reported console or shader errors.',
    'Doesn’t prove: an iPhone run. WebGPU was unavailable in that capture environment; motion and phone performance remain unverified.',
  ];

  /* ---------- lamp post: research notices ---------- */
  const notices = [
    {
      id: 'n1',
      verdict: 'Adopt',
      title: 'Safari 27.3 diagnostics for WaterLine',
      date: 'Research brief 01 · 18 Dec',
      p: [
        'WebKit’s December 14 release adds WebGPU pipeline highlighting and estimates of GPU resources such as textures and buffers. Use it for diagnosis without changing the game.',
        'The ocean rewrite cut desktop draw calls from about 124 to 104, but its short runs showed an effectively unchanged p95 around 16.7 ms. That isn’t evidence of a faster iPhone voyage.',
      ],
      test: 'Sail the same ten-minute dusk route on a real iPhone with the inspector detached. Compare automatic WebGPU and forced WebGL2 at matched render scale; record cold steering and Jobs access, first- and last-minute p95, missed frames, and resume. Repeat in installed mode. Repo target: p95 ≤ 33.4 ms. If it misses, use a separate short Inspector capture to isolate the cause; an estimated texture footprint does not measure thermals or presentation.',
      defer:
        'Defer: render bundles reduce repeated CPU submission, not GPU draw calls. Try one static group only if a trace identifies submission as the bottleneck, and keep it only if CPU time improves repeatably with no cold-start, visibility or fallback regressions.',
    },
    {
      id: 'n2',
      verdict: 'Benchmark',
      title: 'D1 job-list reads, locally',
      date: 'Research brief 01 · 18 Dec',
      p: [
        'The /jobs query joins and sorts rows before the app applies its location filter and paginates: a credible place to measure, not a proven slowdown.',
        'Cloudflare’s index recommendations are beta, and the setting covers every database on the account; eligible query statements, usage and schema are sent to Workers AI. Leave that setting alone. Ordinary row and latency metrics don’t require it.',
        'Measured since: in local SQLite with fictional data, the 50-job page pulled 637 rows into the location filter at 1,000 postings and 5,000 at 10,000; local p95 rose from about 4 ms to 59 ms.',
      ],
      test: 'Local D1 A/B on synthetic job lists. Compare rows read, p95, and added writes for inserts and score/triage updates. A candidate advances only with at least 25% fewer reads, identical ordered IDs, counts and paging across local, remote and unknown locations, and no material write or latency regression. If the baseline shows this path doesn’t matter, add no index.',
    },
    {
      id: 'n3',
      verdict: 'Watch',
      title: 'Clef 2 for borderline roles, not extraction',
      date: 'Research brief 01 · 18 Dec',
      p: [
        'Cloudflare shipped Clef 2 on December 11. It returns probabilities over fixed choices, not verbatim evidence: a possible second opinion on borderline roles, not a replacement for the extractor and quote checks.',
        'Listed usage is about 21.8 Neurons per 1,000 input tokens, before retries or other calls. Model retention claims don’t establish what AI Gateway logs.',
      ],
      test: 'Build a labelled fictional set of borderline jobs and mock a keep/needs-review signal: no model calls, no automatic drops. Consider a fixture-only benchmark later, only if the deterministic baseline leaves a real gap. At the same review volume require better relevant-role recall, zero automatic drops, and headroom in the free budget. Extraction and ranking stay untouched.',
    },
    {
      id: 'n4',
      verdict: 'Graphics watch',
      title: 'WebGPU is widening at both ends',
      date: '18 Dec',
      p: [
        'Safari 27.3 adds optional WebGPU subgroups and a packed vertex format. Interesting for particles, foam and visibility, but not a speedup from a flag. WaterLine’s wake already runs in one tiled dispatch; test subgroups only if a trace shows work that could benefit.',
        'Chrome began rolling out WebGPU compatibility mode on OpenGL ES 3.1 on Android: a restricted path, not WebGL2. Its December roundup describes optional 64-bit atomic min/max, a building block for compute-driven rendering, not a WaterLine upgrade.',
        'WebGL2 still matters. Firefox ships WebGPU by default on Windows and Apple-silicon macOS, with other platforms gated. Capability-test the adapter, don’t trust a browser name. Keep Three.js and the forced-WebGL2 test; watch the open r188 milestone for candidate fixes, not as something to depend on.',
        'Worth seeing: PlayCanvas rebuilt SuperSplat around WebGPU. A scenery reference, not an asset pipeline for a stylised bay with collision, fog and a mobile budget.',
      ],
    },
    {
      id: 'n5',
      verdict: 'Tool evaluation',
      title: 'Where Gemini fits in WaterLine',
      date: '19 Dec',
      p: [
        'Use it as a second review lane, not a second team changing the same files. One owner per change; ask Google’s tools for a distinct result: a missed source, a visual alternative, or evidence the current verifier cannot supply.',
        'Find evidence: Deep Research for a broad public scan, Helium in AGY for narrow questions. Take a second look: Helium or Hydrogen for focused review. Show, rather than infer: Antigravity’s browser tooling for Chromium screenshots; it does not certify Safari, installed mode or phone thermals. Change one detail: Nano Banana 3 for isolated paint alternatives, keeping the original and provenance. One handoff format: AGENTS.md and .agents/skills, no translator skill.',
        'Send: one outcome; role; exact source commit and files; allowed writes and exclusions; concrete pass checks; return format. Get back: recommendation, primary links, commands and observed results, what was not verified. Do not send CVs, private job records, secrets or a repo dump.',
      ],
      test: 'First experiment: give Helium one short public-only question — which WebKit or Three.js evidence to gather before testing an opt-in harbour layout on iPhone; at most three primary sources, exact version and platform each, one observable failure mode per source; edit nothing. Keep the lane only if it finds a test we missed or saves review time.',
      defer:
        'Evidence boundary: vendor capabilities and repo guidance were checked. No comparative Helium benchmark, no checked project import, no Nano Banana asset trial is claimed.',
    },
    {
      id: 'n6',
      verdict: 'Learn',
      title: 'Browser performance is observability on the client',
      date: 'Learn 01 · start here',
      p: [
        'Familiar idea: p95 request latency often reveals more than average throughput. A game can average 60 frames a second and still hitch when a few frames run long.',
        'In WaterLine: separate time to first steering, time from tapping Jobs to seeing it open, and frame spacing during a moving route. A 30 fps target has about 33 ms per frame. If Jobs stutters at the dock but sailing is smooth, investigate the interaction first, not the whole renderer.',
      ],
    },
    {
      id: 'n7',
      verdict: 'Learn',
      title: 'A game asset has a delivery pipeline',
      date: 'Learn 02 · next',
      p: [
        'Familiar idea: a compressed container image’s download size isn’t its runtime memory. Likewise, an image’s size on the wire says nothing of its decode and GPU cost.',
        'In WaterLine: a 1024 × 1024 texture decoded at four bytes per pixel takes 4 MiB before the smaller versions used at distance. Compare the same dock sign or hull texture on both renderers, measuring download size, load/decode time and device memory separately. Try GPU-friendly compression only if the asset is a bottleneck.',
      ],
    },
    {
      id: 'n8',
      verdict: 'Learn',
      title: 'AI quality needs a release gate',
      date: 'Learn 03 · back to the backend',
      p: [
        'Familiar idea: a green health check says a service answered, not that it answered correctly. A golden set, a small collection with known answers, catches regressions before a model or prompt changes.',
        'In Career OS: a faster job reader that misses a required qualification or invents a quote can make triage worse. Compare supported facts found, important requirements missed, and usage per successful extraction. Keep the quote check outside the model, and pair quality checks with the database’s rows-read metric so speed and correctness don’t get confused.',
      ],
    },
    {
      id: 'n9',
      verdict: 'Reading',
      title: 'Reading worth keeping',
      date: 'Pinned',
      p: [
        'Codex subagents: match model and effort to the work; delegate independent tasks; keep one writer when edits share code.',
        'Repository agent instructions: keep durable project rules near the code; leave one-off goals and delegated briefs in the task.',
        'Codex ExecPlans: give longer work observable milestones and a resumable plan; use a short brief for a small change.',
      ],
    },
  ];
  const researchRule =
    'What earns a spot in the research log: a dated primary source, evidence that the feature actually ships on our target, a clear product benefit, and one small test with a pass/fail criterion. Each finding is labelled Adopt, Benchmark or Watch. No paid experiments or production changes from a scan. Head start published 18 Dec; next follow-up Monday 21 Dec, then every four weeks. The weekly scan is paused for now.';

  /* ---------- end of pier: what is still unproven ---------- */
  const unproven = [
    {
      t: 'Real iPhone, any of it',
      b: 'Stage 1 is not accepted. No physical-device run: touch, motion smoothness, sustained frame pacing, heat, installed Safari, wake/resume. Everything so far is Chromium, WebKit-emulated or software-rendered.',
    },
    {
      t: 'Shoreline contact',
      b: 'The route verifier found two places where the boat could overlap visible rock: the western bluff and the eastern stack. The collision field and baked texture agree, so the next pass targets the rendered shoreline. Port prop clearance is checked separately.',
    },
    {
      t: 'The trawler model',
      b: 'The compact GLB passed standalone checks, not default rendering. At 153.6 KB it is 3.8× the 40 KB cap; mast and cabin lose contrast at play size. Main renders the procedural rig, and the approved steam puff is not verified in-game.',
    },
    {
      t: 'Bellwatch is still a rock village',
      b: 'Main’s houses and light read as perched on rock. The first opt-in test added a berth but left those structures visible. It passed sailing and Jobs, not the town design.',
    },
    {
      t: 'Millhaven isn’t in the game',
      b: 'The game has the crane, wheel and workshops, but a narrow frontage and an added quay do not deliver the approved town’s scale. The low-tide widening cleared in a top-down study, not the sailing engine.',
    },
    {
      t: 'A bigger world, in sailing time',
      b: 'The 90- and 135-unit route comparisons are concepts, not playable routes. The Chart steers straight to a target, and a straight arrival intersects the proposed Millhaven shelf. Chart stays unchanged until safe waypoints are proven.',
    },
    {
      t: 'The four times of day',
      b: 'Existing captures don’t hold camera and location constant across dawn, noon, dusk and night. Capture the same boat pose, camera and viewport, including the lowest tier.',
    },
    {
      t: 'Fog, squall, breakers, sea signs',
      b: 'A high-swell preset doesn’t establish the distinct squall or the fog bearings. Compare each cue, reveal and aftermath from actual play with reduced motion, and confirm none of it makes Jobs harder to find.',
    },
    {
      t: 'Catch bands below the line',
      b: 'The game shows fish around high-fit buoys at 85 and caps floats at four. The backend hides unacted scored roles below 65. Decide explicitly whether 60–64 should ever be visible before touching eligibility.',
    },
    {
      t: 'Fit evidence isn’t wired',
      b: 'The Jobs list carries no fit evidence. Role detail and fit analysis already supply posting excerpts and verified coverage, but the in-world editor edits two owner fields, not a freeform letter. Test a strong match, a near miss, no evidence, and a score changing without evidence changing.',
    },
    {
      t: 'Live D1 cost',
      b: 'Every read-count result is a local fixture. No live D1 cost or network latency has been measured, and no production change was made.',
    },
    { t: '#579', b: 'Reported closed. Not confirmed.' },
    {
      t: 'Harbour sizing',
      b: 'Neither harbour drawing is dimensioned; it does not prove a safe margin. If a hull, mast or tide margin is unknown, it stays open rather than read off the concept sheet.',
    },
  ];
  const receipt =
    'Every design gets a receipt: design ID → exact art → runtime revision → matched visual evidence → gameplay check → what’s still missing. A phone-sized Chromium screen is not iPhone Safari. If a design must change, bring the reason back to the owner; never swap it out silently to pass a test.';
  const handoffNotes =
    'Designer handoff: each packet holds original full-resolution art plus a labelled companion sheet. Painted so far: bay and light (dawn, noon, dusk, night), weather, sea signs, and the Bellwatch, Millhaven and trawler approaches. In progress: Bellwatch and Millhaven (painted approach available), trawler (aft painting; same-scale proportions). Next proof: a rough playable layout that checks the trawler’s fit, camera sightlines and harbour routes before finished models.';
  const links = [['GitHub tracker #571', 'https://github.com/yaaf-some/career-os/issues/571']];

  return {
    defaults,
    stops,
    chits,
    signedOff,
    stages,
    raps,
    groups,
    plates,
    drawerNote,
    bands,
    tags,
    catchNotes,
    loftFine,
    lampShots,
    lampProof,
    notices,
    researchRule,
    unproven,
    receipt,
    handoffNotes,
    links,
    P,
  };
})();
