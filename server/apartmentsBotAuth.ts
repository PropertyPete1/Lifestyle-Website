import { createHash, createPrivateKey, createPublicKey, hkdfSync, randomBytes, sign, type KeyObject } from "node:crypto";
import type { Express, Request, Response } from "express";

/**
 * Our reader signs its requests (queue item 38, Dec 31 2026).
 *
 * Why: 33 of the 34 paying communities whose pages turn our reader away sit behind one gatekeeper, and that
 * gatekeeper runs a program for readers that say who they are in a way that can be proved ("Web Bot Auth":
 * HTTP Message Signatures, RFC 9421, with an Ed25519 key published at a well-known address on our own site).
 * A site owner's rules can then let a known, verified reader through.
 *
 * What this is and is not. It is the opposite of a disguise: every request names us and carries a signature
 * anyone can check against the public key on our own site. It answers no check for a person, sends no cookie,
 * borrows no browser's name and changes nothing about when a refusal ends a visit. A site that still says no
 * is still left alone.
 *
 * The key. It is worked out from the server's own secret (already in the site's settings), so the deploy needs
 * no new setting and nobody ever sees or types it. Only the public half is published. If the server secret
 * ever changes, the key changes with it and the reader has to be registered again.
 *
 * Written to the gatekeeper's published rules as read on Dec 31 2026: Ed25519 only; key id = the base64url
 * SHA-256 JWK thumbprint (RFC 8037 A.3); requests cover "@authority" and "signature-agent" with tag
 * "web-bot-auth"; Signature-Agent is a plain quoted https address (NOT the dictionary form); the directory
 * answer is itself signed over "@authority";req with tag "http-message-signatures-directory".
 */

/** One switch. False: the reader sends exactly what it sent before and the directory answers 404. */
export const BOT_AUTH_ON = true;

/** Where the public key lives. The Signature-Agent header names this site; the directory is at the path below. */
export const BOT_AUTH_AGENT = "https://lifestyledesignrealty.com";
export const BOT_AUTH_DIRECTORY_PATH = "/.well-known/http-message-signatures-directory";
export const BOT_AUTH_DIRECTORY_TYPE = "application/http-message-signatures-directory+json";
export const BOT_AUTH_REQUEST_TAG = "web-bot-auth";
export const BOT_AUTH_DIRECTORY_TAG = "http-message-signatures-directory";
/** A request's signature is good for one minute; the directory's for five. */
export const BOT_AUTH_REQUEST_SECONDS = 60;
export const BOT_AUTH_DIRECTORY_SECONDS = 300;

const INFO = "ldr-apartments-reader-signing-key";
const PKCS8_ED25519_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

export type BotKey = { privateKey: KeyObject; jwk: { kty: "OKP"; crv: "Ed25519"; x: string }; keyid: string };

/** The key id every verifier works out for itself: SHA-256 over the JWK's required members in name order (RFC 7638, RFC 8037 A.3). */
export function jwkThumbprint(x: string): string {
  return createHash("sha256").update(`{"crv":"Ed25519","kty":"OKP","x":"${x}"}`).digest("base64url");
}

let cached: { secret: string; key: BotKey } | null = null;

/** The reader's key, or null when the server has no secret to work it out from (then nothing is signed). */
export function botKey(secret: string = process.env.JWT_SECRET ?? ""): BotKey | null {
  if (secret.length < 16) return null;
  if (cached?.secret === secret) return cached.key;
  const seed = Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), INFO, 32));
  const privateKey = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]), format: "der", type: "pkcs8" });
  const x = String(createPublicKey(privateKey).export({ format: "jwk" }).x);
  const key: BotKey = { privateKey, jwk: { kty: "OKP", crv: "Ed25519", x }, keyid: jwkThumbprint(x) };
  cached = { secret, key };
  return key;
}

/** What is published: the public half only. */
export function directoryBody(key: BotKey): string {
  return JSON.stringify({ keys: [{ kty: key.jwk.kty, crv: key.jwk.crv, x: key.jwk.x }] });
}

function params(key: BotKey, tag: string, nowMs: number, seconds: number, nonce: string): string {
  const created = Math.floor(nowMs / 1000);
  return `;created=${created};keyid="${key.keyid}";alg="ed25519";expires=${created + seconds};nonce="${nonce}";tag="${tag}"`;
}

