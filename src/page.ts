/** The review page. __DATA__ is replaced with JSON. It has no outside resources, and its CSP blocks any. */
export const PAGE = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Jobs to review</title>
<style>
:root { color-scheme: light dark; --bg: #f6f7f6; --card: #fff; --text: #1d2420; --muted: #5b665f; --line: #dde2de; --main: #17694a; --on-main: #fff; --soft: #e6f1ec; --warn: #8a4b08; --warn-bg: #fdf1e1; }
@media (prefers-color-scheme: dark) { :root { --bg: #141816; --card: #1d2320; --text: #e8edea; --muted: #a3aea8; --line: #343d38; --main: #7cd0ab; --on-main: #10241b; --soft: #22372e; --warn: #f0bd7f; --warn-bg: #38290f; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.5 system-ui, sans-serif; }
main { max-width: 780px; margin: 0 auto; padding: 2.5rem 1rem 4rem; }
h1 { font-size: 1.75rem; line-height: 1.2; margin: 0 0 .35rem; }
.intro { color: var(--muted); margin: 0 0 1.5rem; }
.tabs { display: flex; flex-wrap: wrap; gap: .5rem; margin-bottom: 1rem; }
button, .button { font: inherit; font-weight: 600; min-height: 44px; padding: .5rem 1rem; border-radius: 8px; border: 1px solid var(--line); background: var(--card); color: var(--text); cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; }
button:hover, .button:hover { border-color: var(--main); }
.tabs [aria-pressed="true"] { background: var(--soft); border-color: var(--main); }
.primary { background: var(--main); border-color: var(--main); color: var(--on-main); }
:focus-visible { outline: 3px solid var(--main); outline-offset: 2px; }
article { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 1.25rem; margin-bottom: 1rem; }
.top { display: flex; justify-content: space-between; gap: 1rem; align-items: flex-start; }
h2 { font-size: 1.15rem; line-height: 1.3; margin: 0; overflow-wrap: anywhere; }
.where { color: var(--muted); margin: .2rem 0 0; }
.score { text-align: right; white-space: nowrap; font-weight: 700; font-size: 1.35rem; line-height: 1.1; }
.score span { display: block; font-size: .8rem; font-weight: 400; color: var(--muted); margin-top: .2rem; }
h3 { font-size: .95rem; margin: 1rem 0 .25rem; }
ul { margin: 0; padding-left: 1.2rem; }
li { margin: .2rem 0; overflow-wrap: anywhere; }
.warn { background: var(--warn-bg); color: var(--warn); border-radius: 8px; padding: .6rem .8rem; margin: 1rem 0 0; }
details { margin-top: 1rem; border-top: 1px solid var(--line); padding-top: .75rem; }
summary { cursor: pointer; font-weight: 600; min-height: 32px; }
.draft { padding: .5rem 0 0; }
.draft h4 { font-size: 1.1rem; margin: 0; }
.draft h5 { font-size: .95rem; margin: 1rem 0 .25rem; color: var(--main); }
.draft h6 { font-size: .95rem; margin: .8rem 0 0; }
.draft p { margin: .2rem 0; }
.actions { display: flex; flex-wrap: wrap; gap: .5rem; margin-top: 1rem; }
.empty { text-align: center; color: var(--muted); padding: 3rem 1rem; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
@media (max-width: 520px) { .actions > * { flex: 1 1 100%; justify-content: center; } }
</style>
</head>
<body>
<main>
<h1>Jobs to review</h1>
<p class="intro" id="intro"></p>
<div class="tabs" id="tabs" role="group" aria-label="Show jobs"></div>
<div id="list"></div>
<p class="sr" id="said" role="status"></p>
</main>
<script type="application/json" id="data">__DATA__</script>
<script>
const data = JSON.parse(document.getElementById("data").textContent);
const KEY = "job-review-status";
let marks = {};
try { marks = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
let view = "review";

// Everything is added as text, never as HTML: postings are written by strangers.
function el(tag, props, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}
const statusOf = (job) => (data.can_mark && marks[job.id]) || job.status;
const say = (text) => { document.getElementById("said").textContent = text; };

function mark(job, status) {
  marks[job.id] = status;
  try { localStorage.setItem(KEY, JSON.stringify(marks)); } catch {}
  say(job.title + " moved to " + names[status]);
  render();
}

function draftView(text) {
  const box = el("div", { className: "draft" });
  let list = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("- ")) {
      if (!list) box.append((list = el("ul", {})));
      list.append(el("li", {}, line.slice(2)));
      continue;
    }
    list = null;
    const heading = /^(#{1,3}) (.+)/.exec(line);
    if (heading) box.append(el("h" + (heading[1].length + 3), {}, heading[2]));
    else if (line.trim()) box.append(el("p", {}, line));
  }
  return box;
}

function bullets(title, items) {
  return items && items.length ? el("div", {}, el("h3", {}, title), el("ul", {}, ...items.map((i) => el("li", {}, i)))) : null;
}

function card(job) {
  const status = statusOf(job);
  const actions = el("div", { className: "actions" });
  if (/^https:\/\//.test(job.url)) {
    const link = el("a", { className: "button" + (status === "review" ? " primary" : ""), href: job.url, target: "_blank", rel: "noopener noreferrer" }, "Open job posting");
    link.append(el("span", { className: "sr" }, " for " + job.title));
    actions.append(link);
  }
  if (job.folder) actions.append(el("a", { className: "button", href: job.folder }, "Open resume folder"));
  if (job.draft) {
    const copy = el("button", { type: "button" }, "Copy resume");
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(job.draft); copy.textContent = "Copied"; } catch { copy.textContent = "Could not copy"; }
      say(copy.textContent);
      setTimeout(() => { copy.textContent = "Copy resume"; }, 2000);
    };
    actions.append(copy);
  }
  if (data.can_mark) {
    const button = (text, to) => { const b = el("button", { type: "button" }, text); b.onclick = () => mark(job, to); return b; };
    if (status === "review") actions.append(button("I applied", "applied"), button("Not interested", "skipped"));
    else actions.append(button("Move back to review", "review"));
  }
  const score = el("div", { className: "score" }, Math.round(job.score * 10) / 10 + "%", el("span", {}, "match"));
  return el("article", {},
    el("div", { className: "top" }, el("div", {}, el("h2", {}, job.title), el("p", { className: "where" }, [job.company, job.location].filter(Boolean).join(", "))), score),
    job.note ? el("p", { className: "warn" }, job.note) : null,
    job.not_met.length > 5
      ? el("details", {}, el("summary", {}, "What you're missing or only partly have (" + job.not_met.length + ")"), el("ul", {}, ...job.not_met.map((i) => el("li", {}, i))))
      : bullets("What you're missing or only partly have", job.not_met),
    job.draft ? el("details", {}, el("summary", {}, "Read the tailored resume"), draftView(job.draft)) : null,
    actions);
}

const names = { review: "To review", applied: "Applied", skipped: "Not interested", low: "Not a match" };
const empty = { review: "Nothing to review right now. New matches will show up here.", applied: "Jobs you've applied to will show up here.", skipped: "Jobs you pass on will show up here.", low: "Jobs that scored too low will show up here." };

function render() {
  const count = (s) => data.jobs.filter((j) => statusOf(j) === s).length;
  const n = count("review");
  document.getElementById("intro").textContent = (n === 1 ? "1 job is" : n + " jobs are") + " ready for you to review. Read each resume, then apply on the company's site. Nothing has been sent for you.";
  const shown = Object.keys(names).filter((s) => s === "review" || count(s) || (data.can_mark && s !== "low"));
  if (!shown.includes(view)) view = "review";
  const focused = document.activeElement && document.activeElement.dataset.tab;
  document.getElementById("tabs").replaceChildren(...shown.map((s) => {
    const tab = el("button", { type: "button" }, names[s] + " (" + count(s) + ")");
    tab.dataset.tab = s;
    tab.setAttribute("aria-pressed", String(s === view));
    tab.onclick = () => { view = s; render(); };
    return tab;
  }));
  if (focused) document.querySelector('[data-tab="' + view + '"]').focus();
  const jobs = data.jobs.filter((j) => statusOf(j) === view).sort((a, b) => b.score - a.score);
  document.getElementById("list").replaceChildren(...(jobs.length ? jobs.map(card) : [el("p", { className: "empty" }, empty[view])]));
}
render();
</script>
</body>
</html>
`;
