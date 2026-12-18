import { html, raw, type Raw } from "./html.js";
import { layout } from "./layout.js";
import { standingLabel } from "../campaign/factions.js";
import type { CharacterView, GroupsList, GroupView, JournalEvent, LogView, PeopleList, PersonView, PlaceView, PlacesList, QuestsView, SearchView, TodayView } from "./queries.js";
import { QUEST_TABS } from "./queries.js";

const KIND_LABEL: Record<string, string> = { main: "Main goal", local: "Local job", favour: "Favour", side: "Side quest", mystery: "Mystery" };
const hasText = (s: string | null | undefined): s is string => !!s && s.trim().length > 0;

/** What an objective adds beyond its title: nothing if it repeats it, otherwise the rest. */
export function beyondTitle(title: string, objective: string | null | undefined): string | null {
  if (!hasText(objective)) return null;
  const clean = (x: string) => x.trim().replace(/[.\s]+$/, "");
  const t = clean(title);
  const o = objective.trim();
  if (clean(o).toLowerCase() === t.toLowerCase()) return null;
  if (o.toLowerCase().startsWith(t.toLowerCase())) {
    const rest = o.slice(t.length).replace(/^[\s.,;:-]+/, "").trim();
    return rest || null;
  }
  return o;
}

export function loginPage(o: { csrf: string; error?: string; email?: string }): string {
  return layout({
    title: "Sign in",
    body: html`<form class="login" method="post" action="/journal/login">
      <h1>Journal</h1>
      <p class="muted">Sign in to see what your character knows.</p>
      ${o.error ? html`<div class="err" role="alert">${o.error}</div>` : ""}
      <input type="hidden" name="csrf" value="${o.csrf}">
      <label for="email">Email</label>
      <input id="email" name="email" type="email" autocomplete="username" required autofocus value="${o.email ?? ""}">
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required>
      <button class="primary" type="submit">Sign in</button>
    </form>`,
  });
}

export function messagePage(title: string, message: string, o: { q?: string; logoutToken?: string } = {}): string {
  return layout({ title, ...o, body: html`<h1>${title}</h1><p>${message}</p>` });
}

export function campaignPicker(campaigns: Array<{ id: string; name: string }>): string {
  return layout({
    title: "Choose a campaign",
    body: html`<h1>Choose a campaign</h1>
      <ul class="plain">${campaigns.map((c) => html`<li><a href="/journal?campaign=${c.id}">${c.name}</a></li>`)}</ul>`,
  });
}

