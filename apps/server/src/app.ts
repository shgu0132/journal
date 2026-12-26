import { existsSync } from "node:fs";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import fastifyStatic from "@fastify/static";
import rateLimit from "@fastify/rate-limit";
import { NodeFs } from "@journal/vault/node";

/*
 * The tailnet vault server. It serves the journal's web pages and reads and
 * writes files in one vault folder. It never sees a password or a key: every
 * file it handles is already encrypted by the browser.
 *
 * Reachable only through `tailscale serve` (it listens on 127.0.0.1), which
 * adds HTTPS and tells us which tailnet user is asking.
 */

export interface ServerOptions {
  /** The vault folder (can be inside OneDrive). */
  vaultDir: string;
  /** The built web app (apps/desktop/dist). */
  webDir: string;
  /**
   * Tailscale logins allowed in (e.g. "you@example.com"). Empty means anyone
   * who can reach the server, i.e. everyone on your tailnet.
   */
  allowedUsers: string[];
  /**
   * Host names this server answers to besides localhost, e.g. the PC's
   * "pc.tailnet.ts.net". Anything else is refused, which stops DNS-rebinding
   * pages (a site that points its own name at 127.0.0.1) from reaching it.
   */
  allowedHosts?: string[];
  /** Requests per minute per user, across the API. */
  rateLimitPerMinute?: number;
  logger?: boolean;
}

/** Only the vault's own layout can be touched. Entry names can't start with a dot. */
const FILE_PATH = /^(vault\.json|entries\/[A-Za-z0-9 _()'-][A-Za-z0-9 ._()'-]{0,199}|media\/[0-9a-f-]{36}\.jmed|locks\/[0-9a-f]{32}\.lock)$/;
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "::1"];

/** "Name:port" or "[v6]:port" to a lowercase name. */
export function hostName(header: string | undefined): string {
  const h = (header ?? "").trim().toLowerCase();
  if (h.startsWith("[")) return h.slice(1, h.indexOf("]"));
  return h.replace(/:\d+$/, "").replace(/\.$/, "");
}
const DIRS = new Set(["entries", "media", "locks"]);

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

class BadPath extends Error {}

function checkPath(path: unknown): string {
  if (typeof path !== "string" || !FILE_PATH.test(path) || path.includes("..")) throw new BadPath();
  return path;
}

function checkDir(dir: unknown): string {
  if (typeof dir !== "string" || !DIRS.has(dir)) throw new BadPath();
  return dir;
}

export async function buildApp(opts: ServerOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ?? false,
    bodyLimit: 8 * 1024 * 1024,
    // tailscale serve is the only client; it sits on this machine.
    trustProxy: "127.0.0.1",
  });
  const fs = new NodeFs(opts.vaultDir);
  const allowed = new Set(opts.allowedUsers.map((u) => u.toLowerCase()));
  const hosts = new Set([...LOCAL_HOSTS, ...(opts.allowedHosts ?? []).map((h) => hostName(h))]);

  // Who is asking: the tailnet login that tailscale serve vouches for.
  const userOf = (req: FastifyRequest) => String(req.headers["tailscale-user-login"] ?? "").toLowerCase();

  app.addHook("onRequest", async (req, reply) => {
    // Checked first: a rebinding page can set any header, but not the Host it was loaded from.
    const host = hostName(req.headers.host);
    if (!hosts.has(host)) {
      req.log.warn({ host }, "Refused a request for an unknown host name. If this is your Tailscale name, add it to JOURNAL_HOSTS.");
      return reply.code(421).type("text/plain").send("Unknown host.");
    }
    if (allowed.size > 0 && !allowed.has(userOf(req))) {
      return reply.code(403).type("text/plain").send("Not allowed.");
    }
  });

  app.addHook("onSend", async (req, reply) => {
    reply.header("Content-Security-Policy", CSP);
    reply.header("Strict-Transport-Security", "max-age=31536000");
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Referrer-Policy", "no-referrer");
    reply.header("Cross-Origin-Opener-Policy", "same-origin");
    reply.header("Cross-Origin-Resource-Policy", "same-origin");
    reply.header("Permissions-Policy", "publickey-credentials-get=(self), publickey-credentials-create=(self), camera=(), microphone=(), geolocation=()");
    if (req.url.startsWith("/api/")) reply.header("Cache-Control", "no-store");
  });

  await app.register(async (api) => {
    await api.register(rateLimit, {
      max: opts.rateLimitPerMinute ?? 600,
      timeWindow: "1 minute",
      keyGenerator: (req) => userOf(req) || req.ip,
    });

    // A custom header can't be sent cross-site without a CORS preflight,
    // which we never answer: other sites can't drive this API.
    api.addHook("onRequest", async (req, reply) => {
      if (req.headers["x-journal"] !== "1") return reply.code(403).type("text/plain").send("Missing X-Journal header.");
    });

    api.setErrorHandler(async (err: Error & { code?: string; statusCode?: number }, _req, reply: FastifyReply) => {
      if (err instanceof BadPath) return reply.code(400).send({ error: "Not a vault path" });
      if (err.code === "ENOENT") return reply.code(404).send({ error: "Not found" });
      if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: err.message });
      api.log.error(err);
      return reply.code(500).send({ error: "The vault folder couldn't be read or written." });
    });

    type Q = { Querystring: { path?: string; dir?: string } };

    api.get<Q>("/api/vault/file", async (req, reply) => {
      const text = await fs.readText(checkPath(req.query.path));
      return reply.type("text/plain; charset=utf-8").send(text);
    });

    api.put<Q & { Body: string }>("/api/vault/file", async (req, reply) => {
      const path = checkPath(req.query.path);
      if (typeof req.body !== "string") return reply.code(415).send({ error: "Send text/plain" });
      await fs.writeTextAtomic(path, req.body);
      return reply.code(204).send();
    });

    api.delete<Q>("/api/vault/file", async (req, reply) => {
      await fs.remove(checkPath(req.query.path));
      return reply.code(204).send();
    });

    api.get<Q>("/api/vault/exists", async (req) => {
      const p = req.query.path;
      const target = typeof p === "string" && DIRS.has(p) ? p : checkPath(p);
      return { exists: await fs.exists(target) };
    });

    api.get<Q>("/api/vault/list", async (req) => ({ names: await fs.list(checkDir(req.query.dir)) }));

    api.put<Q>("/api/vault/dir", async (req, reply) => {
      await fs.mkdirp(checkDir(req.query.dir));
      return reply.code(204).send();
    });
  });

  if (existsSync(opts.webDir)) {
    await app.register(fastifyStatic, { root: opts.webDir, index: "index.html", wildcard: false });
  } else {
    app.get("/", async (_req, reply) =>
      reply.type("text/plain").send("The web app isn't built yet. Run: npm run build"),
    );
  }

  return app;
}
