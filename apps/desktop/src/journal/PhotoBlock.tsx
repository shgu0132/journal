import { useEffect, useRef, useState } from "react";
import { Node, NodeViewWrapper, ReactNodeViewRenderer, mergeAttributes, type NodeViewProps } from "@tiptap/react";
import { NodeSelection, Plugin } from "@tiptap/pm/state";
import { PHOTO_NODE, isMediaId, type PhotoAttrs } from "@journal/shared";
import { IconExpand, IconTrash } from "../ui/icons.tsx";
import { Button } from "../ui/controls.tsx";
import { usePhoto } from "./photos.tsx";

const MAX_CAPTION = 300;

/**
 * A photo in the text. Only ids are kept here; the picture is an encrypted
 * file. Pasted HTML can't create one from a web address, so opening an entry
 * never fetches anything from the internet.
 */
export const PhotoNode = Node.create({
  name: PHOTO_NODE,
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return { media: { default: null }, thumb: { default: null }, width: { default: 0 }, height: { default: 0 }, caption: { default: "" } };
  },
  // For copy and paste inside the journal.
  parseHTML() {
    return [
      {
        tag: "figure[data-journal-photo]",
        getAttrs: (el) => {
          const d = el.dataset;
          if (!isMediaId(d.journalPhoto) || !isMediaId(d.thumb)) return false;
          return {
            media: d.journalPhoto,
            thumb: d.thumb,
            width: Number(d.width) || 0,
            height: Number(d.height) || 0,
            caption: (el.textContent ?? "").slice(0, MAX_CAPTION),
          };
        },
      },
    ];
  },
  renderHTML({ node }) {
    const a = node.attrs as PhotoAttrs;
    return ["figure", mergeAttributes({ "data-journal-photo": a.media, "data-thumb": a.thumb, "data-width": a.width, "data-height": a.height }), a.caption];
  },
  addNodeView() {
    return ReactNodeViewRenderer(PhotoView);
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          // Typing with a photo selected would replace the photo. It's meant as the caption.
          handleTextInput: (view, _from, _to, text) => {
            const sel = view.state.selection;
            if (!(sel instanceof NodeSelection) || sel.node.type.name !== PHOTO_NODE) return false;
            const dom = view.nodeDOM(sel.from);
            const input = dom instanceof HTMLElement ? dom.querySelector<HTMLInputElement>("input[data-caption]") : null;
            if (input) {
              input.focus();
              const end = input.value.length;
              input.setRangeText(text.slice(0, MAX_CAPTION - end), end, end, "end");
              input.dispatchEvent(new Event("input", { bubbles: true }));
            }
            return true;
          },
        },
      }),
    ];
  },
});

function PhotoView({ node, selected, updateAttributes, deleteNode }: NodeViewProps) {
  const a = node.attrs as PhotoAttrs;
  const { url, problem, retry } = usePhoto(a.media);
  const [caption, setCaption] = useState(a.caption);
  const [captioning, setCaptioning] = useState(false);
  const [viewing, setViewing] = useState(false);
  useEffect(() => {
    if (!captioning) setCaption(a.caption);
  }, [a.caption, captioning]);

  const active = selected || captioning;
  const tool = "grid size-11 place-items-center rounded-lg bg-ink/75 text-mist hover:bg-ink md:size-9";
  return (
    <NodeViewWrapper as="figure" className="photo" data-active={active || undefined}>
      <div
        className="photo-frame"
        data-drag-handle
        style={
          a.width && a.height
            ? // Never so tall that the caption falls off the screen.
              { aspectRatio: `${a.width} / ${a.height}`, width: `min(${a.width}px, calc(65dvh * ${a.width / a.height}))` }
            : undefined
        }
      >
        {url ? (
          <img src={url} alt={a.caption || "Photo"} draggable={false} onDoubleClick={() => setViewing(true)} />
        ) : problem ? (
          <div className="flex size-full min-h-32 flex-col items-center justify-center gap-1 p-4 text-center font-sans text-step--1 text-quiet">
            <p>{problem}</p>
            <Button variant="link" onClick={retry}>
              Try again
            </Button>
          </div>
        ) : null}
        <div className="photo-tools" contentEditable={false}>
          {url && (
            <button type="button" aria-label="View photo full size" title="View full size" className={tool} onClick={() => setViewing(true)}>
              <IconExpand />
            </button>
          )}
          <button type="button" aria-label="Remove photo" title="Remove photo" className={tool} onClick={() => deleteNode()}>
            <IconTrash />
          </button>
        </div>
      </div>
      <input
        data-caption
        aria-label="Photo caption"
        placeholder="Add a caption"
        value={caption}
        maxLength={MAX_CAPTION}
        onFocus={() => setCaptioning(true)}
        onBlur={() => setCaptioning(false)}
        onChange={(e) => {
          setCaption(e.target.value);
          updateAttributes({ caption: e.target.value });
        }}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        className="mt-2 block w-full bg-transparent font-sans text-step--1 text-quiet placeholder:text-quiet/70 focus:text-ink focus:outline-none"
      />
      {viewing && url && <PhotoViewer url={url} alt={a.caption || "Photo"} onClose={() => setViewing(false)} />}
    </NodeViewWrapper>
  );
}

function PhotoViewer({ url, alt, onClose }: { url: string; alt: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={alt}
      onClose={onClose}
      onClick={() => ref.current?.close()}
      onKeyDown={(e) => e.stopPropagation()} // Escape closes the photo, not focus mode
      className="m-0 h-dvh max-h-none w-screen max-w-none bg-black/90 p-4 backdrop:bg-transparent md:p-10"
    >
      <img src={url} alt={alt} className="size-full object-contain" />
      <button
        type="button"
        autoFocus
        className="absolute top-[max(1rem,env(safe-area-inset-top))] right-4 min-h-11 rounded-lg bg-white/15 px-4 font-sans text-step--1 font-medium text-white hover:bg-white/25"
      >
        Close
      </button>
    </dialog>
  );
}
