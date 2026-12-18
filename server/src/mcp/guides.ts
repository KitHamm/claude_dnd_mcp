import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ToolError } from "../campaign/errors.js";

/** server/guides, resolved from this file so it works from both src/ (tsx) and dist/ (compiled). */
export const guidesFolder = fileURLToPath(new URL("../../guides", import.meta.url));

export type Guide = { topic: string; description: string; body: string };

/** Each guide is guides/<topic>.md starting with a `---\ndescription: ...\n---` header. */
export function loadGuides(dir = guidesFolder): Map<string, Guide> {
  const guides = new Map<string, Guide>();
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".md")).sort()) {
    const topic = file.slice(0, -3);
    const raw = readFileSync(`${dir}/${file}`, "utf8");
    const match = /^---\r?\ndescription:\s*(.+)\r?\n---\r?\n([\s\S]*)$/.exec(raw);
    if (!match) throw new Error(`Guide ${file} must start with a "description:" header`);
    guides.set(topic, { topic, description: match[1]!.trim(), body: match[2]!.trim() });
  }
  return guides;
}

let cached: Map<string, Guide> | undefined;
/** The shipped guides, read from disk once per process. */
export const defaultGuides = () => (cached ??= loadGuides());

export function getGuide(guides: Map<string, Guide>, topic?: string): string {
  if (!topic) {
    const lines = [...guides.values()].map((g) => `- ${g.topic}: ${g.description}`);
    return `Available guides. Call get_guide with a topic to read one.\n${lines.join("\n")}`;
  }
  const guide = guides.get(topic);
  if (!guide) {
    throw new ToolError(`No guide called "${topic}". Available: ${[...guides.keys()].join(", ")}`);
  }
  return guide.body;
}
