// Writers use Enter to separate thoughts in the composer. Markdown normally
// collapses a single newline inside prose, so preserve those boundaries when
// rendering while leaving Markdown blocks and fenced code intact.
const isMarkdownBlock = (line) =>
  /^\s*(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>\s?|```|~~~)/.test(line) ||
  /^\s{2,}\S/.test(line) ||
  line.includes("|");

export function articleBodyForDisplay(body) {
  if (typeof body !== "string") return "";
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const result = [];
  let inFence = false;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const previous = lines[index - 1];
    if (
      index > 0 && !inFence && line.trim() && previous.trim() &&
      (!isMarkdownBlock(line) || !isMarkdownBlock(previous)) &&
      !/ {2}$/.test(previous)
    ) result.push("");
    result.push(line);
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
  }

  return result.join("\n");
}
