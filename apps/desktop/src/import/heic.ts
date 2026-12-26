type Reply = { id: number; error?: string; data?: Uint8ClampedArray<ArrayBuffer>; width?: number; height?: number };

let worker: Worker | null = null;
let nextId = 1;
let idle = 0;
const pending = new Map<number, { resolve: (r: Reply) => void; reject: (e: Error) => void }>();

function stop(reason: string) {
  worker?.terminate();
  worker = null;
  for (const p of pending.values()) p.reject(new Error(reason));
  pending.clear();
}

function start(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./heic.worker.ts", import.meta.url), { type: "module", name: "heic" });
  worker.onmessage = (e: MessageEvent<Reply>) => {
    const p = pending.get(e.data.id);
    pending.delete(e.data.id);
    if (e.data.error) p?.reject(new Error(e.data.error));
    else p?.resolve(e.data);
  };
  worker.onerror = () => stop("The photo converter stopped");
  return worker;
}

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

export const isHeic = (b: Uint8Array): boolean => ascii(b, 4, 8) === "ftyp" && /^(hei|hev|mif1|msf1)/.test(ascii(b, 8, 12));

/** iPhones save in the wider "Display P3" colours. Read as plain sRGB they'd look washed out. */
export function isDisplayP3(b: Uint8Array): boolean {
  const head = new TextDecoder("latin1").decode(b.subarray(0, 64 * 1024));
  return head.includes("D\0i\0s\0p\0l\0a\0y\0 \0P\x003") || head.includes("Display P3") || head.includes("nclx\0\x0c");
}

export async function decodeHeic(bytes: Uint8Array): Promise<ImageBitmap> {
  window.clearTimeout(idle);
  try {
    const id = nextId++;
    const r = await new Promise<Reply>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      start().postMessage({ id, bytes });
    });
    const pixels = new ImageData(r.data!, r.width!, r.height!, { colorSpace: isDisplayP3(bytes) ? "display-p3" : "srgb" });
    return await createImageBitmap(pixels);
  } finally {
    // The decoder keeps the memory of its largest photo: let it go when the work is done.
    if (pending.size === 0) idle = window.setTimeout(() => pending.size === 0 && stop("idle"), 20_000);
  }
}
