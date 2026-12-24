import assert from "node:assert/strict";
import { test } from "node:test";
import { addedLines, findComments } from "./comments.ts";

const texts = (path: string, source: string) => findComments(path, source).map(({ text }) => text);

test("finds Go comments, but not directives or text in strings", () => {
  const source = [
    "// Package a does things.",
    "package a",
    "//go:embed all:dist",
    'var u = "http://a" // trailing',
    "var r = `// raw`",
    "var q = '\"' /* block */",
  ].join("\n");
  assert.deepEqual(texts("a.go", source), ["// Package a does things.", "// trailing", "/* block */"]);
});

test("finds comments in TSX, but not in strings, patterns or page text", () => {
  const source = [
    'const u = "http://a"; // trailing',
    "const r = /\\/\\/x/;",
    "const t = `/* ${u} */`;",
    "const p = <a>// text {/* hidden */}</a>;",
  ].join("\n");
  assert.deepEqual(texts("a.tsx", source), ["// trailing", "/* hidden */"]);
});

test("finds comments in CSS and HTML", () => {
  assert.deepEqual(texts("a.css", 'a { content: "/* no */"; } /* yes */ b { background: url(//x/*.png) }'), ["/* yes */"]);
  assert.deepEqual(texts("a.html", "<!doctype html><!-- yes -->"), ["<!-- yes -->"]);
});

test("finds comments in YAML, but not in strings or on pinned actions", () => {
  const pin = `      - uses: actions/checkout@${"a".repeat(40)} # v7.0.1`;
  const source = ["# top", 'a: "x # no"', "b: '# no'", "c: x#no", "d: don't # yes", pin].join("\n");
  assert.deepEqual(texts(".github/workflows/a.yml", source), ["# top", "# yes"]);
});

test("checks files without an extension, and keeps a shebang and a syntax line", () => {
  assert.deepEqual(texts("demo/Dockerfile", "# syntax=docker/dockerfile:1\n# no\nFROM a"), ["# no"]);
  assert.deepEqual(texts("a.sh", "#!/bin/sh\necho $# # no"), ["# no"]);
});

test("leaves documentation and the example configuration alone", () => {
  assert.deepEqual(texts("README.md", "# Title"), []);
  assert.deepEqual(texts("fjordscope.example.yml", "# Explained"), []);
});

test("gives the lines a comment covers", () => {
  assert.deepEqual(findComments("a.css", "a {}\n/* one\ntwo */"), [{ line: 2, endLine: 3, text: "/* one\ntwo */" }]);
});

test("reads the added lines of a diff", () => {
  const diff = "@@ -1 +1,2 @@\n+a\n+b\n@@ -5,2 +6,0 @@\n-c\n-d\n@@ -9,0 +8 @@ func\n+e\n";
  assert.deepEqual([...addedLines(diff)], [1, 2, 8]);
});
