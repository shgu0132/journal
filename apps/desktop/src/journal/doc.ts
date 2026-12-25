import { PHOTO_NODE, photosIn } from "@journal/shared";

/**
 * Entry bodies are TipTap/ProseMirror JSON. These helpers read text out of
 * them for previews, search, word counts and the conflict screen, without
 * loading the editor.
 */
type Node = { type?: string; text?: string; content?: Node[]; attrs?: { caption?: unknown } };

const INLINE = new Set(["text", "hardBreak"]);

/** Plain text, one line per paragraph, heading, list item or photo caption. */
export function docToText(doc: unknown): string {
  const lines: string[] = [];
  const walk = (node: Node | null | undefined, line: string[]): void => {
    if (!node || typeof node !== "object") return;
    if (node.type === "text") return void line.push(node.text ?? "");
    if (node.type === "hardBreak") return void line.push("\n");
    if (node.type === PHOTO_NODE) {
      if (typeof node.attrs?.caption === "string" && node.attrs.caption) lines.push(node.attrs.caption);
      return;
    }
    const kids = node.content ?? [];
    const hasInline = kids.some((k) => INLINE.has(k.type ?? ""));
    if (hasInline) {
      const own: string[] = [];
      for (const k of kids) walk(k, own);
      lines.push(own.join(""));
    } else {
      if (kids.length === 0 && node.type !== "doc") lines.push("");
      for (const k of kids) walk(k, line);
    }
  };
  walk(doc as Node, []);
  return lines.join("\n");
}

/** Plain text to a document of paragraphs. */
export function textToDoc(text: string): Node {
  const paragraphs = text.replace(/\r\n/g, "\n").split("\n");
  return {
    type: "doc",
    content: paragraphs.map((p) => (p ? { type: "paragraph", content: [{ type: "text", text: p }] } : { type: "paragraph" })),
  };
}

/** The body as text, for list previews. */
export function preview(doc: unknown, max = 160): string {
  const text = docToText(doc).replace(/\s+/g, " ").trim();
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
}

export function wordCount(text: string): number {
  return text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)?.length ?? 0;
}

/** "Photo" or "3 photos", or null for none. For entries with no text to preview. */
export function photoCountLabel(doc: unknown): string | null {
  const n = photosIn(doc).length;
  return n === 0 ? null : n === 1 ? "Photo" : `${n} photos`;
}
