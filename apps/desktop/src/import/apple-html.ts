/*
 * Reads one entry of an Apple Journal export ("Entries/<date>_<title>.html").
 * The page is parsed as inert data: no script in it runs, nothing it points
 * to is loaded, and only the text, a few known styles and safe links are taken.
 */

type Mark = { type: string; attrs?: Record<string, unknown> };
export type Block = { type: string; attrs?: Record<string, unknown>; content?: Block[]; text?: string; marks?: Mark[] };

export interface AppleAsset {
  id: string;
  /** As Apple names it: photo, livePhoto, video, stateOfMind, multiPinMap, workoutIcon… */
  type: string;
  /** File name in the Resources folder, if it has one. */
  file: string | null;
  text: string;
}

export interface AppleEntry {
  fileName: string;
  /** "YYYY-MM-DD". */
  day: string;
  title: string;
  blocks: Block[];
  assets: AppleAsset[];
  /** Same for the same entry in every export; differs when the text differs. */
  identity: string;
}

const SAFE_LINK = /^(https?:\/\/|mailto:)/i;
const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** Bold, italic and the like are set by numbered classes in the page's own style sheet. */
function classMarks(css: string): Map<string, Mark[]> {
  const out = new Map<string, Mark[]>();
  for (const [, name, rules] of css.matchAll(/span\.(\w+)\s*\{([^}]*)\}/g)) {
    const marks: Mark[] = [];
    if (/font-weight:\s*(bold|[6-9]00)/.test(rules!)) marks.push({ type: "bold" });
    if (/font-style:\s*(italic|oblique)/.test(rules!)) marks.push({ type: "italic" });
    if (/text-decoration:[^;]*underline/.test(rules!)) marks.push({ type: "underline" });
    if (/text-decoration:[^;]*line-through/.test(rules!)) marks.push({ type: "strike" });
    out.set(name!, marks);
  }
  return out;
}

const TAG_MARK: Record<string, string> = { B: "bold", STRONG: "bold", I: "italic", EM: "italic", U: "underline", S: "strike", STRIKE: "strike", DEL: "strike" };
const BLOCKS = new Set(["P", "DIV", "UL", "OL", "LI", "BLOCKQUOTE", "H1", "H2", "H3", "H4", "H5", "H6", "SECTION", "ARTICLE"]);
const SKIP = new Set(["SCRIPT", "STYLE", "TEMPLATE", "IFRAME", "OBJECT"]);

