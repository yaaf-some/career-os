const job = (tag, title, ...notes) => ({ tag, title, notes });
export const JOBS = {
  pr568: job('#568', 'Dependency patches', 'Merged and deployed at 12:24', 'Game untouched'),
  pr570: job('#570', 'Docs only', 'Checks passed', 'Merged without deployment'),
  pr578: job('#578', 'Catch fix', 'Ring kept rewinding', 'All 12 checks passed', 'Live at 13:24'),
  pr579: job(
    '#579',
    'Dependabot updates',
    'Auto-merge for minor updates and patches',
    'Reported closed, still unconfirmed',
  ),
  b572: job(
    '#572',
    'Working shores',
    'Bellwatch climbs the stairs',
    'Millhaven low and wide',
    'Try lighting first',
  ),
  b573: job('#573', 'Job notes', 'Wet note optional', 'Same page from Jobs or fishing'),
  b574: job('#574', 'Jobs reads', 'Local trial cut reads', 'All 17 pages matched', 'Leave tables alone'),
  wp1: job('WP1', 'Dusk run', '28 WebKit checks passed', 'Check one-tap Jobs', 'Real iPhone still needed'),
  wp2: job(
    'WP2',
    'Shore approaches',
    'Offshore view held steady',
    'Check return bearings',
    'Check shore clearance',
  ),
  wp3: job('WP3', 'Trawler on hold', 'Mast and cabin fade', 'Nearly four times the limit'),
  wp4: job('WP4', 'Fog and lights', 'No trial yet', 'Check landmarks with sound off'),
  wp5: job('WP5', 'Catch log', 'Art and samples ready', 'Jobs lacks fit evidence', 'Try an empty day'),
  wp6: job('WP6', 'Route check', 'Six legs passed', 'Two rocks may clip hull', 'Waiting on iPhone'),
};

export const STAGES = [
  { n: 1, name: 'Dusk view', note: 'Check steering and Jobs on iPhone' },
  { n: 2, name: 'Round trip', note: 'Check docks, wake and stopping' },
  { n: 3, name: 'Landmarks', note: 'Spot towns and trawler under way' },
  { n: 4, name: 'Weather', note: 'Repeat route through mist and rain' },
  { n: 5, name: 'One minute', note: 'Leave, cast, take note, return' },
];
export const BLOCKERS = [
  ['Real iPhone', 'No handset run yet'],
  ['Shore contact', 'Hull may clip two rocks'],
  ['Trawler', 'Model exceeds weight limit'],
  ['Bellwatch', 'Houses still perch on rock'],
  ['Millhaven', 'Waterfront still too narrow'],
  ['Longer routes', 'Safe waypoints unproven'],
  ['Daylight', 'Match views from dawn to night'],
  ['Sea signs', 'Check fog and squall in play'],
  ['Low scores', 'Decide whether to show 60–64'],
  ['Fit evidence', 'Missing from Jobs list'],
  ['D1 costs', 'Only measured locally'],
  ['#579', 'Closure unconfirmed'],
  ['Harbour size', 'Safe margins unknown'],
].map(([label, note]) => ({ label, note }));
export const WEATHER = {
  green: { title: 'Clear', notes: ['CI green', 'Checks passed, water calm'] },
  amber: { title: 'Hazy', notes: ['CI amber', 'Mist while checks run'] },
  red: { title: 'Storm', notes: ['CI red', 'Rain until checks pass'] },
};
export const BOATS = [
  'No open pull requests',
  'One open pull request',
  'Two open pull requests',
  'Three or more open pull requests',
];
export function sillLine(ci, n) {
  const w = Object.hasOwn(WEATHER, ci) ? WEATHER[ci] : WEATHER.green;
  return [
    w.title.toLowerCase(),
    w.notes[0],
    ['no boats in', 'one boat in', 'two boats in', 'three boats in'][n],
  ].join(' · ');
}

