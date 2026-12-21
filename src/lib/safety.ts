import { createHash } from "node:crypto";

const PLACEHOLDER_SOURCE =
  String.raw`\[\s*(?:fill(?:[\s_-]*in)?|todo|tbd|insert)\b[^\]]*\]|\{\{\s*(?:fill|todo|tbd|insert)[^}]*\}\}|<\s*fill[\s_-]*in\b[^>]*>|\[\s*fill[\s_-]*in\s*:[^\n\]]*$`;

function placeholderRe(): RegExp {
  return new RegExp(PLACEHOLDER_SOURCE, "gim");
}

export function extractPlaceholders(text: string | null | undefined): string[] {
  if (!text) return [];
  const seen: string[] = [];
  for (const m of text.matchAll(placeholderRe())) {
    if (!seen.includes(m[0])) seen.push(m[0]);
  }
  return seen;
}

export function normaliseForHash(content: string): string {
  return content
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t]+$/, ""))
    .join("\n")
    .replace(/\n+$/, "");
}

export function contentHash(content: string): string {
  return createHash("sha256").update(normaliseForHash(content), "utf8").digest("hex");
}

const INVISIBLE = /[\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

export function sanitizeForAgent(text: string | null | undefined): string {
  if (!text) return "";
  return text
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(INVISIBLE, "")
    .replace(/\u2014/g, " - ")
    .trim();
}
