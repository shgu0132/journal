/**
 * Entry bodies are stored as TipTap/ProseMirror JSON so the rich editor in
 * milestone 4 can open them unchanged. Until then the plain-text editor
 * converts paragraphs in and out.
 */
type Node = { type?: string; text?: string; content?: Node[] };

export function textToDoc(text: string): Node {
  const paragraphs = text.replace(/\r\n/g, "\n").split("\n");
  return {
    type: "doc",
    content: paragraphs.map((p) => (p ? { type: "paragraph", content: [{ type: "text", text: p }] } : { type: "paragraph" })),
  };
}

export function docToText(doc: unknown): string {
  const node = doc as Node | null;
  if (!node || typeof node !== "object") return "";
  if (node.type === "text") return node.text ?? "";
  const inner = (node.content ?? []).map(docToText);
  return node.type === "doc" ? inner.join("\n") : inner.join("");
}

/** First line of the body, for list previews. */
export function preview(doc: unknown, max = 120): string {
  const text = docToText(doc).replace(/\s+/g, " ").trim();
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
}
