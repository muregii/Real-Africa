import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { articleBodyForDisplay } from "../src/lib/articleBody.js";

const render = (body) => renderToStaticMarkup(
  React.createElement(ReactMarkdown, { remarkPlugins: [remarkGfm] }, articleBodyForDisplay(body)),
);

test("each writer-entered prose line becomes a spaced paragraph", () => {
  const html = render("Opening paragraph.\nSecond paragraph.\nMobile Money: The Cornerstone\nThird paragraph.");
  assert.equal((html.match(/<p>/g) || []).length, 4);
});

test("existing Markdown headings and lists still render as blocks", () => {
  const html = render("## Mobile Money\nFirst paragraph.\n- Kenya\n- Rwanda\nNext paragraph.");
  assert.match(html, /<h2>Mobile Money<\/h2>/);
  assert.match(html, /<ul>\s*<li>Kenya<\/li>\s*<li>Rwanda<\/li>\s*<\/ul>/);
  assert.match(html, /<p>Next paragraph.<\/p>/);
});

test("fenced code and explicit blank lines remain intact", () => {
  const html = render("First paragraph.\n\nSecond paragraph.\n```js\nconst a = 1;\nconst b = 2;\n```");
  assert.equal((html.match(/<p>/g) || []).length, 2);
  assert.match(html, /const a = 1;\nconst b = 2;/);
});
