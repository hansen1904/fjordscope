import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { findComments } from "./comments.ts";

const { values } = parseArgs({
  options: { hook: { type: "boolean", default: false } },
});

const root = realpathSync(join(import.meta.dirname, "../.."));
const git = (...args: string[]) =>
  execFileSync("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 1 << 28 });
const listFiles = (...args: string[]) => git("ls-files", "-z", ...args).split("\0").filter(Boolean);

function editedFile(): string[] {
  const path: unknown = JSON.parse(readFileSync(0, "utf8")).tool_input?.file_path;
  if (typeof path !== "string" || !existsSync(path)) return [];
  const file = relative(root, realpathSync(path));
  return file.startsWith("..") ? [] : listFiles("--cached", "--others", "--exclude-standard", "--", file);
}

const files = values.hook ? editedFile() : listFiles("--cached", "--others", "--exclude-standard");

const found = [...new Set(files)].flatMap((file) => {
  const path = join(root, file);
  if (!existsSync(path) || !lstatSync(path).isFile()) return [];
  return findComments(file, readFileSync(path, "utf8"))
    .map(({ line, text }) => `${file}:${line}: ${text.split("\n")[0]}`);
});

if (found.length > 0) {
  console.error(found.join("\n"));
  console.error(`\nCode comments found: ${found.length}. Remove them, and put reasons worth keeping in the commit message or docs/code-notes.md.`);
  process.exitCode = values.hook ? 2 : 1;
}
