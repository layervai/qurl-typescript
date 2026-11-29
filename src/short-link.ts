import { RuntimeError } from "./errors.js";
const PREFIX = "s1.";
const MAX_LINK_BYTES = 8192;

/** Pinned endpoints, independent of the URL supplied by a sender. */
export interface ShortLinkOptions {
  readonly linkOrigin?: string;
  readonly resolverURL?: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}

export class ShortLinkError extends RuntimeError {
  constructor() {
    super("Short link could not be verified");
    this.name = "ShortLinkError";
  }
}

export function isShortLink(link: string): boolean {
  return link.includes("#") && /^s[0-9]/.test(link.slice(link.indexOf("#") + 1));
}

export async function shortLinkFingerprint(link: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode("NHP-QURL-SHORT-V1\0" + link),
  );
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** Retrieves and checks the original bytes; issuer verification must follow. */
export async function resolveShortLink(
  link: string,
  options: ShortLinkOptions = {},
): Promise<string> {
  try {
    const origin = options.linkOrigin ?? "https://qurl.link";
    const endpoint = options.resolverURL ?? "https://api.layerv.ai/v1/short-links/resolve";
    const base = new URL(origin);
    const target = new URL(endpoint);
    if (
      base.protocol !== "https:" ||
      base.origin !== origin ||
      target.protocol !== "https:" ||
      target.username ||
      target.password ||
      target.search ||
      target.hash
    )
      throw new ShortLinkError();
    const prefix = origin + "/#" + PREFIX;
    if (!link.startsWith(prefix)) throw new ShortLinkError();
    const fingerprint = link.slice(prefix.length);
    if (!/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(fingerprint)) throw new ShortLinkError();
    const response = await (options.fetch ?? globalThis.fetch)(endpoint, {
      method: "POST",
      redirect: "error",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ fingerprint }),
      signal: options.signal
        ? AbortSignal.any([options.signal, AbortSignal.timeout(15000)])
        : AbortSignal.timeout(15000),
    });
    if (response.status !== 200 || !response.body) throw new ShortLinkError();
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_LINK_BYTES * 2) throw new ShortLinkError();
        chunks.push(value);
      }
    } finally {
      await reader.cancel();
    }
    const raw = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      raw.set(chunk, offset);
      offset += chunk.length;
    }
    const original: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw))
      ?.data?.qurl_link;
    if (
      typeof original !== "string" ||
      original.length > MAX_LINK_BYTES ||
      !original.startsWith(origin + "/#qv2t1.") ||
      (await shortLinkFingerprint(original)) !== fingerprint
    )
      throw new ShortLinkError();
    return original;
  } catch {
    throw new ShortLinkError();
  }
}
