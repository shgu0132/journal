import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { MAX_MEDIA_BYTES } from "@journal/vault";
import { buildApp, hostName } from "./app.ts";

let root: string;
let vaultDir: string;
let webDir: string;
let app: FastifyInstance;

const H = { "x-journal": "1" };
const lockName = "0123456789abcdef0123456789abcdef.lock";

async function start(allowedUsers: string[] = [], rateLimitPerMinute?: number) {
  app = await buildApp({
    vaultDir,
    webDir,
    allowedUsers,
    allowedHosts: ["lenovo.tail0000.ts.net"],
    ...(rateLimitPerMinute ? { rateLimitPerMinute } : {}),
  });
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "journal-server-test-"));
  vaultDir = join(root, "vault");
  webDir = join(root, "web");
  await mkdir(vaultDir);
  await mkdir(webDir);
  await writeFile(join(webDir, "index.html"), "<!doctype html><title>Journal</title>");
  await writeFile(join(root, "secret.txt"), "outside the vault");
});

afterEach(async () => {
  await app?.close();
  await rm(root, { recursive: true, force: true });
});

describe("vault file API", () => {
  it("writes, reads, lists and deletes vault files", async () => {
    await start();
    expect((await app.inject({ method: "PUT", url: "/api/vault/dir?dir=entries", headers: H })).statusCode).toBe(204);
    const put = await app.inject({
      method: "PUT",
      url: "/api/vault/file?path=entries/abc.jenc",
      headers: { ...H, "content-type": "text/plain" },
      payload: "ciphertext",
    });
    expect(put.statusCode).toBe(204);
    expect(await readFile(join(vaultDir, "entries", "abc.jenc"), "utf8")).toBe("ciphertext");

    const get = await app.inject({ url: "/api/vault/file?path=entries/abc.jenc", headers: H });
    expect(get.body).toBe("ciphertext");
    expect(get.headers["cache-control"]).toBe("no-store");

    expect((await app.inject({ url: "/api/vault/list?dir=entries", headers: H })).json()).toEqual({ names: ["abc.jenc"] });
    expect((await app.inject({ url: "/api/vault/exists?path=entries", headers: H })).json()).toEqual({ exists: true });
    expect((await app.inject({ url: "/api/vault/exists?path=vault.json", headers: H })).json()).toEqual({ exists: false });

    expect((await app.inject({ method: "DELETE", url: "/api/vault/file?path=entries/abc.jenc", headers: H })).statusCode).toBe(204);
    expect((await app.inject({ url: "/api/vault/file?path=entries/abc.jenc", headers: H })).statusCode).toBe(404);
  });

  it("accepts OneDrive conflict-copy names and lock files", async () => {
    await start();
    await mkdir(join(vaultDir, "entries"));
    await mkdir(join(vaultDir, "locks"));
    for (const path of ["entries/3f2b6c1e-8a4d-4c2e-9b1a-0d5e7f9a1b2c-LENOVO.jenc", "entries/x (1).jenc", `locks/${lockName}`]) {
      const res = await app.inject({ method: "PUT", url: `/api/vault/file?path=${encodeURIComponent(path)}`, headers: { ...H, "content-type": "text/plain" }, payload: "x" });
      expect(res.statusCode, path).toBe(204);
    }
  });

  it.each([
    "../secret.txt",
    "entries/../../secret.txt",
    "/etc/passwd",
    "C:/Windows/win.ini",
    "entries\\..\\..\\secret.txt",
    "other/file.txt",
    "entries/sub/file.jenc",
    "locks/not-a-device.lock",
    "",
  ])("refuses the path %j", async (path) => {
    await start();
    const res = await app.inject({ url: `/api/vault/file?path=${encodeURIComponent(path)}`, headers: H });
    expect(res.statusCode).toBe(400);
  });

  it("only lists the vault's own folders", async () => {
    await start();
    for (const dir of ["..", ".", "", "entries/..", "C:/"]) {
      expect((await app.inject({ url: `/api/vault/list?dir=${encodeURIComponent(dir)}`, headers: H })).statusCode).toBe(400);
    }
  });

  it("requires the X-Journal header, so other sites can't call it", async () => {
    await start();
    const res = await app.inject({ url: "/api/vault/list?dir=entries" });
    expect(res.statusCode).toBe(403);
    const form = await app.inject({ method: "DELETE", url: "/api/vault/file?path=vault.json" });
    expect(form.statusCode).toBe(403);
  });

  it("refuses a body that isn't text", async () => {
    await start();
    const res = await app.inject({
      method: "PUT",
      url: "/api/vault/file?path=vault.json",
      headers: { ...H, "content-type": "application/json" },
      payload: { a: 1 },
    });
    expect(res.statusCode).toBe(415);
  });

  it("rate-limits the API", async () => {
    await start([], 3);
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await app.inject({ url: "/api/vault/list?dir=entries", headers: H })).statusCode);
    expect(codes).toEqual([200, 200, 200, 429, 429]);
  });
});