/** The host as a verifier sees it: lower case, no default port. Null for anything that is not a plain host. */
export function authorityOf(host: string | null | undefined): string | null {
  const value = (host ?? "").trim().toLowerCase().replace(/:443$/, "");
  return /^[a-z0-9.-]{1,253}(:\d{1,5})?$/.test(value) ? value : null;
}

export type SignDeps = { now?: () => number; nonce?: () => string; secret?: string };
const freshNonce = () => randomBytes(32).toString("base64");

/**
 * The three headers that go on one request to one host. Empty when signing is off, the server has no secret,
 * or the address is not https. The signature covers the host and our own name, nothing of the page asked for.
 */
export function signedRequestHeaders(url: URL, deps: SignDeps = {}): Record<string, string> {
  if (!BOT_AUTH_ON || url.protocol !== "https:") return {};
  const key = botKey(deps.secret);
  const authority = authorityOf(url.host);
  if (!key || !authority) return {};
  const agent = `"${BOT_AUTH_AGENT}"`;
  const inner = `("@authority" "signature-agent")${params(key, BOT_AUTH_REQUEST_TAG, (deps.now ?? Date.now)(), BOT_AUTH_REQUEST_SECONDS, (deps.nonce ?? freshNonce)())}`;
  const base = `"@authority": ${authority}\n"signature-agent": ${agent}\n"@signature-params": ${inner}`;
  return {
    "signature-agent": agent,
    "signature-input": `sig1=${inner}`,
    signature: `sig1=:${sign(null, Buffer.from(base, "utf8"), key.privateKey).toString("base64")}:`,
  };
}

/** The two headers on the directory's own answer: proof that whoever serves the key also holds it. */
export function signedDirectoryHeaders(host: string | null | undefined, deps: SignDeps = {}): Record<string, string> | null {
  const key = botKey(deps.secret);
  const authority = authorityOf(host);
  if (!key || !authority) return null;
  const inner = `("@authority";req)${params(key, BOT_AUTH_DIRECTORY_TAG, (deps.now ?? Date.now)(), BOT_AUTH_DIRECTORY_SECONDS, (deps.nonce ?? freshNonce)())}`;
  const base = `"@authority";req: ${authority}\n"@signature-params": ${inner}`;
  return {
    "Signature-Input": `sig1=${inner}`,
    Signature: `sig1=:${sign(null, Buffer.from(base, "utf8"), key.privateKey).toString("base64")}:`,
  };
}

/**
 * The host the directory's signature is made for: the public name the asker typed, never the server's inside name.
 *
 * Found Jan 1 2027: the site sits behind its host's proxy, so `Host` here is an inside name nobody outside ever
 * asked for, and the gatekeeper's check of the signature failed ("signatures aren't valid"). The proxy passes the
 * public name along as X-Forwarded-Host. Only our own two public names are ever signed for; anything else gets
 * the site's own name, which is the address that was registered.
 */
export const BOT_AUTH_AUTHORITY = new URL(BOT_AUTH_AGENT).host;
const OUR_HOSTS = new Set([BOT_AUTH_AUTHORITY, `www.${BOT_AUTH_AUTHORITY}`]);

export function directoryAuthority(headers: Record<string, string | string[] | undefined>): string {
  for (const name of ["x-forwarded-host", "host"]) {
    const raw = headers[name];
    const first = (Array.isArray(raw) ? raw[0] : raw)?.split(",")[0];
    const host = authorityOf(first);
    if (host && OUR_HOSTS.has(host)) return host;
  }
  return BOT_AUTH_AUTHORITY;
}

/** GET the public key. No sign-in, no cookie, nothing about any person; the same answer for everyone. */
export function botDirectoryHandler(deps: SignDeps = {}) {
  return (req: Request, res: Response) => {
    const key = BOT_AUTH_ON ? botKey(deps.secret) : null;
    const signed = key ? signedDirectoryHeaders(directoryAuthority(req.headers), deps) : null;
    if (!key || !signed) { res.status(404).type("text/plain").send("Not found"); return; }
    res.status(200).set({ "Content-Type": BOT_AUTH_DIRECTORY_TYPE, "Cache-Control": "no-store", ...signed }).send(directoryBody(key));
  };
}

export function registerBotDirectory(app: Express) {
  app.get(BOT_AUTH_DIRECTORY_PATH, botDirectoryHandler());
}
