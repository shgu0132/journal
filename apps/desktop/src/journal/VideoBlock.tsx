import { useEffect, useRef, useState } from "react";
import { Node, NodeViewWrapper, ReactNodeViewRenderer, mergeAttributes, type NodeViewProps } from "@tiptap/react";
import { MediaError } from "@journal/vault";
import { VIDEO_NODE, isMediaId, type VideoAttrs } from "@journal/shared";
import { markPlaying } from "../state/activity.ts";
import { Button } from "../ui/controls.tsx";
import { IconPlay, IconTrash } from "../ui/icons.tsx";
import { Caption, MAX_CAPTION } from "./PhotoBlock.tsx";
import { usePhoto } from "./photos.tsx";
import { clock } from "./video-file.ts";
import { useUpload, useVideos } from "./videos.tsx";

/** A video in the text. Like a photo, it holds only the ids of encrypted files. */
export const VideoNode = Node.create({
  name: VIDEO_NODE,
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      parts: { default: [] },
      size: { default: 0 },
      poster: { default: null },
      thumb: { default: null },
      width: { default: 0 },
      height: { default: 0 },
      duration: { default: 0 },
      caption: { default: "" },
    };
  },
  // For copy and paste inside the journal.
  parseHTML() {
    return [
      {
        tag: "figure[data-journal-video]",
        getAttrs: (el) => {
          const d = el.dataset;
          const parts = (d.journalVideo ?? "").split(",");
          if (!parts.every(isMediaId)) return false;
          return {
            parts,
            size: Number(d.size) || 0,
            poster: isMediaId(d.poster) ? d.poster : null,
            thumb: isMediaId(d.thumb) ? d.thumb : null,
            width: Number(d.width) || 0,
            height: Number(d.height) || 0,
            duration: Number(d.duration) || 0,
            caption: (el.textContent ?? "").slice(0, MAX_CAPTION),
          };
        },
      },
    ];
  },
  renderHTML({ node }) {
    const a = node.attrs as VideoAttrs;
    return [
      "figure",
      mergeAttributes({
        "data-journal-video": a.parts.join(","),
        "data-size": a.size,
        "data-poster": a.poster ?? "",
        "data-thumb": a.thumb ?? "",
        "data-width": a.width,
        "data-height": a.height,
        "data-duration": a.duration,
      }),
      a.caption,
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(VideoView);
  },
});

type Stage = { kind: "still" } | { kind: "loading"; progress: number } | { kind: "open"; url: string; ext: string } | { kind: "unplayable"; url: string; ext: string } | { kind: "problem"; message: string };

function problemWith(e: unknown): string {
  if (e instanceof MediaError) {
    return e.kind === "missing"
      ? "Part of this video isn't here yet. It may still be syncing. If adding it was interrupted, remove it and add it again."
      : "This video is damaged and can't be shown.";
  }
  return e instanceof Error ? e.message : "This video couldn't be loaded.";
}

/** iPhones and Macs want the real name for MOV files; other browsers only take them as MP4. */
const playableAs = (blob: Blob) =>
  blob.type === "video/quicktime" && !document.createElement("video").canPlayType("video/quicktime") ? blob.slice(0, blob.size, "video/mp4") : blob;