describe("tailnet user allowlist", () => {
  it("lets only the listed Tailscale logins in, for pages and API", async () => {
    await start(["Me@Example.com"]);
    expect((await app.inject({ url: "/" })).statusCode).toBe(403);
    expect((await app.inject({ url: "/", headers: { "tailscale-user-login": "someone@else.com" } })).statusCode).toBe(403);
    expect((await app.inject({ url: "/", headers: { "tailscale-user-login": "me@example.com" } })).statusCode).toBe(200);
    expect(
      (await app.inject({ url: "/api/vault/list?dir=entries", headers: { ...H, "tailscale-user-login": "me@example.com" } })).statusCode,
    ).toBe(200);
  });
});

describe("web app", () => {
  it("serves the pages with strict security headers", async () => {
    await start();
    const res = await app.inject({ url: "/" });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("<title>Journal</title>");
    expect(res.headers["content-security-policy"]).toContain("default-src 'self'");
    expect(res.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["strict-transport-security"]).toBeDefined();
  });

  it("doesn't serve files outside the web folder", async () => {
    await start();
    expect((await app.inject({ url: "/../secret.txt" })).statusCode).toBe(404);
    expect((await app.inject({ url: "/%2e%2e/secret.txt" })).statusCode).toBe(404);
  });
});

describe("host names", () => {
  it("answers only to localhost and the configured Tailscale name (no DNS rebinding)", async () => {
    await start(["me@github"]);
    const me = { ...H, "tailscale-user-login": "me@github" };
    const ask = (host: string) => app.inject({ url: "/api/vault/list?dir=entries", headers: { ...me, host } });
    await mkdir(join(vaultDir, "entries"));
    for (const ok of ["lenovo.tail0000.ts.net", "LENOVO.tail0000.ts.net:443", "localhost:8787", "127.0.0.1:8787", "[::1]:8787"]) {
      expect((await ask(ok)).statusCode, ok).toBe(200);
    }
    // A rebinding page sends its own name, whatever headers it forges.
    for (const bad of ["evil.example:8787", "lenovo.tail0000.ts.net.evil.example", "127.0.0.1.nip.io:8787"]) {
      expect((await ask(bad)).statusCode, bad).toBe(421);
    }
    expect((await app.inject({ url: "/", headers: { host: "evil.example" } })).statusCode).toBe(421);
  });

  it("reads host headers with ports, brackets and a trailing dot", () => {
    expect(hostName("Pc.Tailnet.ts.net.:443")).toBe("pc.tailnet.ts.net");
    expect(hostName("[::1]:8787")).toBe("::1");
    expect(hostName(undefined)).toBe("");
  });

  it("refuses entry names starting with a dot", async () => {
    await start();
    for (const p of ["entries/.", "entries/.hidden", "entries/..", "entries/a/b"]) {
      expect((await app.inject({ url: `/api/vault/file?path=${encodeURIComponent(p)}`, headers: H })).statusCode, p).toBe(400);
    }
  });
});

describe("photos", () => {
  const photo = "media/0b0e7a52-7a3c-4c1f-9a37-0d8c5a1f2b3c.jmed";
  it("stores photo files, up to the largest the app writes", async () => {
    await start();
    expect((await app.inject({ method: "PUT", url: "/api/vault/dir?dir=media", headers: H })).statusCode).toBe(204);
    const payload = "x".repeat(Math.ceil((MAX_MEDIA_BYTES + 16_384) * (4 / 3)) + 300);
    const put = await app.inject({ method: "PUT", url: `/api/vault/file?path=${photo}`, headers: { ...H, "content-type": "text/plain" }, payload });
    expect(put.statusCode).toBe(204);
    expect((await app.inject({ url: "/api/vault/list?dir=media", headers: H })).json()).toEqual({ names: [photo.slice(6)] });
  });

  it("accepts no other names there, and lets pages show decrypted pictures and videos", async () => {
    await start();
    for (const bad of ["media/x.jmed", "media/..jmed", `${photo}.exe`, photo.replace("media", "Media"), "media/../vault.json"]) {
      expect((await app.inject({ url: `/api/vault/file?path=${encodeURIComponent(bad)}`, headers: H })).statusCode).toBe(400);
    }
    expect((await app.inject({ url: "/" })).headers["content-security-policy"]).toContain("img-src 'self' data: blob:; media-src 'self' blob:;");
  });
});
