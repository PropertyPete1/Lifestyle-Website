import { createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { BOT_AUTH_AGENT, BOT_AUTH_DIRECTORY_PATH, BOT_AUTH_DIRECTORY_TYPE, authorityOf, botDirectoryHandler, botKey, directoryAuthority, directoryBody, jwkThumbprint, signedDirectoryHeaders, signedRequestHeaders } from "./apartmentsBotAuth";
import { politeGet, type SiteDeps } from "./apartmentsSiteImport";
import { SITE_USER_AGENT } from "./apartmentsSiteParse";

const SECRET = "a-made-up-server-secret-for-tests-only";
const NOW = 1_800_000_000_000;
const fixed = { secret: SECRET, now: () => NOW, nonce: () => "bm9uY2U=" };

/** Checks a signature the way an outside verifier would: from the published directory alone. */
function verifies(directoryJson: string, base: string, signatureHeader: string): boolean {
  const jwk = JSON.parse(directoryJson).keys[0];
  const raw = /^sig1=:([A-Za-z0-9+/=]+):$/.exec(signatureHeader)?.[1] ?? "";
  return verify(null, Buffer.from(base, "utf8"), createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(raw, "base64"));
}

describe("the reader's signing key", () => {
  it("works out the key id the published way (RFC 8037 A.3's own example)", () => {
    expect(jwkThumbprint("11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo")).toBe("kPrK_qmxVWaYVA9wwBF6Iuo3vVzz7TxHCTwXBygrS4k");
  });

  it("is the same key every time for one server secret, another for another, and none with no secret", () => {
    const a = botKey(SECRET)!;
    expect(botKey(SECRET)!.keyid).toBe(a.keyid);
    expect(botKey("another-made-up-secret-entirely")!.keyid).not.toBe(a.keyid);
    expect(a.keyid).toHaveLength(43);
    expect(botKey("")).toBeNull();
    expect(botKey("short")).toBeNull();
  });

  it("publishes the public half only", () => {
    const body = directoryBody(botKey(SECRET)!);
    expect(JSON.parse(body)).toEqual({ keys: [{ kty: "OKP", crv: "Ed25519", x: botKey(SECRET)!.jwk.x }] });
    expect(body).not.toMatch(/"d"/);
    expect(body).not.toContain(SECRET);
  });
});

describe("a signed request", () => {
  it("carries three headers an outsider can check against the directory", () => {
    const headers = signedRequestHeaders(new URL("https://www.Elmrow-Sample.com/floor-plans?x=1"), fixed);
    const key = botKey(SECRET)!;
    expect(headers["signature-agent"]).toBe(`"${BOT_AUTH_AGENT}"`);
    const created = NOW / 1000;
    const inner = `("@authority" "signature-agent");created=${created};keyid="${key.keyid}";alg="ed25519";expires=${created + 60};nonce="bm9uY2U=";tag="web-bot-auth"`;
    expect(headers["signature-input"]).toBe(`sig1=${inner}`);
    const base = `"@authority": www.elmrow-sample.com\n"signature-agent": "${BOT_AUTH_AGENT}"\n"@signature-params": ${inner}`;
    expect(verifies(directoryBody(key), base, headers.signature)).toBe(true);
    // The same signature does not pass for another host.
    expect(verifies(directoryBody(key), base.replace("www.elmrow-sample.com", "www.other-sample.com"), headers.signature)).toBe(false);
  });

  it("names us plainly: a quoted https address, never the dictionary form", () => {
    const agent = signedRequestHeaders(new URL("https://a-sample.com/"), fixed)["signature-agent"];
    expect(agent).toMatch(/^"https:\/\/[a-z.]+"$/);
    expect(agent).not.toContain("=");
  });

  it("signs nothing without a server secret or for an address that is not https", () => {
    expect(signedRequestHeaders(new URL("https://a-sample.com/"), { secret: "" })).toEqual({});
    expect(signedRequestHeaders(new URL("http://a-sample.com/"), fixed)).toEqual({});
  });

  it("uses a new nonce each time", () => {
    const one = signedRequestHeaders(new URL("https://a-sample.com/"), { secret: SECRET });
    const two = signedRequestHeaders(new URL("https://a-sample.com/"), { secret: SECRET });
    expect(one["signature-input"]).not.toBe(two["signature-input"]);
  });

  it("reads a host the way a verifier does", () => {
    expect(authorityOf("WWW.Sample.com:443")).toBe("www.sample.com");
    expect(authorityOf("sample.com:8443")).toBe("sample.com:8443");
    expect(authorityOf("bad host\r\nx: y")).toBeNull();
    expect(authorityOf(undefined)).toBeNull();
  });
});

describe("the key directory", () => {
  function ask(host: string | undefined, secret = SECRET, forwarded?: string) {
    const out: { status?: number; headers: Record<string, string>; body?: string } = { headers: {} };
    const res = {
      status(code: number) { out.status = code; return res; },
      set(h: Record<string, string>) { Object.assign(out.headers, h); return res; },
      type(t: string) { out.headers["Content-Type"] = t; return res; },
      send(body: string) { out.body = body; return res; },
    };
    botDirectoryHandler({ ...fixed, secret })({ headers: { host, ...(forwarded ? { "x-forwarded-host": forwarded } : {}) } } as never, res as never);
    return out;
  }

  it("answers with the key, the right type, and its own signature over the host asked", () => {
    const got = ask("lifestyledesignrealty.com");
    expect(got.status).toBe(200);
    expect(got.headers["Content-Type"]).toBe(BOT_AUTH_DIRECTORY_TYPE);
    const key = botKey(SECRET)!;
    const created = NOW / 1000;
    const inner = `("@authority";req);created=${created};keyid="${key.keyid}";alg="ed25519";expires=${created + 300};nonce="bm9uY2U=";tag="http-message-signatures-directory"`;
    expect(got.headers["Signature-Input"]).toBe(`sig1=${inner}`);
    expect(verifies(got.body!, `"@authority";req: lifestyledesignrealty.com\n"@signature-params": ${inner}`, got.headers.Signature)).toBe(true);
    expect(got.headers["Set-Cookie"]).toBeUndefined();
  });

  it("is not there when the server has no secret", () => {
    expect(ask("lifestyledesignrealty.com", "").status).toBe(404);
    expect(signedDirectoryHeaders(undefined, fixed)).toBeNull();
  });

  it("signs for the public name even when the server is asked by its inside name (behind the host's proxy)", () => {
    const key = botKey(SECRET)!;
    const created = NOW / 1000;
    const inner = `("@authority";req);created=${created};keyid="${key.keyid}";alg="ed25519";expires=${created + 300};nonce="bm9uY2U=";tag="http-message-signatures-directory"`;
    for (const got of [ask("abc-123.a.run.app", SECRET, "lifestyledesignrealty.com"), ask("abc-123.a.run.app"), ask("bad host"), ask("10.0.0.7:3000", SECRET, "evil.example")]) {
      expect(got.status).toBe(200);
      expect(verifies(got.body!, `"@authority";req: lifestyledesignrealty.com\n"@signature-params": ${inner}`, got.headers.Signature)).toBe(true);
    }
    const www = ask("abc-123.a.run.app", SECRET, "WWW.lifestyledesignrealty.com, 10.0.0.1");
    expect(verifies(www.body!, `"@authority";req: www.lifestyledesignrealty.com\n"@signature-params": ${inner}`, www.headers.Signature)).toBe(true);
    expect(directoryAuthority({ host: "lifestyledesignrealty.com:443" })).toBe("lifestyledesignrealty.com");
    expect(directoryAuthority({})).toBe("lifestyledesignrealty.com");
  });

  it("is never kept by a cache, so its short-lived signature is always fresh", () => {
    expect(ask("lifestyledesignrealty.com").headers["Cache-Control"]).toBe("no-store");
  });

  it("is at the well-known address and on the agent's own site", () => {
    expect(BOT_AUTH_DIRECTORY_PATH).toBe("/.well-known/http-message-signatures-directory");
    expect(BOT_AUTH_AGENT).toBe("https://lifestyledesignrealty.com");
  });
});

describe("the site's reader, signing", () => {
  const before = process.env.JWT_SECRET;
  afterEach(() => { if (before === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = before; });

  function world() {
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const fetcher = (async (input: URL | string, init?: RequestInit) => {
      const url = String(input);
      seen.push({ url, headers: { ...(init?.headers as Record<string, string>) } });
      if (url === "https://elmrow-sample.com/") return new Response(null, { status: 301, headers: { location: "https://www.elmrow-sample.com/" } });
      return new Response("<html>hello</html>", { status: 200, headers: { "content-type": "text/html" } });
    }) as typeof fetch;
    const deps: SiteDeps = { fetcher, resolve: async () => ["93.184.216.34"], wait: async () => undefined };
    return { seen, deps };
  }

  it("signs every request for its own host, redirects included, and still says who it is in the user agent", async () => {
    process.env.JWT_SECRET = SECRET;
    const { seen, deps } = world();
    await politeGet("https://elmrow-sample.com/", { accept: "text/html", maxBytes: 10_000, timeoutMs: 1000 }, deps);
    expect(seen).toHaveLength(2);
    const key = botKey(SECRET)!;
    for (const [i, host] of ["elmrow-sample.com", "www.elmrow-sample.com"].entries()) {
      const h = seen[i].headers;
      expect(h["user-agent"]).toBe(SITE_USER_AGENT);
      expect(Object.keys(h).sort()).toEqual(["accept", "signature", "signature-agent", "signature-input", "user-agent"]);
      const inner = h["signature-input"].replace(/^sig1=/, "");
      expect(verifies(directoryBody(key), `"@authority": ${host}\n"signature-agent": ${h["signature-agent"]}\n"@signature-params": ${inner}`, h.signature)).toBe(true);
    }
  });

  it("sends exactly what it always sent when the server has no secret", async () => {
    delete process.env.JWT_SECRET;
    const { seen, deps } = world();
    await politeGet("https://www.elmrow-sample.com/", { accept: "text/html", maxBytes: 10_000, timeoutMs: 1000 }, deps);
    expect(Object.keys(seen[0].headers).sort()).toEqual(["accept", "user-agent"]);
  });

  it("is a signature and nothing else: no call out, no cookie, no browser's name, no waiting out a check", () => {
    const code = readFileSync(new URL("./apartmentsBotAuth.ts", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    for (const banned of [/fetch\(|https?\.request|axios/, /set-cookie|cf_clearance|__cf_bm/i, /Mozilla\/5\.0|Chrome\/\d|Googlebot/i, /puppeteer|playwright|headless/i, /setTimeout|challenge/i, /console\./]) expect(code).not.toMatch(banned);
  });
});
