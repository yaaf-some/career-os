// Career OS widget for Scriptable (iOS). Plain JavaScript, no build step.
// Reads GET /api/today with a Cloudflare Access service token kept in the Keychain.
// Keychain keys: careeros.host, careeros.clientId, careeros.clientSecret.
// Job-posting text is shown as text, never run. Setup: docs/runbooks/widget.md.

const KEY_HOST = "careeros.host";
const KEY_ID = "careeros.clientId";
const KEY_SECRET = "careeros.clientSecret";

// Read the three Keychain values. Returns { error } when one is missing.
function readSettings() {
  for (const key of [KEY_HOST, KEY_ID, KEY_SECRET]) {
    if (!Keychain.contains(key)) return { error: `Keychain has no ${key}.` };
  }
  const host = Keychain.get(KEY_HOST)
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
  return {
    host,
    clientId: Keychain.get(KEY_ID).trim(),
    clientSecret: Keychain.get(KEY_SECRET).trim(),
  };
}

// Only the fields the Worker returns (routes/today.ts). Anything else is refused.
function isToday(d) {
  return (
    d !== null &&
    typeof d === "object" &&
    Array.isArray(d.followUpsDue) &&
    Array.isArray(d.openings) &&
    Number.isInteger(d.openingsTotal)
  );
}

// Returns { data } on success, or { error } with one plain line.
async function fetchToday(settings) {
  const req = new Request(`https://${settings.host}/api/today`);
  req.headers = {
    "CF-Access-Client-Id": settings.clientId,
    "CF-Access-Client-Secret": settings.clientSecret,
    Accept: "application/json",
  };
  req.timeoutInterval = 15;

  let text;
  try {
    text = await req.loadString();
  } catch (e) {
    return { error: "Offline or cannot reach the server." };
  }

  const status = req.response ? req.response.statusCode : 0;
  if (status === 401 || status === 403) {
    return { error: `Token refused (HTTP ${status}). Check the Keychain client ID and secret.` };
  }
  if (status === 503) {
    return { error: "Server not configured (HTTP 503). Ask the owner; see the runbook." };
  }
  if (status !== 200) {
    return { error: `Server error (HTTP ${status}).` };
  }

  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { error: "Unexpected response from the server." };
  }
  if (!isToday(data)) return { error: "Unexpected response from the server." };
  return { data };
}

// One plain line of text, shrinking a little before it truncates.
function line(stack, text, size, bold) {
  const t = stack.addText(text);
  t.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.7;
  return t;
}

function summary(d) {
  const due = d.followUpsDue.length;
  const overdue = d.followUpsDue.filter((r) => r.overdue).length;
  return { openings: d.openingsTotal, due, overdue };
}

// The daily key check (optional, so an older Worker still works): its lines, or none.
function keyLines(d) {
  const c = d.credentials;
  if (!c || !Array.isArray(c.lines)) return [];
  return c.lines.filter((l) => typeof l === "string");
}

function keysText(n) {
  return n === 1 ? "1 key needs you" : `${n} keys need you`;
}

function dueText(s) {
  return s.overdue > 0 ? `${s.due} follow-ups due, ${s.overdue} overdue` : `${s.due} follow-ups due`;
}

function stamp() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  return `Updated ${hh}:${mm}`;
}

// Build the widget for the family asked for. Lock-screen families get the fewest words.
function build(family, result, host) {
  const w = new ListWidget();
  if (host) w.url = `https://${host}/`;
  w.setPadding(12, 14, 12, 14);

  if (result.error) {
    line(w, "Career OS", 13, true);
    w.addSpacer(4);
    line(w, result.error, 12, false);
    return w;
  }

  const s = summary(result.data);
  const first = result.data.followUpsDue[0];
  const keys = keyLines(result.data);

  if (family === "accessoryInline") {
    line(w, `${s.openings} openings · ${s.due} follow-ups`, 12, false);
    return w;
  }
  if (family === "accessoryCircular") {
    const t = w.addText(String(s.openings));
    t.font = Font.boldSystemFont(22);
    t.centerAlignText();
    return w;
  }
  if (family === "accessoryRectangular") {
    line(w, `${s.openings} openings waiting`, 13, true);
    line(w, keys.length > 0 ? keysText(keys.length) : dueText(s), 12, false);
    return w;
  }

  if (family === "small") {
    line(w, "Career OS", 12, true);
    w.addSpacer(2);
    const n = w.addText(String(s.openings));
    n.font = Font.boldSystemFont(34);
    line(w, "openings waiting", 12, false);
    w.addSpacer(4);
    line(w, dueText(s), 12, false);
    if (keys.length > 0) line(w, keysText(keys.length), 12, true).textColor = Color.orange();
    return w;
  }

  // medium (and large, which shows the same lines)
  line(w, "Career OS", 12, true);
  w.addSpacer(2);
  line(w, `${s.openings} openings waiting`, 15, true);
  line(w, dueText(s), 12, false);
  w.addSpacer(4);
  if (keys.length > 0) line(w, `Keys: ${keys[0]}`, 11, true).textColor = Color.orange();
  for (const r of result.data.followUpsDue.slice(0, 2)) {
    line(w, `Follow up: ${r.company} · ${r.title}`, 11, false);
  }
  for (const r of result.data.openings.slice(0, 2)) {
    line(w, `Decide: ${r.company} · ${r.title}`, 11, false);
  }
  if (!first && result.data.openings.length === 0 && keys.length === 0) {
    line(w, "Nothing needs you today.", 12, false);
  }
  w.addSpacer();
  const foot = line(w, stamp(), 9, false);
  foot.textColor = Color.gray();
  return w;
}

async function main() {
  const family = config.widgetFamily || "medium";
  const settings = readSettings();
  const result = settings.error ? { error: settings.error } : await fetchToday(settings);
  const widget = build(family, result, settings.host);

  if (config.runsInWidget) {
    Script.setWidget(widget);
  } else if (family === "small") {
    await widget.presentSmall();
  } else {
    await widget.presentMedium();
  }
  Script.complete();
}

// Scriptable runs classic scripts (no top-level await), so the entry point is a promise.
main().catch((e) => {
  const w = new ListWidget();
  line(w, "Career OS", 13, true);
  w.addSpacer(4);
  line(w, "Widget failed to draw. Open the script to see why.", 12, false);
  if (config.runsInWidget) Script.setWidget(w);
  else w.presentMedium();
  Script.complete();
});