export function shorten(text, maxWords = 7) {
  const first = String(text ?? '')
    .replace(/\s+/g, ' ')
    .replace(/\(?\b(?:release[ -])?run\s*#?\d+\)?/gi, '')
    .replace(/\b([a-f0-9]{7})[a-f0-9]+\b/gi, '$1')
    .replace(/\b(?:the studio[’']s|the release|has been|was just|currently|as of)\s+/gi, '')
    .replace(/\bmerged as [a-f0-9]{7}\b/gi, 'merged')
    .replace(/\bfrontier research handoff is on the Mac\b.*/i, 'Research handoff on Mac')
    .replace(/\bmarked ready after CI went green\b/i, 'ready after green CI')
    .replace(/\bmerged (?:and deployed to Cloudflare|· deployed)/i, 'merged and deployed')
    .replace(/\breported closed · not confirmed/i, 'closure unconfirmed')
    .replace(/\s+·\s+/g, ' ')
    .trim()
    .split(/[;!?]|[.,:](?=\s|$)|\s[—–]\s/)[0]
    .trim();
  if (!first || maxWords < 1) return '';
  const words = first.split(/\s+/);
  const picked = words.slice(0, maxWords);
  let cut = words.length > maxWords;
  if (cut) {
    while (picked.length > 1 && /^(the|a|an|as|at|in|to|for|and|on|with|of|is|was)$/i.test(picked.at(-1)))
      picked.pop();
    if (/^(merged|deployed|passed|closed|failed|live)$/i.test(picked.at(-1))) cut = false;
  }
  const line = picked.join(' ');
  const limit = Math.min(40, maxWords * 9);
  if (line.length > limit) return `${line.slice(0, limit - 1).replace(/\s+\S*$/, '')}…`;
  return line + (cut ? '…' : '');
}
export function jobWords(j) {
  if (Object.hasOwn(JOBS, j.id)) return JOBS[j.id];
  const title = shorten(j.title || j.id, 3);
  return {
    tag: shorten(j.tag || j.id, 1),
    title,
    notes: [j.state, ...(j.body || [])]
      .map((x) => shorten(x))
      .filter(Boolean)
      .slice(0, 3),
  };
}
export function blockerWords(text, source) {
  const known = BLOCKERS[source.findIndex((u) => u.t === text)];
  if (known) return known;
  const [head, ...rest] = text.split(/:\s+|\s+—\s+/);
  return { label: shorten(head, 3), note: shorten(rest.join(' ') || head.split(/\s+/).slice(3).join(' ')) };
}
const newest = (entries) =>
  [...entries].sort(([a], [b]) => String(b).padStart(5, '0').localeCompare(String(a).padStart(5, '0')));
export function dayLine(entries) {
  return shorten(newest(entries)[0]?.[1], 3);
}
export function landedRows(items, left) {
  const clean = (s) => s.toLowerCase().replace(/[.…]+$/, '');
  const rows = items
    .map((item) => shorten(item, 2))
    .filter((note) => note && clean(note) !== clean(shorten(left, 2)));
  return (rows.length ? rows.slice(0, 3) : [`${items.length} landed`]).map((note) => ({ note }));
}
export function logBullets(entries, max = 3) {
  return newest(entries)
    .slice(0, Math.max(0, Math.min(3, max)))
    .map(([t, x]) => ({ time: shorten(t, 1), note: shorten(x) }));
}
export const COPY = {
  today: 'Today',
  task: 'Task board',
  clip: 'Clipboard: today’s shipment',
  window: 'Window onto the harbour: weather and boats',
  theme: 'Lamp: switch between blue hour and first light',
  soundOn: 'Sound on. Turn sound off',
  soundOff: 'Sound off. Turn sound on',
  mute: 'Turn sound off',
  enable: 'Turn sound on',
  resume: 'Tap to resume sound',
  look: 'Look around the hut',
  stage: 'Stage',
  shipment: 'SHIPMENT',
  blocked: 'BLOCKED BY',
  stamp: 'NOT ACCEPTED',
  boats: 'boats in: ',
  notice: 'HARBOUR NOTICE',
  book: 'Log book',
  landed: 'Landed',
  pending: 'Not yet',
  open: 'open',
  done: 'done',
  close: 'Close',
  earlier: 'earlier',
  later: 'later',
  page: 'page',
  board: 'On the board',
  finished: 'Done',
  walk: 'the older walk',
  hut: 'WaterLine · the foreman’s hut',
  zones: ['Board', 'Window', 'Desk'],
};
