import type { limitLevel } from "../db/schema.js";

type Level = (typeof limitLevel.enumValues)[number];

/** Starting content limits for a new campaign. Presented to the player at campaign start and editable. */
export const DEFAULT_CONTENT_LIMITS: ReadonlyArray<{ topic: string; level: Level; note: string }> = [
  {
    topic: "Harm to children on-screen",
    level: "line",
    note: "Never shown. Threat or peril to children may exist off-screen or implied.",
  },
  { topic: "Sexual violence", level: "line", note: "Never appears." },
  { topic: "Sexual content", level: "veil", note: "Fade to black." },
  { topic: "Graphic torture", level: "veil", note: "May exist in the story; keep it off-screen or implied." },
  { topic: "Graphic gore", level: "veil", note: "Violence is described without lingering detail." },
  { topic: "Animal cruelty", level: "veil", note: "Keep it off-screen or implied." },
  { topic: "Real-world hate, slurs, discrimination", level: "line", note: "Never appears." },
  { topic: "Self-harm and suicide", level: "veil", note: "Keep it off-screen or implied." },
  {
    topic: "Death of the player character",
    level: "allowed",
    note: "Real stakes, but never a surprise with no chance to act.",
  },
  { topic: "Death of named NPCs and companions", level: "allowed", note: "" },
];
