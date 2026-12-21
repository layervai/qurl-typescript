import { describe, expect, it, vi } from "vitest";
import { QURLClient, hasIssuerPins, verifyManagedIssuance } from "./index.js";

const link = {
  resource_id: "example",
  qurl_link: "https://qurl.link/#sensitive",
  qurl_site: "https://example.qurl.site",
};
const input = { target_url: "https://example.org", name: "Example" };
function setup(data: unknown, baseUrl = "https://api.layerv.ai") {
  const fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)));
    return Response.json({ data }, { status: 201 });
  });
  const requests: unknown[] = [];
  return {
    client: new QURLClient({ baseUrl, apiKey: "test", fetch, verifyMLDSA65: () => true }),
    requests,
  };
}
describe("managed link verification", () => {
  it("requires an exact pinned HTTPS host", () => {
    expect(hasIssuerPins("https://api.layerv.xyz/v1")).toBe(true);
    expect(hasIssuerPins("https://api.layerv.ai.example.org")).toBe(false);
    expect(hasIssuerPins("http://api.layerv.ai")).toBe(false);
  });
  it("does not change custom deployment requests", async () => {
    const { client, requests } = setup(link, "https://example.org");
    expect((await client.create(input)).qurl_link).toBe(link.qurl_link);
    expect(requests).toEqual([input]);
  });
  it("does not retry a completed write or expose the link on missing proof", async () => {
    const { client, requests } = setup(link);
    await expect(client.create(input)).rejects.toThrow(
      /Issuer proof verification failed\. Check issuance before retrying\.$/,
    );
    expect(requests).toEqual([{ ...input, include_issuer_proof: true }]);
  });
  it("requires proof for each success in a mixed batch", async () => {
    const { client, requests } = setup({
      succeeded: 1,
      failed: 1,
      results: [
        { ...link, success: true, index: 1 },
        { index: 0, success: false, error: { code: "invalid", message: "invalid" } },
      ],
    });
    await expect(client.batchCreate({ items: [input, input] })).rejects.toThrow(/Issuer proof/);
    expect(requests).toEqual([
      { items: [0, 1].map(() => ({ ...input, include_issuer_proof: true })) },
    ]);
  });
  it("rejects malformed transport before calling the verifier", async () => {
    const check = vi.fn(() => true);
    await expect(
      verifyManagedIssuance(
        "https://api.layerv.ai",
        { ...link, issuer_proof_v1: "A".repeat(4412) },
        check,
      ),
    ).rejects.toThrow(/Issuer proof/);
    expect(check).not.toHaveBeenCalled();
  });
});
