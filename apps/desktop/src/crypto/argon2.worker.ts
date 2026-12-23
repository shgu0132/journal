/// <reference lib="webworker" />
import { argon2InThread, type Argon2Params } from "@journal/crypto";

/*
 * Argon2id off the main thread, so the window keeps drawing (the key disc
 * keeps breathing) during the second or so it takes. The password arrives as
 * bytes transferred from the page and is wiped here once used.
 */

interface Request {
  id: number;
  password: Uint8Array<ArrayBuffer>;
  salt: Uint8Array<ArrayBuffer>;
  params: Argon2Params;
}

self.onmessage = async (e: MessageEvent<Request>) => {
  const { id, password, salt, params } = e.data;
  try {
    const out = await argon2InThread(password, salt, params);
    self.postMessage({ id, out }, [out.buffer]);
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : "Argon2 failed" });
  } finally {
    password.fill(0);
  }
};
