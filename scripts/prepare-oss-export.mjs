#!/usr/bin/env node
// Audit and export a clean, standalone open-source copy of mcp-hub (MIT).
// Usage:
//   node scripts/prepare-oss-export.mjs --check
//   node scripts/prepare-oss-export.mjs --export ../whyiq-mcp-hub-oss

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const HUB_ROOT = path.resolve(__dirname, "..");
const PARENT_ROOT = path.resolve(HUB_ROOT, "..");

const SKIP_DIRS = new Set([
  "node_modules",
  ".next",
  ".data",
  "test-results",
  "playwright-report",
  ".git",
]);

const SKIP_FILES = new Set([
  ".env.local",
  "next-env.d.ts",
]);

const TEXT_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".md",
  ".css",
  ".yml",
  ".yaml",
  ".txt",
  ".example",
  ".gitignore",
  "",
]);

const EM_DASH = String.fromCharCode(0x2014);

const SECRET_RULES = [
  { name: "Composio Platform key (ak_)", regex: /\bak_[A-Za-z0-9]{12,}\b/g },
  { name: "Composio Consumer key (ck_)", regex: /\bck_[A-Za-z0-9]{12,}\b/g },
  { name: "Secret key (sk-)", regex: /\bsk-[A-Za-z0-9]{20,}\b/g },
  { name: "Google OAuth secret (GOCSPX-)", regex: /\bGOCSPX-[A-Za-z0-9_-]{12,}\b/g },
  { name: "Google API key (AIza)", regex: /\bAIza[0-9A-Za-z_-]{20,}\b/g },
  { name: "Private key block", regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g },
];

const IP_LEAK_TERMS = [
  ["..", "web"].join("/"),
  ["CRO", "New"].join(" "),
  ["ENGINE_LOG", "md"].join("."),
  ["research", ""].join("/"),
  ["AI_SEO", "WEIGHTS"].join("_"),
];

const BRAND_BAD_REGEX = new RegExp(
  "\\b(?:" + ["Why" + "Iq", "WHY" + "IQ", "Why " + "IQ"].join("|") + ")\\b",
  "g",
);

function shouldSkipFile(fileName) {
  if (SKIP_FILES.has(fileName)) return true;
  if (fileName.endsWith(".tsbuildinfo")) return true;
  return false;
}

function isTextFile(filePath) {
  const base = path.basename(filePath);
  if (base === "LICENSE" || base === ".gitignore" || base === ".env.example") return true;
  if (base === "pnpm-lock.yaml") return false;
  const ext = path.extname(base).toLowerCase();
  return TEXT_EXTENSIONS.has(ext);
}

function walkFiles(dir, out = []) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walkFiles(path.join(dir, entry.name), out);
    } else if (entry.isFile()) {
      if (shouldSkipFile(entry.name)) continue;
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

function runChecks(files) {
  const issues = [];
  for (const absPath of files) {
    if (!isTextFile(absPath)) continue;
    const rel = path.relative(HUB_ROOT, absPath).replace(/\\/g, "/");
    const content = fs.readFileSync(absPath, "utf8");
    const lines = content.split(/\r?\n/);

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const lineNo = i + 1;

      for (const rule of SECRET_RULES) {
        rule.regex.lastIndex = 0;
        if (rule.regex.test(line)) {
          issues.push(`[SECRET] ${rel}:${lineNo} matched ${rule.name}`);
        }
      }

      for (const term of IP_LEAK_TERMS) {
        if (line.includes(term)) {
          issues.push(`[IP_REF] ${rel}:${lineNo} contains restricted reference "${term}"`);
        }
      }

      if (line.includes(EM_DASH)) {
        issues.push(`[EM_DASH] ${rel}:${lineNo} contains literal em dash`);
      }

      BRAND_BAD_REGEX.lastIndex = 0;
      const badBrand = BRAND_BAD_REGEX.exec(line);
      if (badBrand) {
        issues.push(`[BRAND] ${rel}:${lineNo} contains "${badBrand[0]}" (use "WhyIQ")`);
      }
    }
  }
  return issues;
}

function copyAllowlistedFiles(files, targetDir) {
  for (const absPath of files) {
    const rel = path.relative(HUB_ROOT, absPath);
    const dest = path.join(targetDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(absPath, dest);
  }
}

function main() {
  const args = process.argv.slice(2);
  const exportIdx = args.indexOf("--export");
  const isExport = exportIdx !== -1;
  const exportTargetArg = isExport ? args[exportIdx + 1] : null;

  const files = walkFiles(HUB_ROOT);
  const issues = runChecks(files);

  if (issues.length > 0) {
    console.error(`OSS audit failed with ${issues.length} issue(s) across ${files.length} files:`);
    for (const issue of issues) {
      console.error(`  - ${issue}`);
    }
    process.exit(1);
  }

  console.log(`OSS audit passed: 0 secret leaks, 0 IP references, 0 em dashes, 0 brand casing issues (${files.length} files scanned).`);

  if (isExport) {
    if (!exportTargetArg) {
      console.error("Missing target directory. Usage: node scripts/prepare-oss-export.mjs --export <dir>");
      process.exit(1);
    }
    const resolvedTarget = path.resolve(process.cwd(), exportTargetArg);
    const normalizedTarget = path.normalize(resolvedTarget).toLowerCase();
    const normalizedParent = path.normalize(PARENT_ROOT).toLowerCase();
    if (
      normalizedTarget === normalizedParent ||
      normalizedTarget.startsWith(normalizedParent + path.sep)
    ) {
      console.error(`Refusing to export inside the parent workspace (${PARENT_ROOT}). Choose an external directory.`);
      process.exit(1);
    }
    if (fs.existsSync(resolvedTarget) && fs.readdirSync(resolvedTarget).length > 0) {
      console.error(`Target directory is not empty: ${resolvedTarget}`);
      process.exit(1);
    }
    copyAllowlistedFiles(files, resolvedTarget);
    console.log(`Exported ${files.length} clean files to: ${resolvedTarget}`);
    console.log("Next: cd into that directory, run `git init`, `git add .`, and push to a new public GitHub repo.");
  }
}

main();
