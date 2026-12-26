import { useEffect, useRef, useState, type ReactNode } from "react";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Placeholder } from "@tiptap/extensions";
import {
  IconBold,
  IconBullets,
  IconChecklist,
  IconHeading,
  IconItalic,
  IconLink,
  IconNumbers,
  IconPhoto,
  IconQuote,
  IconRedo,
  IconStrike,
  IconUnderline,
  IconUndo,
} from "../ui/icons.tsx";
import { PhotoNode } from "./PhotoBlock.tsx";
import { mediaFilesOf } from "./photo-file.ts";
import { VideoNode } from "./VideoBlock.tsx";

const SAFE_LINK = /^(https?:\/\/|mailto:)/i;

/** The writing surface. `placeholder` is read on every render of the empty state, so it can change. */
export function useJournalEditor({
  content,
  placeholder,
  label,
  autofocus,
  onChange,
  onPhotoFiles,
}: {
  content: unknown;
  placeholder: () => string;
  label: string;
  autofocus: boolean;
  onChange: (doc: unknown) => void;
  /** Pictures and videos pasted or dropped in; `at` is where they were dropped. */
  onPhotoFiles: (files: File[], at?: number) => void;
}): Editor | null {
  const changed = useRef(onChange);
  changed.current = onChange;
  const photos = useRef(onPhotoFiles);
  photos.current = onPhotoFiles;
  return useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
        codeBlock: false,
        code: false,
        link: {
          openOnClick: false,
          autolink: true,
          linkOnPaste: true,
          defaultProtocol: "https",
          protocols: ["http", "https", "mailto"],
          isAllowedUri: (url) => SAFE_LINK.test(url),
          HTMLAttributes: { rel: "noopener noreferrer nofollow", target: null },
        },
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      PhotoNode,
      VideoNode,
      Placeholder.configure({ placeholder: () => placeholder() }),
    ],
    content: isDoc(content) ? (content as Record<string, unknown>) : "",
    autofocus: autofocus ? "end" : false,
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: { class: "prose-journal", "aria-label": label, role: "textbox", "aria-multiline": "true" },
      handlePaste: (_view, e) => {
        const files = mediaFilesOf(e.clipboardData);
        if (files.length) photos.current(files);
        return files.length > 0;
      },
      handleDrop: (view, e, _slice, moved) => {
        if (moved || view.dragging) return false;
        const files = mediaFilesOf(e.dataTransfer);
        if (!files.length) return false;
        e.preventDefault();
        photos.current(files, view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos);
        return true;
      },
    },
    onUpdate: ({ editor }) => changed.current(editor.getJSON()),
  });
}

function isDoc(x: unknown): boolean {
  return !!x && typeof x === "object" && (x as { type?: unknown }).type === "doc";
}

export function RichTextArea({ editor }: { editor: Editor | null }) {
  return <EditorContent editor={editor} className="flex-1" />;
}

/* ---- Toolbar -------------------------------------------------------- */

