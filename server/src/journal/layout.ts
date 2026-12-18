import { html, raw, type Raw } from "./html.js";

const CSS = `
:root { color-scheme: light dark; --bg:#f6f5f2; --card:#fff; --fg:#1d1b18; --muted:#6b665e; --line:#dedacf; --accent:#7a2e1d; --soft:#efece4; --warn:#8a5a00; --bad:#b3261e; }
@media (prefers-color-scheme: dark) { :root { --bg:#16140f; --card:#211e18; --fg:#f0ece3; --muted:#a39d90; --line:#3a352b; --accent:#d98a6c; --soft:#2a2620; --warn:#e6b450; --bad:#f2b8b5; } }
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { margin:0; background:var(--bg); color:var(--fg); font:16px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; }
a { color:var(--accent); }
a:focus-visible, button:focus-visible, input:focus-visible, summary:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
header.top { position:sticky; top:0; z-index:2; background:var(--card); border-bottom:1px solid var(--line); }
nav { display:flex; align-items:center; gap:0; max-width:760px; margin:0 auto; padding:6px 6px; overflow-x:auto; white-space:nowrap; font-size:.95rem; }
nav.second { padding-top:0; padding-bottom:4px; font-size:.9rem; }
nav.second a { padding:4px 8px; color:var(--muted); }
nav.second a[aria-current="page"] { color:var(--fg); }
nav a { padding:8px 8px; border-radius:8px; text-decoration:none; color:var(--fg); }
nav a[aria-current="page"] { background:var(--soft); font-weight:600; }
footer.end { max-width:760px; margin:8px auto 48px; padding:0 16px; }
footer.end button { background:none; border:0; color:var(--muted); font:inherit; padding:8px 0; cursor:pointer; text-decoration:underline; }
main { max-width:760px; margin:0 auto; padding:16px; }
h1 { font-size:1.45rem; margin:8px 0 2px; line-height:1.25; }
h2 { font-size:1.05rem; margin:28px 0 8px; text-transform:uppercase; letter-spacing:.05em; color:var(--muted); }
h3 { font-size:1rem; margin:0; }
p { margin:6px 0; }
.muted { color:var(--muted); }
.date { font-size:1.05rem; }
.card { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:12px 14px; margin:8px 0; }
.banner { border:1px solid var(--warn); color:var(--warn); border-radius:12px; padding:10px 14px; margin:12px 0; font-weight:600; }
.row { display:flex; justify-content:space-between; gap:12px; align-items:baseline; flex-wrap:wrap; }
.pill { display:inline-block; padding:1px 9px; border-radius:99px; background:var(--soft); color:var(--muted); font-size:.82rem; }
.pill.bad { color:var(--bad); } .pill.good { color:var(--accent); }
ul.plain { list-style:none; margin:0; padding:0; }
ul.plain li { padding:10px 0; border-top:1px solid var(--line); }
ul.plain li:first-child { border-top:0; }
table { width:100%; border-collapse:collapse; }
th, td { text-align:left; padding:6px 8px; border-bottom:1px solid var(--line); vertical-align:top; }
th { color:var(--muted); font-weight:600; font-size:.85rem; }
.abilities { display:grid; grid-template-columns:repeat(3, 1fr); gap:8px; }
.abilities div { text-align:center; background:var(--card); border:1px solid var(--line); border-radius:12px; padding:8px 4px; }
.abilities b { display:block; font-size:1.3rem; } .abilities span { color:var(--muted); font-size:.82rem; }
@media (min-width:560px) { .abilities { grid-template-columns:repeat(6, 1fr); } }
details.filter-box summary { cursor:pointer; font-weight:600; padding:2px 0; }
form.filters { display:grid; grid-template-columns:1fr; gap:8px; margin:12px 0; }
@media (min-width:560px) { form.filters { grid-template-columns:repeat(3, 1fr) auto; align-items:end; } }
form.filters label { margin:0 0 2px; }
select, input[type=search] { width:100%; padding:9px 10px; font:inherit; color:inherit; background:var(--card); border:1px solid var(--line); border-radius:8px; }
form.filters button, form.search button { padding:9px 16px; font:inherit; font-weight:600; color:#fff; background:var(--accent); border:0; border-radius:8px; cursor:pointer; }
form.search { display:flex; gap:8px; margin:12px 0; }
.tabs { display:flex; flex-wrap:wrap; gap:6px; margin:12px 0; }
.tabs a { padding:6px 12px; border-radius:99px; background:var(--soft); color:var(--fg); text-decoration:none; font-size:.92rem; }
.tabs a[aria-current="page"] { background:var(--accent); color:#fff; }
.pager { display:flex; justify-content:space-between; margin:16px 0; }
.back { display:inline-block; margin:4px 0; font-size:.9rem; }
.stats { display:flex; flex-wrap:wrap; gap:8px; margin:12px 0; }
.stats div { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:8px 14px; min-width:84px; }
.stats b { display:block; font-size:1.15rem; } .stats span { color:var(--muted); font-size:.8rem; }
form.login { max-width:380px; margin:12vh auto 0; }
label { display:block; margin:14px 0 4px; font-size:.9rem; }
input[type=email], input[type=password] { width:100%; padding:10px 12px; font:inherit; color:inherit; background:transparent; border:1px solid var(--line); border-radius:8px; }
button.primary { width:100%; margin-top:20px; padding:11px; font:inherit; font-weight:600; color:#fff; background:var(--accent); border:0; border-radius:8px; cursor:pointer; }
.err { margin:0 0 12px; padding:10px 12px; color:var(--bad); border:1px solid var(--bad); border-radius:8px; font-size:.9rem; }
@media print { header.top { display:none; } body { background:#fff; color:#000; } .card, .abilities div, .stats div { border-color:#999; } }
`;

export type NavKey = "today" | "people" | "places" | "groups" | "character" | "quests" | "log" | "search";

/** Wrap a page body in the document shell. `q` is "" or "?campaign=<id>" and keeps the chosen campaign in links. */
export function layout(o: { title: string; body: Raw; active?: NavKey; q?: string; logoutToken?: string }): string {
  const q = o.q ?? "";
  const link = (key: NavKey, href: string, label: string) =>
    html`<a href="${href}${q}"${o.active === key ? raw(' aria-current="page"') : ""}>${label}</a>`;
  const nav = o.logoutToken
    ? html`<header class="top"><nav aria-label="Journal">
        ${link("today", "/journal", "Today")}
        ${link("people", "/journal/people", "People")}
        ${link("places", "/journal/places", "Places")}
        ${link("groups", "/journal/groups", "Groups")}
        ${link("character", "/journal/character", "Character")}
      </nav>
      <nav class="second" aria-label="More">
        ${link("quests", "/journal/quests", "Quests")}
        ${link("log", "/journal/log", "Log")}
        ${link("search", "/journal/search", "Search")}
      </nav></header>`
    : "";
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${o.title}</title>
<style>${raw(CSS)}</style>
</head>
<body>
${nav}
<main>${o.body}</main>
${o.logoutToken ? html`<footer class="end"><form method="post" action="/journal/logout"><input type="hidden" name="csrf" value="${o.logoutToken}"><button type="submit">Sign out</button></form></footer>` : ""}
</body>
</html>`.value;
}