export function todayPage(v: TodayView, o: { q: string; logoutToken: string }): string {
  const goals = v.quests.filter((q) => q.kind !== "mystery" && q.kind !== "favour");
  const favours = v.quests.filter((q) => q.kind === "favour");
  const mysteries = v.quests.filter((q) => q.kind === "mystery");

  const quest = (q: TodayView["quests"][number]) =>
    html`<li>
      <div class="row"><h3>${q.title}</h3>${q.due ? html`<span class="pill">due ${q.due}</span>` : ""}</div>
      ${beyondTitle(q.title, q.objective) ? html`<p>${beyondTitle(q.title, q.objective)}</p>` : ""}
      ${q.giver ? html`<p class="muted">From ${q.giver}</p>` : ""}
      ${q.owed ? html`<p class="muted">${q.owed === "to_player" ? "You are owed this" : "You owe this"}</p>` : ""}
      ${hasText(q.reward) ? html`<p class="muted">Reward: ${q.reward}</p>` : ""}
      ${hasText(q.notes) ? html`<p class="muted">${q.notes}</p>` : ""}
    </li>`;
  const questSection = (title: string, list: TodayView["quests"]) =>
    list.length ? html`<h2>${title}</h2><div class="card"><ul class="plain">${list.map(quest)}</ul></div>` : "";

  const body = html`
    <h1>${v.campaign}</h1>
    ${v.date
      ? html`<p class="date">${v.date.long}</p>
          <p class="muted">${[v.date.season, v.date.moon && `${v.date.moon} moon`, v.time].filter(Boolean).join(" · ")}</p>`
      : html`<p class="date">Day ${v.day}</p>${v.time ? html`<p class="muted">${v.time}</p>` : ""}`}
    ${v.fight ? html`<div class="banner" role="status">A fight is in progress${v.fight.name ? html`: ${v.fight.name}` : ""}${v.fight.round > 1 ? html` · round ${v.fight.round}` : ""}</div>` : ""}

    ${v.party.length
      ? html`<h2>Party</h2>${v.party.map(
          (p) => html`<div class="card">
            <div class="row"><h3>${p.name}${p.companion ? html` <span class="pill">companion</span>` : ""}</h3>
              <span class="muted">${[p.className && `${p.className}${p.level ? ` ${p.level}` : ""}`, p.hp && `HP ${p.hp}`, p.ac !== null && `AC ${p.ac}`].filter(Boolean).join(" · ")}</span></div>
            ${p.resources.length ? html`<p class="muted">${p.resources.map(([k, val], i) => html`${i ? " · " : ""}${k}: ${val}`)}</p>` : ""}
          </div>`,
        )}`
      : ""}

    ${v.clocks.length
      ? html`<h2>Deadlines</h2><div class="card"><ul class="plain">${v.clocks.map(
          (c) => html`<li><div class="row"><h3>${c.name}</h3>
            <span class="pill${c.daysLeft !== null && c.daysLeft <= 3 ? " bad" : ""}">${[c.due && `${c.due}`, c.daysLeft !== null && (c.daysLeft < 0 ? `${-c.daysLeft} days overdue` : c.daysLeft === 0 ? "today" : `${c.daysLeft} day${c.daysLeft === 1 ? "" : "s"} left`), c.progress].filter(Boolean).join(" · ")}</span></div>
            ${hasText(c.note) ? html`<p class="muted">${c.note}</p>` : ""}</li>`,
        )}</ul></div>`
      : ""}

    ${questSection("Goals", goals)}
    ${questSection("Open mysteries", mysteries)}
    ${questSection("Favours", favours)}

    ${v.standings.length
      ? html`<h2>How you are regarded</h2><div class="card"><ul class="plain">${v.standings.map(
          (s) => html`<li><div class="row"><h3>${s.with}</h3><span class="pill ${s.score < 0 ? "bad" : "good"}">${standingLabel(s.score)} (${s.score > 0 ? `+${s.score}` : s.score})</span></div>
            ${hasText(s.why) ? html`<p class="muted">${s.why}</p>` : ""}</li>`,
        )}</ul></div>`
      : ""}

    ${v.recent.length
      ? html`<h2>Lately</h2><div class="card"><ul class="plain">${v.recent.map(
          (e) => html`<li>${e.date || e.time ? html`<p class="muted">${[e.date, e.time].filter(Boolean).join(" · ")}${e.kind === "retcon" ? " · correction" : ""}</p>` : ""}<p>${e.text}</p></li>`,
        )}</ul></div>`
      : ""}
  `;
  return layout({ title: v.campaign, body, active: "today", q: o.q, logoutToken: o.logoutToken });
}

