import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { addedLines, findComments } from "./comments.ts";

const { values } = parseArgs({
  options: { since: { type: "string" }, hook: { type: "boolean", default: false } },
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

const since = values.hook ? "HEAD" : values.since;
const files = values.hook ? editedFile() : listFiles("--cached", "--others", "--exclude-standard");
const tracked = new Set(listFiles());

const found = [...new Set(files)].flatMap((file) => {
  const path = join(root, file);
  if (!existsSync(path) || !lstatSync(path).isFile()) return [];
  const comments = findComments(file, readFileSync(path, "utf8"));
  if (comments.length === 0) return [];
  const added = since && tracked.has(file)
    ? addedLines(git("diff", "--no-ext-diff", "--no-color", "-U0", "--merge-base", since, "--", file))
    : undefined;
  return comments
    .filter(({ line, endLine }) => {
      if (!added) return true;
      for (let i = line; i <= endLine; i++) if (added.has(i)) return true;
      return false;
    })
    .map(({ line, text }) => `${file}:${line}: ${text.split("\n")[0]}`);
});

if (found.length > 0) {
  console.error(found.join("\n"));
  console.error(`\nCode comments found: ${found.length}. Remove them, and put reasons worth keeping in the commit message or docs/.`);
  process.exitCode = values.hook ? 2 : 1;
}
