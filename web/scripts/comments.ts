import { basename, extname } from "node:path";
import { parseSync } from "vite";

export type Comment = { line: number; endLine: number; text: string };

type Token = { start: number; end: number; comment: boolean };

const skippedFiles = new Set(["fjordscope.example.yml"]);
const goToken = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|`[^`]*`|'(?:\\.|[^'\\\n])*'/g;
const cssToken = /\/\*[\s\S]*?\*\/|url\(\s*[^"'\s)][^)]*\)|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g;
const htmlToken = /<!--[\s\S]*?-->/g;
const hashToken = /(?<=^|[\s([{,:=])"(?:\\.|[^"\\\n])*"|(?<=^|[\s([{,:=])'[^'\n]*'|(?<=^|\s)#[^\n]*/gm;
const allowed = [
  /^\/\/go:[a-z]/,
  /^#!/,
  /^# syntax=/,
];
const pinnedAction = /^\s*(?:- )?uses: \S+@[0-9a-f]{40} # v[\d.]+\s*$/;

function tokens(source: string, pattern: RegExp, starts: string[]): Token[] {
  return Array.from(source.matchAll(pattern), (match) => ({
    start: match.index,
    end: match.index + match[0].length,
    comment: starts.some((start) => match[0].startsWith(start)),
  }));
}

function scriptTokens(name: string, source: string): Token[] {
  const { comments, errors } = parseSync(name, source);
  if (errors.length > 0) throw new Error(`${name}: ${errors[0]?.message}`);
  return comments.map(({ start, end }) => ({ start, end, comment: true }));
}

function scan(path: string, source: string): Token[] {
  const name = basename(path);
  switch (extname(name)) {
    case ".go":
      return tokens(source, goToken, ["//", "/*"]);
    case ".ts":
    case ".tsx":
    case ".js":
      return scriptTokens(name, source);
    case ".css":
      return tokens(source, cssToken, ["/*"]);
    case ".html":
    case ".svg":
      return tokens(source, htmlToken, ["<!--"]);
    case ".yml":
    case ".yaml":
    case ".sh":
      return tokens(source, hashToken, ["#"]);
  }
  if (["Dockerfile", "CODEOWNERS", ".gitignore", ".dockerignore"].includes(name)) {
    return tokens(source, hashToken, ["#"]);
  }
  return [];
}

export function findComments(path: string, source: string): Comment[] {
  if (skippedFiles.has(path)) return [];
  const lines = source.split("\n");
  const lineAt = (offset: number) => source.slice(0, offset).split("\n").length;
  return scan(path, source)
    .filter((token) => token.comment)
    .map(({ start, end }) => ({
      line: lineAt(start),
      endLine: lineAt(end),
      text: source.slice(start, end),
    }))
    .filter(({ line, text }) =>
      !allowed.some((pattern) => pattern.test(text)) && !pinnedAction.test(lines[line - 1] ?? ""));
}

export function addedLines(diff: string): Set<number> {
  const added = new Set<number>();
  for (const [, start, count] of diff.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)) {
    for (let i = 0; i < Number(count ?? 1); i++) added.add(Number(start) + i);
  }
  return added;
}
