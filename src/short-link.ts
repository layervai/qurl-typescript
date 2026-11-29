import { QURLError } from "./errors.js";
const PREFIX = "s1.";
const MAX_LINK_LENGTH = 8192;
const RESOLVE_TIMEOUT_MS = 15000;

/** Pinned endpoints, independent of the URL supplied by a sender. */
export interface ShortLinkOptions {
  readonly linkOrigin?: string;
  readonly resolverURL?: string;
  /** Resolver transport only; protected-content fetch is not reused. */
  readonly fetch?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}

export class ShortLinkError extends QURLError {
  constructor(readonly reason: "invalid" | "unavailable" | "not_found" | "mismatch" = "invalid") {
    super({
      status: 0,
      code: "short_link_error",
      title: "Short Link Error",
      detail: "Short link could not be verified",
    });
    this.name = "ShortLinkError";
  }
}

// Reserve declared versions so unsupported short credentials fail closed.
export function isShortLink(link: string): boolean {
  return link.includes("#") && /^s[0-9]+\./.test(link.slice(link.indexOf("#") + 1));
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

export function shortLinkEndpoints(options: ShortLinkOptions = {}) {
  if (
    !options ||
    typeof options !== "object" ||
    (options.fetch !== undefined && typeof options.fetch !== "function")
  )
    throw new ShortLinkError();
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
  return { origin, endpoint };
}

/** Retrieves and checks the original bytes; issuer verification must follow. */
export async function resolveShortLink(
  link: string,
  options: ShortLinkOptions = {},
): Promise<string> {
  try {
    const { origin, endpoint } = shortLinkEndpoints(options);
    const prefix = origin + "/#" + PREFIX;
    if (!link.startsWith(prefix)) throw new ShortLinkError();
    const fingerprint = link.slice(prefix.length);
    if (!/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(fingerprint)) throw new ShortLinkError();
    const response = await (options.fetch ?? globalThis.fetch)
      .call(globalThis, endpoint, {
        method: "POST",
        redirect: "error",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        cache: "no-store",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ fingerprint }),
        signal: options.signal
          ? AbortSignal.any([options.signal, AbortSignal.timeout(RESOLVE_TIMEOUT_MS)])
          : AbortSignal.timeout(RESOLVE_TIMEOUT_MS),
      })
      .catch(() => {
        throw new ShortLinkError("unavailable");
      });
    if (response.status !== 200 || !response.body) {
      await response.body?.cancel().catch(() => {});
      throw new ShortLinkError(
        response.status === 404
          ? "not_found"
          : response.status >= 500 || response.status === 429
            ? "unavailable"
            : "invalid",
      );
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read().catch(() => {
          throw new ShortLinkError("unavailable");
        });
        if (done) break;
        size += value.byteLength;
        if (size > MAX_LINK_LENGTH * 2) throw new ShortLinkError();
        chunks.push(value);
      }
    } finally {
      await reader.cancel().catch(() => {});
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
      original.length > MAX_LINK_LENGTH ||
      !original.startsWith(origin + "/#qv2t1.")
    )
      throw new ShortLinkError();
    if ((await shortLinkFingerprint(original)) !== fingerprint)
      throw new ShortLinkError("mismatch");
    return original;
  } catch (error) {
    options?.signal?.throwIfAborted();
    if (error instanceof ShortLinkError) throw error;
    throw new ShortLinkError();
  }
}