export function characterPage(c: CharacterView, o: { q: string; logoutToken: string }): string {
  const body = html`
    <h1>${c.name}${c.companion ? html` <span class="pill">companion</span>` : ""}</h1>
    ${hasText(c.identity) ? html`<p class="muted">${c.identity}${c.alignment ? ` · ${c.alignment}` : ""}</p>` : ""}

    <div class="stats">
      ${c.hp ? html`<div><b>${c.hp.current}/${c.hp.max}</b><span>Hit points</span></div>` : ""}
      ${c.ac !== null ? html`<div><b>${c.ac}</b><span>Armour class</span></div>` : ""}
      ${c.speed !== null ? html`<div><b>${c.speed} ft</b><span>Speed</span></div>` : ""}
      ${c.proficiencyBonus ? html`<div><b>${c.proficiencyBonus}</b><span>Proficiency</span></div>` : ""}
    </div>

    ${c.abilities.length ? html`<h2>Abilities</h2><div class="abilities">${c.abilities.map((a) => html`<div><span>${a.key}</span><b>${a.mod}</b><span>${a.score}</span></div>`)}</div>` : ""}

    ${hasText(c.saves) || hasText(c.skills)
      ? html`<h2>What to add to a roll</h2><div class="card">
          ${hasText(c.saves) ? html`<p><b>Saving throws</b><br>${c.saves}</p>` : ""}
          ${hasText(c.skills) ? html`<p><b>Skills</b><br>${c.skills}</p>` : ""}
          <p class="muted">Add the bonus shown for the skill or save; where none is shown, add the ability modifier above.</p>
        </div>`
      : ""}
    ${c.otherProficiencies.length ? html`<div class="card">${c.otherProficiencies.map(([k, v]) => html`<p><b>${k}</b><br>${v}</p>`)}</div>` : ""}

    ${c.attacks.length ? html`<h2>Attacks</h2><div class="card"><ul class="plain">${c.attacks.map((a) => html`<li>${a}</li>`)}</ul></div>` : ""}
    ${c.features.length ? html`<h2>Features</h2><div class="card"><ul class="plain">${c.features.map((f) => html`<li>${f}</li>`)}</ul></div>` : ""}

    ${c.inventory.length
      ? html`<h2>Carrying</h2><div class="card"><table><tbody>${c.inventory.map(
          (i) => html`<tr><td>${i.name}${i.notes ? html`<br><span class="muted">${i.notes}</span>` : ""}</td><td style="text-align:right">${i.qty > 1 ? `×${i.qty}` : ""}</td></tr>`,
        )}</tbody></table></div>`
      : ""}
    ${c.resources.length ? html`<div class="card">${c.resources.map(([k, v]) => html`<p><b>${k}</b>: ${v}</p>`)}</div>` : ""}
    ${hasText(c.carrying) ? html`<details class="card"><summary>Notes on what you are carrying</summary><p>${c.carrying}</p></details>` : ""}

    ${hasText(c.backstory) ? html`<h2>Backstory</h2><div class="card"><p>${c.backstory}</p></div>` : ""}
    ${hasText(c.appearance) || hasText(c.personality)
      ? html`<h2>Appearance and manner</h2><div class="card">${hasText(c.appearance) ? html`<p>${c.appearance}</p>` : ""}${hasText(c.personality) ? html`<p>${c.personality}</p>` : ""}</div>`
      : ""}
    ${c.notoriety ? html`<p class="muted">Notoriety: ${c.notoriety}</p>` : ""}

    ${c.others.length
      ? html`<h2>Others in the party</h2><ul class="plain">${c.others.map((r) => html`<li><a href="/journal/character?name=${encodeURIComponent(r.name)}${o.q ? raw(`&amp;${o.q.slice(1)}`) : ""}">${r.name}</a>${r.companion ? html` <span class="pill">companion</span>` : ""}</li>`)}</ul>`
      : ""}
  `;
  return layout({ title: c.name, body, active: "character", q: o.q, logoutToken: o.logoutToken });
}

export type { Raw };


// ---------------------------------------------------------------------------
// People, places and groups
// ---------------------------------------------------------------------------

type PageOpts = { q: string; logoutToken: string };

const signedScore = (n: number) => (n > 0 ? `+${n}` : `${n}`);
const standingText = (score: number) => `${standingLabel(score)} (${signedScore(score)})`;
const link = (base: string, name: string, q: string) => `${base}/${encodeURIComponent(name)}${q}`;

const NOT_READY = html`<div class="card"><p>Claude is still going through your notes to work out who and what your character knows. Check back after your next session.</p></div>`;

function eventList(list: JournalEvent[], heading = "What has happened"): Raw | "" {
  return list.length
    ? html`<h2>${heading}</h2><div class="card"><ul class="plain">${list.map(
        (e) => html`<li>${e.date || e.time ? html`<p class="muted">${[e.date, e.time].filter(Boolean).join(" · ")}${e.kind === "retcon" ? " · correction" : ""}</p>` : ""}<p>${e.text}</p></li>`,
      )}</ul></div>`
    : "";
}

function standingBlock(who: string, standing: { score: number; why: string | null } | null): Raw | "" {
  return standing
    ? html`<h2>How they regard you</h2><div class="card"><div class="row"><h3>${who}</h3><span class="pill ${standing.score < 0 ? "bad" : "good"}">${standingText(standing.score)}</span></div>${hasText(standing.why) ? html`<p class="muted">${standing.why}</p>` : ""}</div>`
    : "";
}

export function peoplePage(v: PeopleList, o: PageOpts): string {
  const item = (p: { name: string; role: string | null }) =>
    html`<li><div class="row"><h3><a href="${link("/journal/people", p.name, o.q)}">${p.name}</a></h3>${hasText(p.role) ? html`<span class="muted">${p.role}</span>` : ""}</div></li>`;
  const body = !v.ready
    ? html`<h1>People</h1>${NOT_READY}`
    : html`<h1>People</h1>
        ${v.met.length ? html`<h2>People you have met</h2><div class="card"><ul class="plain">${v.met.map(item)}</ul></div>` : ""}
        ${v.heardOf.length ? html`<h2>People you have heard of</h2><div class="card"><ul class="plain">${v.heardOf.map(item)}</ul></div>` : ""}
        ${!v.met.length && !v.heardOf.length ? html`<p class="muted">Nobody yet.</p>` : ""}`;
  return layout({ title: "People", body, active: "people", ...o });
}