function textBlocks(root: Element, styles: Map<string, Mark[]>): Block[] {
  const inline = (node: Node, marks: Mark[], out: Block[]): void => {
    if (node.nodeType === 3) {
      const text = (node.textContent ?? "").replace(/[\s\u00a0]+/g, " ");
      if (text) out.push({ type: "text", text, ...(marks.length ? { marks } : {}) });
      return;
    }
    if (!isElement(node) || SKIP.has(node.tagName)) return;
    if (node.tagName === "BR") return void out.push({ type: "hardBreak" });
    const own = [...marks];
    const add = (m: Mark) => !own.some((x) => x.type === m.type) && own.push(m);
    if (TAG_MARK[node.tagName]) add({ type: TAG_MARK[node.tagName]! });
    for (const c of node.classList) styles.get(c)?.forEach(add);
    const href = node.tagName === "A" ? node.getAttribute("href") : null;
    if (href && SAFE_LINK.test(href)) add({ type: "link", attrs: { href } });
    node.childNodes.forEach((n) => inline(n, own, out));
  };

  const paragraph = (nodes: Node[], type = "paragraph", attrs?: Record<string, unknown>): Block => {
    const content: Block[] = [];
    for (const n of nodes) inline(n, [], content);
    const edge = (b: Block | undefined) => b?.type === "hardBreak" || (b?.type === "text" && !b.text!.trim());
    while (edge(content[0])) content.shift();
    while (edge(content.at(-1))) content.pop();
    if (content[0]?.type === "text") content[0].text = content[0].text!.trimStart();
    const last = content.at(-1);
    if (last?.type === "text") last.text = last.text!.trimEnd();
    return { type, ...(attrs ? { attrs } : {}), ...(content.length ? { content } : {}) };
  };

  const list = (el: Element): Block => {
    const items: Block[] = [];
    for (const child of el.children) {
      const nested = child.tagName === "UL" || child.tagName === "OL";
      const parts = nested ? [list(child)] : blocks(child);
      const previous = items.at(-1);
      if (nested && previous) previous.content!.push(...parts);
      // The editor wants every item to start with a paragraph.
      else items.push({ type: "listItem", content: parts[0]?.type === "paragraph" ? parts : [{ type: "paragraph" }, ...parts] });
    }
    return { type: el.tagName === "OL" ? "orderedList" : "bulletList", content: items };
  };

  const blocks = (el: Element): Block[] => {
    const out: Block[] = [];
    let run: Node[] = [];
    const flush = () => {
      const p = paragraph(run);
      if (p.content) out.push(p);
      run = [];
    };
    for (const n of el.childNodes) {
      if (!isElement(n) || !(BLOCKS.has(n.tagName) || n.querySelector("p,div,ul,ol,blockquote"))) {
        run.push(n);
        continue;
      }
      flush();
      if (n.tagName === "UL" || n.tagName === "OL") {
        if (n.children.length) out.push(list(n));
      } else if (n.tagName === "BLOCKQUOTE") {
        const inner = blocks(n);
        if (inner.length) out.push({ type: "blockquote", content: inner });
      } else if (n.querySelector("p,div,ul,ol,blockquote,h1,h2,h3")) out.push(...blocks(n));
      else if (/^H[1-6]$/.test(n.tagName)) out.push(paragraph([...n.childNodes], "heading", { level: n.tagName < "H3" ? 2 : 3 }));
      else out.push(paragraph([...n.childNodes])); // blank lines are kept
    }
    flush();
    return out;
  };

  const out = blocks(root);
  while (out[0] && out[0].type === "paragraph" && !out[0].content) out.shift();
  while (out.at(-1)?.type === "paragraph" && !out.at(-1)!.content) out.pop();
  return out;
}

const isElement = (n: Node): n is Element => n.nodeType === 1;

/**
 * The file name has the date in UTC, which can be a day off. The heading has
 * the day as it was where the entry was written, in the phone's language. So
 * take the day next to the file's date whose number is in the heading.
 */
export function entryDay(fileName: string, heading: string): string | null {
  const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(fileName);
  if (!m) return null;
  const numbers = (heading.match(/\d+/g) ?? []).filter((n) => n.length <= 2).map(Number);
  for (const shift of [0, 1, -1]) {
    const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]! + shift));
    if (numbers.includes(d.getUTCDate())) return d.toISOString().slice(0, 10);
  }
  return m[0];
}

export function parseAppleEntry(html: string, fileName: string): AppleEntry | null {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const body = doc.querySelector(".bodyText");
  const day = entryDay(fileName, doc.querySelector(".pageHeader")?.textContent ?? "");
  if (!body || !day) return null;
  const styles = classMarks([...doc.querySelectorAll("style")].map((s) => s.textContent).join("\n"));
  const title = squash(doc.querySelector(".title")?.textContent ?? "").slice(0, 500);
  const assets = [...doc.querySelectorAll(".gridItem")].map((el): AppleAsset => {
    const src = el.querySelector("video source, audio source, video[src], audio[src], img")?.getAttribute("src");
    const texts = [...el.querySelectorAll(".gridItemOverlayText, .gridItemOverlayFooter, .mediaTitle, .mediaCategory, .activityType, .activityMetrics")]
      .filter((t) => !t.querySelector("div"))
      .map((t) => squash(t.textContent ?? ""));
    return {
      id: el.id,
      type: /assetType_(\w+)/.exec(el.className)?.[1] ?? "unknown",
      file: src ? baseName(src) : null,
      text: [...new Set(texts.filter(Boolean))].join(", "),
    };
  });
  const words = (body.textContent ?? "").replace(/[\s\u00a0]+/g, "");
  const identity = JSON.stringify(["apple-journal", day, title, words, ...(title || words ? [] : assets.map((a) => a.id))]);
  return { fileName, day, title, blocks: textBlocks(body, styles), assets, identity };
}

export function baseName(path: string): string {
  const name = path.split("/").at(-1) ?? "";
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}
