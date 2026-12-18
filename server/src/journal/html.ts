/*
 * A tiny HTML templating helper where everything interpolated is escaped unless it is explicitly marked
 * raw. Campaign text (names, descriptions, notes) is written by the DM and must never be able to inject
 * markup into the journal, so escaping is the default rather than something each page has to remember.
 */

export class Raw {
  constructor(readonly value: string) {}
  toString() {
    return this.value;
  }
}

export const raw = (value: string) => new Raw(value);

export function esc(value: unknown): string {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function render(value: unknown): string {
  if (value === null || value === undefined || value === false || value === true) return "";
  if (value instanceof Raw) return value.value;
  if (Array.isArray(value)) return value.map(render).join("");
  return esc(value);
}

/** html`<p>${userText}</p>`: interpolations are escaped; nested html`` results and raw() are kept. */
export function html(strings: TemplateStringsArray, ...values: unknown[]): Raw {
  let out = strings[0] ?? "";
  values.forEach((v, i) => {
    out += render(v) + (strings[i + 1] ?? "");
  });
  return new Raw(out);
}