export function personPage(v: PersonView, o: PageOpts): string {
  const body = html`
    <a class="back" href="/journal/people${o.q}">← People</a>
    <h1>${v.name}</h1>
    <p class="muted">${hasText(v.role) ? `${v.role} · ` : ""}${v.met ? "You have met" : "You have only heard of"}</p>
    ${hasText(v.description) ? html`<div class="card"><p>${v.description}</p></div>` : ""}
    ${hasText(v.appearance) ? html`<h2>Appearance</h2><div class="card"><p>${v.appearance}</p></div>` : ""}
    ${hasText(v.manner) ? html`<h2>Manner</h2><div class="card"><p>${v.manner}</p></div>` : ""}
    ${hasText(v.notes) ? html`<h2>Right now</h2><div class="card"><p>${v.notes}</p></div>` : ""}
    ${eventList(v.events)}
  `;
  return layout({ title: v.name, body, active: "people", ...o });
}

export function placesPage(v: PlacesList, o: PageOpts): string {
  const item = (p: { name: string; kind: string; inside?: string | null }) =>
    html`<li><div class="row"><h3><a href="${link("/journal/places", p.name, o.q)}">${p.name}</a></h3><span class="muted">${p.kind === "other" ? "" : p.kind}${p.inside ? `${p.kind === "other" ? "" : " · "}in ${p.inside}` : ""}</span></div></li>`;
  const body = !v.ready
    ? html`<h1>Places</h1>${NOT_READY}`
    : html`<h1>Places</h1>
        ${v.visited.length ? html`<h2>Places you have been</h2><div class="card"><ul class="plain">${v.visited.map(item)}</ul></div>` : ""}
        ${v.named.length ? html`<h2>Places you have heard of</h2><div class="card"><ul class="plain">${v.named.map(item)}</ul></div>` : ""}
        ${!v.visited.length && !v.named.length ? html`<p class="muted">Nowhere yet.</p>` : ""}`;
  return layout({ title: "Places", body, active: "places", ...o });
}

export function placePage(v: PlaceView, o: PageOpts): string {
  const body = html`
    <a class="back" href="/journal/places${o.q}">← Places</a>
    <h1>${v.name}</h1>
    <p class="muted">${[v.kind === "other" ? null : v.kind, v.inside && `in ${v.inside}`, v.visited ? "You have been here" : "You have only heard of it"].filter(Boolean).join(" · ")}</p>
    ${hasText(v.description) ? html`<div class="card"><p>${v.description}</p></div>` : ""}
    ${hasText(v.notes) ? html`<h2>Right now</h2><div class="card"><p>${v.notes}</p></div>` : ""}
    ${v.contains.length ? html`<h2>Inside</h2><div class="card"><ul class="plain">${v.contains.map((c) => html`<li><a href="${link("/journal/places", c.name, o.q)}">${c.name}</a></li>`)}</ul></div>` : ""}
    ${standingBlock(v.name, v.standing)}
    ${eventList(v.events)}
  `;
  return layout({ title: v.name, body, active: "places", ...o });
}

export function groupsPage(v: GroupsList, o: PageOpts): string {
  const item = (g: { name: string; kind: string; standing: number | null }) =>
    html`<li><div class="row"><h3><a href="${link("/journal/groups", g.name, o.q)}">${g.name}</a></h3><span class="muted">${[g.kind === "faction" ? null : g.kind, g.standing !== null ? standingText(g.standing) : null].filter(Boolean).join(" · ")}</span></div></li>`;
  const body = !v.ready
    ? html`<h1>Groups</h1>${NOT_READY}`
    : html`<h1>Groups</h1>
        ${v.known.length ? html`<h2>Groups you have dealt with</h2><div class="card"><ul class="plain">${v.known.map(item)}</ul></div>` : ""}
        ${v.named.length ? html`<h2>Groups you have heard of</h2><div class="card"><ul class="plain">${v.named.map(item)}</ul></div>` : ""}
        ${!v.known.length && !v.named.length ? html`<p class="muted">None yet.</p>` : ""}`;
  return layout({ title: "Groups", body, active: "groups", ...o });
}