function VideoView({ node, selected, updateAttributes, deleteNode }: NodeViewProps) {
  const a = node.attrs as VideoAttrs;
  const key = a.parts[0] ?? "";
  const library = useVideos();
  const upload = useUpload(key);
  const { url: still } = usePhoto(a.poster);
  const [stage, setStage] = useState<Stage>({ kind: "still" });
  const [captioning, setCaptioning] = useState(false);
  const loading = useRef<AbortController | null>(null);
  const player = useRef<HTMLDivElement>(null);

  // The decrypted video lives only while it's on screen.
  const url = stage.kind === "open" || stage.kind === "unplayable" ? stage.url : null;
  useEffect(() => (url ? () => URL.revokeObjectURL(url) : undefined), [url]);
  useEffect(() => () => loading.current?.abort(), []);

  // The player's own controls get the mouse and keyboard, not the editor around them.
  useEffect(() => {
    const el = player.current;
    if (!el) return;
    const keep = (e: Event) => e.stopPropagation();
    const kinds = ["mousedown", "pointerdown", "touchstart", "keydown", "keypress", "keyup", "dragstart", "click", "dblclick"];
    for (const k of kinds) el.addEventListener(k, keep);
    return () => {
      for (const k of kinds) el.removeEventListener(k, keep);
    };
  }, [stage.kind]);

  async function play() {
    if (!library) return;
    const stop = new AbortController();
    loading.current = stop;
    setStage({ kind: "loading", progress: 0 });
    try {
      const blob = library.local(key) ?? (await library.load(a, (progress) => !stop.signal.aborted && setStage({ kind: "loading", progress }), stop.signal));
      const ext = blob.type === "video/webm" ? "webm" : blob.type === "video/mp4" ? "mp4" : "mov";
      if (!stop.signal.aborted) setStage({ kind: "open", url: URL.createObjectURL(playableAs(blob)), ext });
    } catch (e) {
      if (!stop.signal.aborted) setStage({ kind: "problem", message: problemWith(e) });
    }
  }

  const shape = a.width && a.height ? { width: a.width, height: a.height } : { width: 640, height: 360 };
  const tool = "grid size-11 place-items-center rounded-lg bg-ink/75 text-mist hover:bg-ink md:size-9";
  const message = "relative flex size-full min-h-40 flex-col items-center justify-center gap-1 bg-hair/60 p-4 text-center font-sans text-step--1 text-ink";
  return (
    <NodeViewWrapper as="figure" className="photo video" data-active={selected || captioning || undefined}>
      <div
        className="photo-frame"
        data-drag-handle
        style={
          stage.kind === "problem" || stage.kind === "unplayable"
            ? undefined // the message may need more room than the picture
            : { aspectRatio: `${shape.width} / ${shape.height}`, width: `min(${Math.max(shape.width, 480)}px, calc(65dvh * ${shape.width / shape.height}))` }
        }
      >
        {stage.kind === "open" ? (
          <div ref={player} className="size-full">
            <video
              src={stage.url}
              controls
              autoPlay
              playsInline
              aria-label={a.caption || "Video"}
              onTimeUpdate={(e) => !e.currentTarget.paused && markPlaying()}
              // Without the right decoder some browsers play only the sound.
              onLoadedMetadata={(e) => !e.currentTarget.videoWidth && setStage({ ...stage, kind: "unplayable" })}
              onError={() => setStage({ ...stage, kind: "unplayable" })}
            />
          </div>
        ) : stage.kind === "problem" ? (
          <div className={message}>
            <p>{stage.message}</p>
            <Button variant="link" onClick={play}>
              Try again
            </Button>
          </div>
        ) : stage.kind === "unplayable" ? (
          <div className={message}>
            <p>This device can't play this video. Another one may, such as an iPhone or a Mac.</p>
            <a href={stage.url} download={`journal-video.${stage.ext}`} className="underline underline-offset-4">
              Save an unencrypted copy
            </a>
          </div>
        ) : (
          <>
            {still && <img src={still} alt="" draggable={false} />}
            <button
              type="button"
              aria-label={a.caption ? `Play video: ${a.caption}` : "Play video"}
              disabled={stage.kind === "loading"}
              onClick={play}
              className="absolute top-1/2 left-1/2 grid size-16 -translate-1/2 place-items-center rounded-full bg-ink/75 font-sans text-step--1 text-mist hover:bg-ink"
            >
              {stage.kind === "loading" ? `${Math.floor(stage.progress * 100)}%` : <IconPlay className="size-7" />}
            </button>
            <span className="absolute bottom-2 left-2 rounded-md bg-ink/75 px-2 py-0.5 font-sans text-step--1 text-mist empty:hidden">
              {upload && !upload.error ? `Adding, ${Math.floor(upload.progress * 100)}%` : upload ? "Not fully added" : a.duration > 0 ? clock(a.duration) : null}
            </span>
          </>
        )}
        <div className="photo-tools" contentEditable={false}>
          <button
            type="button"
            aria-label="Remove video"
            title="Remove video"
            className={tool}
            onClick={() => {
              library?.cancel(key);
              deleteNode();
            }}
          >
            <IconTrash />
          </button>
        </div>
      </div>
      <Caption kind="Video" value={a.caption} onChange={(caption) => updateAttributes({ caption })} onFocusChange={setCaptioning} />
    </NodeViewWrapper>
  );
}
