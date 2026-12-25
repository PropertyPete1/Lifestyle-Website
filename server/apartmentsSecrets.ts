import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

/**
 * Keeps a subscriber's own CRM key safe at rest (Dec 24, 2026). Each outside agent on the subscription connects
 * their own CRM; their key is sealed here before it is saved and opened only on the server at the moment a call
 * to their CRM is made. It is never logged, never returned to a browser and never shown again after it is typed
 * (only its last four characters are kept beside it, so they can tell which key is connected).
 *
 * AES-256-GCM with a fresh nonce per key. The sealing key is derived from the server's own secret, which is
 * already in the site's environment, so the deploy needs no new setting. If that secret is ever changed, saved
 * keys no longer open and each subscriber connects again; nothing else breaks.
 */

const VERSION = "v1";
const INFO = "ldr-apartments-crm-key";

function sealingKey(secret: string): Buffer {
  if (secret.length < 16) throw new Error("The server secret is not set, so CRM keys cannot be stored.");
  return Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), INFO, 32));
}

/** Seals a CRM key. The result is safe to store; it is different every time, even for the same key. */
export function sealCrmKey(plain: string, secret: string = process.env.JWT_SECRET ?? ""): string {
  const value = plain.trim();
  if (!value) throw new Error("There is no key to store.");
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", sealingKey(secret), nonce);
  const sealed = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [VERSION, nonce.toString("base64url"), cipher.getAuthTag().toString("base64url"), sealed.toString("base64url")].join(".");
}

/** Opens a sealed CRM key. Null when it cannot be opened (changed, cut short, or sealed under another secret); never throws, never logs. */
export function openCrmKey(sealed: string | null | undefined, secret: string = process.env.JWT_SECRET ?? ""): string | null {
  const parts = (sealed ?? "").split(".");
  if (parts.length !== 4 || parts[0] !== VERSION) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", sealingKey(secret), Buffer.from(parts[1], "base64url"));
    decipher.setAuthTag(Buffer.from(parts[2], "base64url"));
    const plain = Buffer.concat([decipher.update(Buffer.from(parts[3], "base64url")), decipher.final()]).toString("utf8");
    return plain || null;
  } catch {
    return null;
  }
}

/** The last four characters, the only part of a key that is ever shown again. Shorter keys show nothing. */
export function crmKeyLast4(plain: string): string | null {
  const value = plain.trim();
  return value.length >= 12 ? value.slice(-4) : null;
}
