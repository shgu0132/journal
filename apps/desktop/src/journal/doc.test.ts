import { describe, expect, it } from "vitest";
import { attachmentsIn, mediaIdsIn, photosIn, videosIn } from "@journal/shared";
import { docToText, mediaCountLabel, preview, textToDoc } from "./doc.ts";
import { fitWithin } from "./photo-file.ts";
import { clock } from "./video-file.ts";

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

describe("photos in an entry", () => {
  const id = "0b0e7a52-7a3c-4c1f-9a37-0d8c5a1f2b3c";
  const photo = (attrs: object) => ({ type: "photo", attrs: { media: id, thumb: id, width: 4, height: 3, caption: "", ...attrs } });

  it("finds them at any depth and ignores ids that aren't ids", () => {
    const doc = { type: "doc", content: [photo({}), { type: "blockquote", content: [photo({})] }, photo({ media: "../../vault" })] };
    expect(photosIn(doc)).toHaveLength(2);
    expect(mediaCountLabel(doc)).toBe("2 photos");
    expect(mediaCountLabel(textToDoc("words"))).toBeNull();
  });

  it("counts captions as text, so they can be searched", () => {
    expect(docToText({ type: "doc", content: [photo({ caption: "The harbour" }), photo({})] })).toBe("The harbour");
  });

  it("handles videos next to photos", () => {
    const video = (attrs: object) => ({ type: "video", attrs: { parts: [id], size: 5, poster: null, thumb: null, duration: 75, caption: "", ...attrs } });
    const doc = { type: "doc", content: [video({ caption: "First steps" }), photo({}), video({ parts: [] }), video({ parts: [id, "x"] })] };
    expect(attachmentsIn(doc).map((a) => a.kind)).toEqual(["video", "photo"]);
    expect(videosIn(doc)).toHaveLength(1);
    expect(mediaIdsIn(doc)).toHaveLength(4);
    expect(mediaCountLabel(doc)).toBe("1 photo, 1 video");
    expect(mediaCountLabel({ type: "doc", content: [video({})] })).toBe("Video");
    expect(docToText(doc)).toBe("First steps");
    expect(clock(75.4)).toBe("1:15");
    expect(clock(0.2)).toBe("0:01");
  });

  it("shrinks to fit without stretching or enlarging", () => {
    expect(fitWithin(4000, 3000, 2048)).toEqual({ width: 2048, height: 1536 });
    expect(fitWithin(800, 600, 2048)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(9000, 2, 2048)).toEqual({ width: 2048, height: 1 });
  });
});
