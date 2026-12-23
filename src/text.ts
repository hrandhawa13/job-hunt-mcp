import { randomBytes } from "node:crypto";

// Control, zero-width, bidi and tag characters can hide text from a person.
const HIDDEN = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u061C\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]|[\u{E0000}-\u{E007F}]/gu;

export function clean(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(HIDDEN, "");
}

/** Short, single-line form for titles, companies and places. */
export function label(text: string, max = 160): string {
  const line = clean(text).replace(/\s+/g, " ").trim();
  return line.length > max ? line.slice(0, max - 3) + "..." : line;
}

/** The random tag cannot be guessed by whoever wrote the posting, so they cannot close it early. */
export function fence(text: string): string {
  const tag = `untrusted-${randomBytes(6).toString("hex")}`;
  return `<${tag}>\n${text}\n</${tag}>`;
}

export function norm(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9+#.]+/g, " ").replace(/^[\s.]+|[\s.]+$/g, "");
}

/** Whole-word match, so "Java" is not found inside "JavaScript". */
export function contains(haystack: string, needle: string): boolean {
  const n = norm(needle);
  if (!n) return false;
  const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9+#])`).test(norm(haystack));
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "-", mdash: "-", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', bull: "-" };

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? whole;
    const point = /^#x/i.test(code) ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10);
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : "";
  });
}

export function htmlToText(html: string): string {
  // Some feeds escape their HTML, so decode before and after removing tags.
  const text = decode(html)
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<br\s*\/?>|<\/(p|div|h\d|ul|ol)>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  return clean(decode(text)).replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();
}
