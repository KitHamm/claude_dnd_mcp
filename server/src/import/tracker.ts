/*
 * Parser for the markdown campaign tracker that Claude kept during early play in plain chat
 * (a markdown campaign tracker). It reads only what the tracker already records, which is
 * everything the player has discovered. It never produces hidden information.
 */

export type ParsedItem = { name: string; qty: number; notes?: string };

export type ParsedCharacter = {
  name: string;
  race?: string;
  className?: string;
  level?: number;
  background?: string;
  appearance?: string;
  abilities: Record<string, number>;
  hpCurrent?: number;
  hpMax?: number;
  armorClass?: number;
  speed?: number;
  proficiencies: Record<string, unknown>;
  features: string[];
  gear: ParsedItem[];
  resources: Record<string, unknown>;
};

export type ParsedNpc = { name: string; role: string; attitude: string; knows: string; missing: boolean };
export type ParsedLocation = {
  name: string;
  description: string;
  knownState: "named" | "visited";
  kind: "town" | "settlement" | "poi" | "dungeon" | "road" | "wilderness" | "building" | "other";
  parent?: string;
};
export type ParsedJournalEntry = { when: string; text: string; day: number | null; time: string | null };

export type ParsedTracker = {
  intro?: string;
  day?: number;
  time?: string;
  where?: string;
  doingNow?: string;
  companions: string[];
  character?: ParsedCharacter;
  npcs: ParsedNpc[];
  locations: ParsedLocation[];
  known: string[];
  questions: string[];
  direction?: string;
  /** The numbered "Immediate leads", as written. */
  leads: Array<{ text: string; dueDay?: number }>;
  /** A "Deadline:" sentence naming a campaign day. */
  deadline?: { name: string; dueDay: number; note: string };
  tone?: string;
  /** Oldest first. */
  journal: ParsedJournalEntry[];
};