export function groupPage(v: GroupView, o: PageOpts): string {
  const body = html`
    <a class="back" href="/journal/groups${o.q}">← Groups</a>
    <h1>${v.name}</h1>
    <p class="muted">${[v.kind === "faction" ? null : v.kind, v.known ? "You have dealt with them" : "You have only heard of them"].filter(Boolean).join(" · ")}</p>
    ${hasText(v.description) ? html`<div class="card"><p>${v.description}</p></div>` : ""}
    ${hasText(v.notes) ? html`<h2>Right now</h2><div class="card"><p>${v.notes}</p></div>` : ""}
    ${standingBlock(v.name, v.standing)}
    ${eventList(v.events)}
  `;
  return layout({ title: v.name, body, active: "groups", ...o });
}


// ---------------------------------------------------------------------------
// Log, quests and search
// ---------------------------------------------------------------------------

const KIND_NAME: Record<string, string> = { scene: "Story", discovery: "Discovery", combat: "Fight", rest: "Rest", travel: "Travel", roll: "Roll", note: "Note", retcon: "Correction" };

/** "" or "?a=1&b=2" from the pairs that have a value. */
function query(pairs: Record<string, string | number | null | undefined>): string {
  const parts = Object.entries(pairs).filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join("&")}` : "";
}
const campaignOf = (q: string) => (q.startsWith("?campaign=") ? q.slice("?campaign=".length) : "");

export function logPage(v: LogView, o: PageOpts): string {
  const campaign = campaignOf(o.q);
  const f = v.filter;
  const href = (page: number) => `/journal/log${query({ campaign, kind: f.kind, person: f.person, place: f.place, page: page > 1 ? page : null })}`;
  const select = (name: string, label: string, any: string, options: string[], selected: string | null, display: (x: string) => string = (x) => x) =>
    html`<div><label for="f-${name}">${label}</label><select id="f-${name}" name="${name}"><option value="">${any}</option>${options.map((x) => html`<option value="${x}"${x === selected ? raw(" selected") : ""}>${display(x)}</option>`)}</select></div>`;

  const body = html`
    <h1>Log</h1>
    <details class="card filter-box"${v.filtered ? raw(" open") : ""}>
      <summary>Filter the log${v.filtered ? " (on)" : ""}</summary>
      <form class="filters" method="get" action="/journal/log">
        ${campaign ? html`<input type="hidden" name="campaign" value="${campaign}">` : ""}
        ${select("kind", "Kind", "Everything", v.options.kinds, f.kind, (k) => KIND_NAME[k] ?? k)}
        ${select("person", "Person", "Anyone", v.options.people, f.person)}
        ${select("place", "Place", "Anywhere", v.options.places, f.place)}
        <button type="submit">Filter</button>
      </form>
    </details>
    ${v.filtered ? html`<p><a href="/journal/log${query({ campaign })}">Clear filters</a></p>` : ""}
    ${v.groups.length
      ? v.groups.map(
          (g) => html`<h2>${g.heading}</h2><div class="card"><ul class="plain">${g.entries.map(
            (e) => html`<li><p class="muted">${[e.time, e.kind !== "scene" ? KIND_NAME[e.kind] ?? e.kind : null].filter(Boolean).join(" · ")}</p><p>${e.text}</p></li>`,
          )}</ul></div>`,
        )
      : html`<p class="muted">${v.filtered || v.page > 1 ? "Nothing matches." : "Nothing has happened yet."}</p>`}
    ${v.hasNewer || v.hasOlder
      ? html`<div class="pager"><span>${v.hasNewer ? html`<a href="${href(v.page - 1)}">← Newer</a>` : ""}</span><span>${v.hasOlder ? html`<a href="${href(v.page + 1)}">Older →</a>` : ""}</span></div>`
      : ""}
  `;
  return layout({ title: "Log", body, active: "log", ...o });
}

const TAB_NAME: Record<string, string> = { goals: "Goals", mysteries: "Mysteries", favours: "Favours", finished: "Finished" };

export function questsPage(v: QuestsView, o: PageOpts): string {
  const campaign = campaignOf(o.q);
  const card = (q: QuestsView["items"][number]) =>
    html`<li>
      <div class="row"><h3>${q.title}</h3>${q.status !== "active" ? html`<span class="pill ${q.status === "completed" ? "good" : "bad"}">${q.status}</span>` : q.due ? html`<span class="pill">due ${q.due}</span>` : ""}</div>
      ${beyondTitle(q.title, q.objective) ? html`<p>${beyondTitle(q.title, q.objective)}</p>` : ""}
      ${q.giver ? html`<p class="muted">From ${q.giver}</p>` : ""}
      ${hasText(q.reward) ? html`<p class="muted">Reward: ${q.reward}</p>` : ""}
      ${hasText(q.notes) ? html`<p class="muted">${q.notes}</p>` : ""}
    </li>`;
  const group = (title: string, list: QuestsView["items"]) => (list.length ? html`<h2>${title}</h2><div class="card"><ul class="plain">${list.map(card)}</ul></div>` : "");

  let content: Raw | "";
  if (v.tab === "favours") {
    content = html`${group("You are owed", v.items.filter((i) => i.owed === "to_player"))}${group("You owe", v.items.filter((i) => i.owed === "from_player"))}${group("Favours", v.items.filter((i) => !i.owed))}`;
  } else {
    content = group(TAB_NAME[v.tab]!, v.items);
  }
  const body = html`
    <h1>Quests</h1>
    <div class="tabs" role="tablist">${QUEST_TABS.map((t) => html`<a href="/journal/quests${query({ campaign, tab: t === "goals" ? null : t })}"${t === v.tab ? raw(' aria-current="page"') : ""}>${TAB_NAME[t]} (${v.counts[t]})</a>`)}</div>
    ${v.items.length ? content : html`<p class="muted">${v.tab === "finished" ? "Nothing finished yet." : "Nothing here right now."}</p>`}
  `;
  return layout({ title: "Quests", body, active: "quests", ...o });
}

export function searchPage(v: SearchView, o: PageOpts): string {
  const campaign = campaignOf(o.q);
  const total = v.people.length + v.places.length + v.groups.length + v.quests.length + v.events.length;
  const section = (title: string, items: Raw[]) => (items.length ? html`<h2>${title}</h2><div class="card"><ul class="plain">${items}</ul></div>` : "");
  const body = html`
    <h1>Search</h1>
    <form class="search" method="get" action="/journal/search" role="search">
      ${campaign ? html`<input type="hidden" name="campaign" value="${campaign}">` : ""}
      <input type="search" name="q" value="${v.query}" placeholder="A name, a place, a thing" aria-label="Search" maxlength="100" autofocus>
      <button type="submit">Search</button>
    </form>
    ${v.query && !v.ready ? html`<p class="muted">People, places and groups can't be searched until Claude has finished going through your notes.</p>` : ""}
    ${v.query && total === 0 ? html`<p class="muted">Nothing found for “${v.query}”.</p>` : ""}
    ${section("People", v.people.map((p) => html`<li><div class="row"><h3><a href="${link("/journal/people", p.name, o.q)}">${p.name}</a></h3><span class="muted">${[p.role, p.met ? null : "heard of"].filter(Boolean).join(" · ")}</span></div></li>`))}
    ${section("Places", v.places.map((p) => html`<li><div class="row"><h3><a href="${link("/journal/places", p.name, o.q)}">${p.name}</a></h3><span class="muted">${[p.kind === "other" ? null : p.kind, p.visited ? null : "heard of"].filter(Boolean).join(" · ")}</span></div></li>`))}
    ${section("Groups", v.groups.map((g) => html`<li><div class="row"><h3><a href="${link("/journal/groups", g.name, o.q)}">${g.name}</a></h3><span class="muted">${[g.kind === "faction" ? null : g.kind, g.known ? null : "heard of"].filter(Boolean).join(" · ")}</span></div></li>`))}
    ${section("Quests", v.quests.map((q) => html`<li><div class="row"><h3><a href="/journal/quests${query({ campaign, tab: q.status !== "active" ? "finished" : q.kind === "mystery" ? "mysteries" : q.kind === "favour" ? "favours" : null })}">${q.title}</a></h3><span class="muted">${q.status === "active" ? KIND_LABEL[q.kind] ?? q.kind : q.status}</span></div></li>`))}
    ${section("In the log", v.events.map((e) => html`<li>${e.date || e.time ? html`<p class="muted">${[e.date, e.time].filter(Boolean).join(" · ")}${e.kind === "retcon" ? " · correction" : ""}</p>` : ""}<p>${e.text}</p></li>`))}
  `;
  return layout({ title: v.query ? `Search: ${v.query}` : "Search", body, active: "search", ...o });
}
