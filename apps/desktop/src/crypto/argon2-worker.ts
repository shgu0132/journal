import { argon2InThread, setArgon2Backend, type Argon2Backend, type Bytes } from "@journal/crypto";

/*
 * Routes every argon2() call to a Web Worker. If the worker can't start
 * (an old webview, a stricter CSP), it falls back to the main thread, which
 * is slower to draw but gives the same result.
 */

type Pending = { resolve: (b: Bytes) => void; reject: (e: Error) => void };

let worker: Worker | null = null;
let broken = false;
let nextId = 1;
const pending = new Map<number, Pending>();

function failAll(reason: string) {
  broken = true;
  worker?.terminate();
  worker = null;
  for (const p of pending.values()) p.reject(new Error(reason));
  pending.clear();
}

function getWorker(): Worker | null {
  if (broken || typeof Worker === "undefined") return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL("./argon2.worker.ts", import.meta.url), { type: "module", name: "argon2" });
  } catch {
    broken = true;
    return null;
  }
  worker.onmessage = (e: MessageEvent<{ id: number; out?: Uint8Array; error?: string }>) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if (e.data.out) p.resolve(new Uint8Array(e.data.out));
    else p.reject(new Error(e.data.error ?? "Argon2 failed"));
  };
  worker.onerror = () => failAll("worker failed");
  return worker;
}

const viaWorker: Argon2Backend = async (password, salt, params) => {
  try {
    const w = getWorker();
    if (!w) return await argon2InThread(password, salt, params);
    const id = nextId++;
    const copy = password.slice(); // transferred to the worker, which wipes it
    try {
      return await new Promise<Bytes>((resolve, reject) => {
        pending.set(id, { resolve, reject });
        w.postMessage({ id, password: copy, salt: salt.slice(), params }, [copy.buffer]);
      });
    } catch {
      // The worker died (blocked by policy, out of memory): do it here instead.
      return await argon2InThread(password, salt, params);
    }
  } finally {
    password.fill(0);
  }
};

/** Call once at start-up. */
export function installArgon2Worker(): void {
  setArgon2Backend(viaWorker);
}