const clean = (s: string) =>
  s
    .replace(/&#32;/g, " ")
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .trim();

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/^the\s+/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Split "## Heading" sections. Keys are lower-cased headings. */
function sections(md: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let current: string | undefined;
  for (const line of md.split(/\r?\n/)) {
    const h = /^##\s+(.+?)\s*$/.exec(line);
    if (h) {
      current = h[1]!.toLowerCase();
      out.set(current, []);
    } else if (current) {
      out.get(current)!.push(line);
    }
  }
  return out;
}

/** Every markdown table in a block of lines: { header, rows }. */
function tables(lines: string[]): Array<{ header: string[]; rows: string[][] }> {
  const result: Array<{ header: string[]; rows: string[][] }> = [];
  let block: string[][] = [];
  const flush = () => {
    if (block.length >= 2) result.push({ header: block[0]!, rows: block.slice(1) });
    block = [];
  };
  for (const line of lines) {
    const t = line.trim();
    if (!t.startsWith("|")) {
      flush();
      continue;
    }
    const cells = t
      .replace(/\\\|/g, "\u0000")
      .replace(/^\||\|$/g, "")
      .split("|")
      .map((c) => clean(c.replace(/\u0000/g, "|")));
    if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue; // separator row
    block.push(cells);
  }
  flush();
  return result;
}

const bullets = (lines: string[]) =>
  lines
    .map((l) => /^\s*[-*]\s+(.*)$/.exec(l)?.[1])
    .filter((l): l is string => !!l)
    .map(clean)
    .filter(Boolean);

/** Split on commas that are not inside parentheses. */
function splitTopLevel(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  parts.push(cur);
  return parts.map((p) => p.trim()).filter(Boolean);
}

export function parseWhen(when: string): { day: number | null; time: string | null } {
  const m = /^Day\s+(\d+)\s*(?:,\s*(.+))?$/i.exec(when.trim());
  return m ? { day: Number(m[1]), time: m[2]?.trim() || null } : { day: null, time: null };
}

function parseGear(line: string): ParsedItem[] {
  return splitTopLevel(line.replace(/\.$/, ""))
    .map((raw) => raw.replace(/^and\s+/i, ""))
    .map((raw) => {
      const paren = /^(.*?)\s*\((.*)\)\s*$/.exec(raw);
      let name = (paren ? paren[1]! : raw).trim();
      const notes = paren?.[2]?.trim();
      let qty = 1;
      const q = /^(\d+)\s+(.+)$/.exec(name);
      if (q) {
        qty = Number(q[1]);
        name = q[2]!;
      }
      return { name, qty, ...(notes && { notes }) };
    });
}

function parseCharacter(lines: string[], statusHealth?: string, statusCarrying?: string): ParsedCharacter | undefined {
  const head = lines.map((l) => /^\*\*([^*]+)\*\*,\s*(.+)$/.exec(l.trim())).find(Boolean);
  if (!head) return undefined;
  const name = head[1]!.trim();
  const [idPart, ...rest] = head[2]!.split(/\.\s+/);
  const appearance = clean(rest.join(". ")) || undefined;
  const [raceClass, background] = idPart!.split(",").map((s) => s.trim());
  const rc = /^(.*)\s+(\S+)\s+(\d+)$/.exec(raceClass ?? "");

  const character: ParsedCharacter = {
    name,
    race: rc?.[1],
    className: rc?.[2],
    level: rc ? Number(rc[3]) : undefined,
    background,
    appearance,
    abilities: {},
    proficiencies: {},
    features: [],
    gear: [],
    resources: {},
  };

  for (const t of tables(lines)) {
    if (t.header.includes("STR") && t.rows[0]) {
      t.header.forEach((h, i) => {
        const v = /^(\d+)/.exec(t.rows[0]![i] ?? "");
        if (v) character.abilities[h.toLowerCase()] = Number(v[1]);
      });
    } else if (t.header[0] === "Stat") {
      const stats = new Map(t.rows.map((r) => [r[0]!, r[1] ?? ""]));
      const hp = /(\d+)\s*\/\s*(\d+)/.exec(stats.get("HP") ?? "");
      if (hp) [character.hpCurrent, character.hpMax] = [Number(hp[1]), Number(hp[2])];
      character.armorClass = Number(/\d+/.exec(stats.get("AC") ?? "")?.[0]) || undefined;
      character.speed = Number(/\d+/.exec(stats.get("Speed") ?? "")?.[0]) || undefined;
      const prof = /\+?(\d+)/.exec(stats.get("Proficiency bonus") ?? "");
      if (prof) character.proficiencies.proficiency_bonus = Number(prof[1]);
      if (stats.get("Saving throw proficiencies")) character.proficiencies.saves = stats.get("Saving throw proficiencies");
      if (stats.get("Skills")) character.proficiencies.skills = stats.get("Skills");
      const gold = /(\d+)\s*gp/i.exec(stats.get("Money") ?? "");
      if (gold) character.resources.gold = Number(gold[1]);
      const handled = new Set(["HP", "AC", "Speed", "Proficiency bonus", "Saving throw proficiencies", "Skills", "Money"]);
      for (const [k, v] of stats) if (!handled.has(k) && v) character.features.push(`${k}: ${v}`);
    } else if (t.header[0] === "Attack") {
      for (const r of t.rows) character.features.push(`Attack: ${r[0]} ${r[1]} to hit, ${r[2]}${r[3] ? `, ${r[3]}` : ""}`);
    }
  }

  const gear = lines.map((l) => /^\*\*Gear:\*\*\s*(.+)$/.exec(l.trim())?.[1]).find(Boolean);
  if (gear) character.gear = parseGear(clean(gear));

  // The status block is more current than the sheet for slots and HP.
  const slots = /Spell slots\s+(\d+\/\d+)/i.exec(statusHealth ?? "");
  if (slots) character.resources.spell_slots = `${slots[1]} (first level)`;
  const hp = /(\d+)\s*\/\s*(\d+)\s*HP/i.exec(statusHealth ?? "");
  if (hp) [character.hpCurrent, character.hpMax] = [Number(hp[1]), Number(hp[2])];
  if (statusCarrying) character.resources.carrying = statusCarrying;
  return character;
}

/** Conservative: roads, wilderness and landmarks come from the name alone; buildings and towns may use the first words of the notes. */
function inferKind(name: string, notes: string): ParsedLocation["kind"] {
  const n = name.toLowerCase();
  const lead = notes.slice(0, 40).toLowerCase();
  if (/\bdoor\b/.test(n) && /arch/.test(`${n} ${lead}`)) return "poi";
  if (/hostel|smithy|loft|\bfold\b|station|gatehouse|chapel|alehouse|\binn\b|salt house|shelter/.test(n)) return "building";
  if (/\broad\b|\btracks?\b|\bpath\b|\bway\b/.test(n)) return "road";
  if (/marsh|moor|sands|goosewater/.test(n)) return "wilderness";
  if (/hostel|hospice|chapel|alehouse|smithy|hay loft/.test(lead)) return "building";
  if (/village|town|hamlet|crossroads/.test(lead)) return "town";
  return "other";
}

export function parseTracker(md: string): ParsedTracker {
  const secs = sections(md);
  const result: ParsedTracker = { companions: [], npcs: [], locations: [], known: [], questions: [], leads: [], journal: [] };

  // Intro: first non-empty paragraph line after the byline.
  result.intro = md
    .split(/\r?\n/)
    .map((l) => clean(l))
    .find((l) => l.length > 40 && !l.startsWith("#") && !l.startsWith("This document") && !/^[A-Z][a-z]{2} \d/.test(l));

  // Current status
  const status = new Map<string, string>();
  for (const line of secs.get("current status") ?? []) {
    const m = /^[-*]\s+\*\*(.+?):\*\*\s*(.*)$/.exec(line.trim());
    if (m) status.set(m[1]!.toLowerCase(), clean(m[2]!));
  }
  const when = status.get("when");
  if (when) {
    const m = /^Day\s+(\d+)(?:,\s*([^.]+))?/i.exec(when);
    if (m) [result.day, result.time] = [Number(m[1]), m[2]?.trim()];
  }
  result.where = status.get("where");
  result.doingNow = status.get("doing now");
  const company = status.get("company");
  if (company) result.companions = splitTopLevel(company).map((c) => c.replace(/\s*\(.*$/, "").trim()).filter((c) => /^[A-Z]/.test(c));

  result.character = parseCharacter(secs.get("character sheet") ?? [], status.get("health"), status.get("carrying"));

  // NPCs
  const npcTable = (tables(secs.get("npcs") ?? [])[0]?.rows ?? []).filter((r) => r[0]);
  const rawNpcs = npcTable.map((r) => {
    const alias = /^(.*?)\s*\((.*)\)\s*$/.exec(r[0]!);
    return {
      name: (alias ? alias[1]! : r[0]!).trim(),
      alias: alias?.[2]?.replace(/^probably\s+/i, "").replace(/["“”]/g, "").trim(),
      role: r[1] ?? "",
      attitude: r[2] ?? "",
      knows: r[3] ?? "",
    };
  });
  const merged = new Set<number>();
  const npcs = rawNpcs.map((n, i) => {
    let knows = n.knows;
    if (n.alias) {
      const j = rawNpcs.findIndex((o, k) => k !== i && norm(o.name) === norm(n.alias!));
      if (j >= 0) {
        merged.add(j);
        knows += ` Earlier recorded separately as "${rawNpcs[j]!.name}": ${rawNpcs[j]!.role}. ${rawNpcs[j]!.knows}`;
      } else {
        knows += ` Also: ${n.alias}.`;
      }
    }
    return { ...n, knows, i };
  });
  result.npcs = npcs
    .filter((n) => !merged.has(n.i))
    .map((n) => ({
      name: n.name,
      role: n.role,
      attitude: n.attitude,
      knows: n.knows,
      missing: /\bmissing\b/i.test(n.attitude),
    }));

  // Locations
  const locRows = (tables(secs.get("locations") ?? [])[0]?.rows ?? []).filter((r) => r[0]);
  const locNames = locRows.map((r) => (/^(.*?)\s*\(.*\)\s*$/.exec(r[0]!)?.[1] ?? r[0]!).trim());
  result.locations = locRows.map((r, i) => {
    const aliasMatch = /^(.*?)\s*\((.*)\)\s*$/.exec(r[0]!);
    const name = locNames[i]!;
    const notes = r[2] ?? "";
    const parentName = name.includes(":") ? name.split(":")[0]!.trim() : undefined;
    return {
      name,
      description: `${aliasMatch ? `Also known as ${aliasMatch[2]}. ` : ""}${notes}`.trim(),
      knownState: /^(visited|travelled|passed|scouted|current)/i.test(r[1] ?? "") ? "visited" : "named",
      kind: inferKind(name, notes),
      ...(parentName && locNames.includes(parentName) && { parent: parentName }),
    };
  });

  // Clues and questions
  const clueLines = secs.get("clues and open questions") ?? [];
  const qStart = clueLines.findIndex((l) => /^\*\*Open questions\*\*/i.test(l.trim()));
  result.known = bullets(qStart >= 0 ? clueLines.slice(0, qStart) : clueLines);
  result.questions = qStart >= 0 ? bullets(clueLines.slice(qStart + 1)) : [];

  // Direction: everything before the pacing paragraph; the pacing sentence becomes the tone.
  const dir = secs.get("campaign direction") ?? [];
  const pacingIdx = dir.findIndex((l) => /^\*\*Pacing\./.test(l.trim()));
  const body = (pacingIdx >= 0 ? dir.slice(0, pacingIdx) : dir).map(clean).filter(Boolean);
  result.direction = body.length ? body.join("\n") : undefined;
  const lastDay = (text: string) => {
    const days = [...text.matchAll(/Day\s+(\d+)/g)];
    return days.length ? Number(days[days.length - 1]![1]) : undefined;
  };
  result.leads = body
    .map((l) => /^\d+\.\s+(.*)$/.exec(l)?.[1])
    .filter((l): l is string => !!l)
    .map((text) => ({ text, dueDay: lastDay(text) }));
  const deadline = /Deadline:\s*(.*?)\.(?:\s|$)/.exec(body.join(" "));
  const deadlineDay = deadline ? lastDay(deadline[1]!) : undefined;
  if (deadline && deadlineDay !== undefined) {
    const label = deadline[1]!.split(/[,(]/)[0]!.trim();
    result.deadline = { name: label.charAt(0).toUpperCase() + label.slice(1), dueDay: deadlineDay, note: `Deadline: ${deadline[1]}.` };
  }
  if (pacingIdx >= 0) {
    result.tone = clean(dir[pacingIdx]!.replace(/^\*\*Pacing\.\*\*\s*/, "")).split(/(?<=\.)\s/)[0];
  }

  // Journal is newest first in the file; return oldest first.
  const journal = (tables(secs.get("campaign journal") ?? [])[0]?.rows ?? []).filter((r) => r[0] && r[1]);
  result.journal = journal
    .map((r) => ({ when: r[0]!, text: r[1]!, ...parseWhen(r[0]!) }))
    .reverse();

  return result;
}
