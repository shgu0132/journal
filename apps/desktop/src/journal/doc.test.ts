import { describe, expect, it } from "vitest";
import { docToText, preview, textToDoc } from "./doc.ts";

describe("plain text <-> editor document", () => {
  it("round-trips paragraphs, including blank lines", () => {
    const text = "First line\n\nThird line";
    expect(docToText(textToDoc(text))).toBe(text);
  });

  it("previews the start of the text on one line", () => {
    expect(preview(textToDoc("a\nb"), 10)).toBe("a b");
    expect(preview(textToDoc("x".repeat(20)), 10)).toBe("xxxxxxxxx…");
    expect(preview(null)).toBe("");
  });
});