function ToolButton({ label, on, disabled, onClick, children }: { label: string; on?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={on === undefined ? undefined : on}
      disabled={disabled}
      // Keep the text selection: don't let the button take focus on mouse down.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`grid size-11 shrink-0 place-items-center rounded-lg transition-colors disabled:opacity-35 md:size-9 ${
        on ? "bg-ink text-mist" : "text-quiet hover:bg-hair/60 hover:text-ink"
      }`}
    >
      {children}
    </button>
  );
}

const Sep = () => <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-hair" />;

export function Toolbar({ editor, onAddPhotos, className = "" }: { editor: Editor; onAddPhotos: () => void; className?: string }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      underline: e.isActive("underline"),
      strike: e.isActive("strike"),
      heading: e.isActive("heading"),
      bullets: e.isActive("bulletList"),
      numbers: e.isActive("orderedList"),
      tasks: e.isActive("taskList"),
      quote: e.isActive("blockquote"),
      link: e.isActive("link"),
      href: (e.getAttributes("link").href as string | undefined) ?? "",
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });
  const [linking, setLinking] = useState(false);
  const [url, setUrl] = useState("");
  const [linkError, setLinkError] = useState(false);
  const c = () => editor.chain().focus();

  function applyLink() {
    const raw = url.trim();
    if (!raw) {
      c().extendMarkRange("link").unsetLink().run();
      setLinking(false);
      return;
    }
    const href = /^[a-z]+:/i.test(raw) ? raw : `https://${raw}`;
    if (!SAFE_LINK.test(href)) return setLinkError(true);
    if (editor.state.selection.empty && !s.link) c().insertContent({ type: "text", text: raw, marks: [{ type: "link", attrs: { href } }] }).run();
    else c().extendMarkRange("link").setLink({ href }).run();
    setLinking(false);
  }

  if (linking) {
    return (
      <div className={`flex items-center gap-2 ${className}`} role="toolbar" aria-label="Link">
        <input
          autoFocus
          type="url"
          inputMode="url"
          aria-label="Link address"
          aria-invalid={linkError || undefined}
          placeholder="https://"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            setLinkError(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              applyLink();
            }
            if (e.key === "Escape") setLinking(false);
          }}
          className="min-h-9 min-w-0 flex-1 rounded-lg border border-hair bg-sheet px-3 text-step--1 focus:border-brass focus:outline-none aria-invalid:border-alarm"
        />
        <button type="button" onClick={applyLink} className="min-h-9 rounded-lg px-3 text-step--1 font-medium hover:bg-hair/60">
          {url.trim() ? "Apply" : "Remove link"}
        </button>
        <button type="button" onClick={() => setLinking(false)} className="min-h-9 rounded-lg px-3 text-step--1 text-quiet hover:bg-hair/60">
          Cancel
        </button>
      </div>
    );
  }

  return (
    <div className={`flex items-center gap-0.5 overflow-x-auto ${className}`} role="toolbar" aria-label="Formatting">
      <ToolButton label="Add photos or videos" onClick={onAddPhotos}>
        <IconPhoto />
      </ToolButton>
      <Sep />
      <ToolButton label="Heading" on={s.heading} onClick={() => c().toggleHeading({ level: 2 }).run()}>
        <IconHeading />
      </ToolButton>
      <ToolButton label="Bold" on={s.bold} onClick={() => c().toggleBold().run()}>
        <IconBold />
      </ToolButton>
      <ToolButton label="Italic" on={s.italic} onClick={() => c().toggleItalic().run()}>
        <IconItalic />
      </ToolButton>
      <ToolButton label="Underline" on={s.underline} onClick={() => c().toggleUnderline().run()}>
        <IconUnderline />
      </ToolButton>
      <ToolButton label="Strikethrough" on={s.strike} onClick={() => c().toggleStrike().run()}>
        <IconStrike />
      </ToolButton>
      <Sep />
      <ToolButton label="Bulleted list" on={s.bullets} onClick={() => c().toggleBulletList().run()}>
        <IconBullets />
      </ToolButton>
      <ToolButton label="Numbered list" on={s.numbers} onClick={() => c().toggleOrderedList().run()}>
        <IconNumbers />
      </ToolButton>
      <ToolButton label="Checklist" on={s.tasks} onClick={() => c().toggleTaskList().run()}>
        <IconChecklist />
      </ToolButton>
      <ToolButton label="Quote" on={s.quote} onClick={() => c().toggleBlockquote().run()}>
        <IconQuote />
      </ToolButton>
      <ToolButton
        label="Link"
        on={s.link}
        onClick={() => {
          setUrl(s.href);
          setLinkError(false);
          setLinking(true);
        }}
      >
        <IconLink />
      </ToolButton>
      <Sep />
      <ToolButton label="Undo" disabled={!s.canUndo} onClick={() => c().undo().run()}>
        <IconUndo />
      </ToolButton>
      <ToolButton label="Redo" disabled={!s.canRedo} onClick={() => c().redo().run()}>
        <IconRedo />
      </ToolButton>
    </div>
  );
}

/** Distance from the bottom of the layout viewport to the top of the on-screen keyboard (0 when hidden). */
export function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => setInset(Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)));
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, []);
  return inset;
}
