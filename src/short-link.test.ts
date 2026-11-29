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
