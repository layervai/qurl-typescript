import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import {
  isShortLink,
  resolveShortLink,
  shortLinkFingerprint,
  ShortLinkError,
} from "./short-link.js";

const original = "https://qurl.link/#qv2t1.1.1.1.YQ.Yg.Yw";
const fingerprint = createHash("sha256")
  .update("NHP-QURL-SHORT-V1\0" + original)
  .digest("base64url");
const short = "https://qurl.link/#s1." + fingerprint;

describe("short links", () => {
  it("uses a full SHA-256 commitment and has 65 characters", async () => {
    expect(short.length).toBe(65);
    expect(fingerprint).toBe("HjzQ4YUb4dPBxs6pSqqdOwlnnQH5YlAAJEBRiQqmzho");
    expect(await shortLinkFingerprint(original)).toBe(fingerprint);
    expect(isShortLink(short)).toBe(true);
    expect(isShortLink("https://docs.example.test/#s1-intro")).toBe(false);
    expect(isShortLink("https://qurl.link/#s2.invalid")).toBe(true);
  });
  it("resolves only through the pinned endpoint without credentials or redirects", async () => {
    const fetch = vi.fn(async () => Response.json({ data: { qurl_link: original } }));
    expect(await resolveShortLink(short, { fetch })).toBe(original);
    expect(fetch).toHaveBeenCalledWith(
      "https://api.layerv.ai/v1/short-links/resolve",
      expect.objectContaining({
        redirect: "error",
        credentials: "omit",
        body: JSON.stringify({ fingerprint }),
      }),
    );
  });
  it.each([original + "x", "https://evil.test/#qv2t1.1.1.1.YQ.Yg.Yw", short, ""])(
    "rejects substitution",
    async (value) => {
      await expect(
        resolveShortLink(short, {
          fetch: async () => Response.json({ data: { qurl_link: value } }),
        }),
      ).rejects.toBeInstanceOf(ShortLinkError);
    },
  );
  it.each([
    short + "=",
    short.slice(0, -1) + "B",
    short.replace("qurl.link", "evil.test"),
    short.replace("s1.", "s2."),
  ])("rejects malformed links before fetching", async (value) => {
    const fetch = vi.fn();
    await expect(resolveShortLink(value, { fetch })).rejects.toBeInstanceOf(ShortLinkError);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("bounds resolver responses", async () => {
    await expect(
      resolveShortLink(short, { fetch: async () => new Response("x".repeat(16385)) }),
    ).rejects.toBeInstanceOf(ShortLinkError);
  });
});

it.each([
  { linkOrigin: "http://qurl.link" },
  { linkOrigin: "https://qurl.link/" },
  { resolverURL: "http://api.example.test" },
  { resolverURL: "https://user:secret@api.example.test/resolve" },
  { resolverURL: "https://api.example.test/resolve?x=1" },
])("refuses invalid resolver configuration before any request", async (options) => {
  const fetch = vi.fn();
  await expect(resolveShortLink(short, { ...options, fetch })).rejects.toBeInstanceOf(
    ShortLinkError,
  );
  expect(fetch).not.toHaveBeenCalled();
});

it.each([
  new Response("missing", { status: 404 }),
  new Response("not json"),
  new Response(new Uint8Array([0xff])),
])("rejects malformed or unavailable responses", async (response) => {
  await expect(resolveShortLink(short, { fetch: async () => response })).rejects.toBeInstanceOf(
    ShortLinkError,
  );
});

it("validates shortenLink input and rejects a wrong server commitment", async () => {
  const { createClient } = await import("./__tests__/test-helpers.js");
  const fetch = vi.fn(async () => Response.json({ data: { qurl_link: short + "x" } }));
  const client = createClient(fetch);
  for (const invalid of [
    "https://qurl.link/#at_secret",
    original.replace("/#", "/path#"),
    original.replace("/#", "/?x=1#"),
    original + "x".repeat(8192),
  ]) {
    await expect(client.shortenLink(invalid)).rejects.toMatchObject({ code: "client_validation" });
  }
  expect(fetch).not.toHaveBeenCalled();
  await expect(client.shortenLink(original)).rejects.toMatchObject({ reason: "mismatch" });
});

it("cancels an unavailable response body", async () => {
  const cancel = vi.fn();
  const response = new Response(new ReadableStream({ cancel }), { status: 503 });
  await expect(resolveShortLink(short, { fetch: async () => response })).rejects.toMatchObject({
    code: "short_link_error",
  });
  expect(cancel).toHaveBeenCalledOnce();
});

it.each([
  { status: 503, reason: "unavailable" },
  { status: 429, reason: "unavailable" },
  { status: 404, reason: "not_found" },
])("classifies resolver status $status without retaining its body", async ({ status, reason }) => {
  await expect(
    resolveShortLink(short, { fetch: async () => new Response("sensitive", { status }) }),
  ).rejects.toMatchObject({ reason });
});
it("distinguishes resolver outage from substitution", async () => {
  await expect(
    resolveShortLink(short, {
      fetch: async () => {
        throw new Error("private transport detail");
      },
    }),
  ).rejects.toMatchObject({ reason: "unavailable" });
  await expect(
    resolveShortLink(short, {
      fetch: async () => Response.json({ data: { qurl_link: original + "x" } }),
    }),
  ).rejects.toMatchObject({ reason: "mismatch" });
});

it.each([200, 503])(
  "keeps an errored status %s body retryable when cancel also rejects",
  async (status) => {
    const response = new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new Error("private body transport detail"));
        },
      }),
      { status },
    );
    await expect(resolveShortLink(short, { fetch: async () => response })).rejects.toMatchObject({
      reason: "unavailable",
      detail: "Short link could not be verified",
    });
  },
);
