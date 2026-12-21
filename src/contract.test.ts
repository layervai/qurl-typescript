import { createHash } from "node:crypto";
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parse as parseYaml } from "yaml";
import { QURLClient } from "./client.js";
import { getResponseMetadata } from "./response-metadata.js";
import {
  mockFetch,
  mockFetches,
  createClient,
  EXTERNAL_BINDING_RESPONSE,
} from "./__tests__/test-helpers.js";

// API-contract test: every SDK public method must call the exact
// (verb, path) pair declared in contract/openapi.snapshot.yaml.
// Scope and contribution rules live in CONTRIBUTING.md.

type Verb = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
type OpenApiSpec = {
  paths: Record<string, Partial<Record<Lowercase<Verb>, unknown>>>;
};

const snapshotPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "contract",
  "openapi.snapshot.yaml",
);
const spec = parseYaml(readFileSync(snapshotPath, "utf8")) as OpenApiSpec;

// HTTP verbs per RFC 9110. This set's only job is to filter out
// non-verb OpenAPI path-item keys (`parameters`, `summary`,
// `description`, `servers`, `$ref`). Listing all standard verbs
// rather than just the ones the SDK uses today keeps the filter's
// intent explicit and removes a maintenance touchpoint when a new
// method lands.
const HTTP_VERBS = new Set<string>(["get", "post", "patch", "put", "delete", "options", "head"]);
const pathTemplates = new Set<string>();
// `spec.paths ?? {}` defends against a malformed snapshot surfacing as
// an unrelated TypeError at module load — without this, the intended
// "snapshot parses and has paths" test below never gets to run.
for (const [path, methods] of Object.entries(spec.paths ?? {})) {
  for (const verb of Object.keys(methods ?? {})) {
    if (HTTP_VERBS.has(verb.toLowerCase())) {
      pathTemplates.add(`${verb.toUpperCase()} ${path}`);
    }
  }
}

// qurl-service still advertises this legacy producer route until the native UDP
// cutover removes it. It is intentionally absent from the shipped SDK and must
// not be added back to METHOD_CASES. Delete this exception when the post-cutover
// OpenAPI snapshot drops the route.
// Snapshot templates the SDK deliberately does not exercise. Empty since the
// HTTP agent lifecycle was retired: the Connector enrolls over native UDP, so
// the bootstrap route no longer exists upstream to except. The stale-exception
// check below keeps this list from outliving the routes it covers.
const PRODUCER_ONLY_TEMPLATES: ReadonlySet<string> = new Set([]);

// Escape regex metacharacters in a literal string so it can be embedded
// in a larger regex safely. The only caller is templateRegex below,
// which produces a linear regex (not a character class), so `-` and
// other class-only metacharacters don't need escaping here.
function regexEscape(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// `/v1/qurls/{id}` → `^/v1/qurls/[^/]+$`. Regex-escape the literal,
// then un-escape and widen `{param}` segments into single-segment
// wildcards. Anchored so `/v1/qurls` does not also match `/v1/qurls/{id}`.
// Single-segment widening (`[^/]+` not `.+`) is intentional —
// `/v1/qurls/{id}/mint_link` must match `/v1/qurls/abc/mint_link` but
// NOT `/v1/qurls/abc/def/mint_link`, which would be a different
// (and unintended) endpoint.
function templateRegex(pathTemplate: string): RegExp {
  const escaped = regexEscape(pathTemplate).replace(/\\\{[^}]+\\\}/g, "[^/]+");
  return new RegExp(`^${escaped}$`);
}

function assertSdkCallMatches(
  fetchFn: typeof globalThis.fetch,
  expectedVerb: Verb,
  expectedTemplate: string,
  callIndex: number = 0,
): void {
  const calls = vi.mocked(fetchFn).mock.calls;
  if (calls.length <= callIndex) {
    throw new Error(
      `SDK made ${calls.length} fetch call(s); expected at least ${callIndex + 1} ` +
        `(looking for ${expectedVerb} ${expectedTemplate})`,
    );
  }
  const [rawUrl, init] = calls[callIndex];
  if (!init) {
    throw new Error(
      `SDK called fetch without an init object; cannot verify method. ` +
        `Expected ${expectedVerb} ${expectedTemplate}.`,
    );
  }
  if (typeof rawUrl !== "string") {
    throw new Error(
      `SDK called fetch with a ${typeof rawUrl}; contract test expects a string URL. ` +
        `Expected ${expectedVerb} ${expectedTemplate}.`,
    );
  }
  const rawVerb = (init as RequestInit).method;
  if (!rawVerb) {
    throw new Error(
      `SDK called fetch without a method in init; cannot verify. ` +
        `Expected ${expectedVerb} ${expectedTemplate}.`,
    );
  }
  // Normalize to uppercase so a future regression that sends a
  // lowercase verb (e.g. "get") doesn't fire a confusing
  // `called get, expected GET` mismatch — the snapshot also
  // uppercases verbs at ingest.
  const actualVerb = rawVerb.toUpperCase() as Verb;
  const actualPath = new URL(rawUrl).pathname;

  // Layer 1: spec must declare the (verb, template) the test expects.
  const templateKey = `${expectedVerb} ${expectedTemplate}`;
  if (!pathTemplates.has(templateKey)) {
    throw new Error(
      `Expected (verb, path) "${templateKey}" is not in the snapshot. ` +
        `Either the SDK is wrong, or the upstream API changed — in which ` +
        `case update contract/openapi.snapshot.yaml to match.`,
    );
  }

  // Layer 2: SDK must have actually called that specific template.
  if (actualVerb !== expectedVerb || !templateRegex(expectedTemplate).test(actualPath)) {
    throw new Error(
      `SDK called ${actualVerb} ${actualPath}, expected ${expectedVerb} ${expectedTemplate}.`,
    );
  }
}

const mockOk = (
  body: unknown,
  status: number = 200,
  headers?: Record<string, string>,
): typeof globalThis.fetch =>
  mockFetch(body === undefined ? { status, headers } : { status, body, headers });

const CONNECTOR_RESOURCE_CONTRACT_DATA = {
  crid: "ahpviqz46qwcvx56glfatm3p3ooccwfcf2it4sdgjervwdkapykw3o3qdq2a",
  resource_id:
    "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE2cTVv5_3eeYCcLLq5ROYCqcmY50HiKZ9ATglIkPnCji1E_S63UMtXba1moR8-Q6EV7oM6zwwh9_j2CDujzXvLA",
  connector_routing_id: "c-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  knock_resource_id: "asp-resource-1",
  type: "tunnel",
  status: "active",
  slug: "conn-x",
  alias: "display-x",
};

// Single source of truth for the contract-covered methods. Each entry
// is one SDK public method → the (verb, template) it must call + a
// minimal invocation. `it.each` drives the standard per-method check
// off this array, and the two coverage tests below do pure set-diffs
// against it — no test-file source parsing, no module-level mutable
// state, no test-order coupling.
//
// Aliases (`listAll` wraps `list`, `extend` wraps `update`) get their
// own entries so an alias rewire can't silently slip past.
type MethodCase = {
  method: string;
  verb: Verb;
  template: string;
  // Required (not optional) so a future contributor can't forget to
  // provide a call-shape that matches their method's parsing.
  // `mockOk`'s default `{ data: {}, meta: {} }` would blow up list()'s
  // `data.map(...)` — explicit is safer than a brittle fallback.
  mockBody: unknown;
  mockStatus?: number;
  mockHeaders?: Record<string, string>;
  invoke: (c: QURLClient) => Promise<unknown>;
};

const DELEGATED_BATCH_ID = `dqb_${"a".repeat(22)}`;
const DELEGATED_BATCH_ETAG = `"dqb-${"a".repeat(32)}"`;
const DELEGATED_QURL_ID = "q_0123456789a";
const DELEGATED_BATCH_HEADERS = {
  "Cache-Control": "private, no-store",
  ETag: DELEGATED_BATCH_ETAG,
};

const ACCESS_RULES = { account_id: "test-account", version: 0, items: [], built_ins: [] };

const SHORT_ORIGINAL = "https://qurl.link/#qv2t1.1.1.1.YQ.Yg.Yw";
const SHORT_COMMITMENT = createHash("sha256")
  .update("NHP-QURL-SHORT-V1\0" + SHORT_ORIGINAL)
  .digest("base64url");
const METHOD_CASES: MethodCase[] = [
  {
    method: "shortenLink",
    verb: "POST",
    template: "/v1/short-links",
    mockBody: { data: { qurl_link: "https://qurl.link/#s1." + SHORT_COMMITMENT } },
    invoke: (c) => c.shortenLink(SHORT_ORIGINAL),
  },
  {
    method: "connectPublisherStripe",
    verb: "POST",
    template: "/v1/payments/connect",
    mockBody: { data: { url: "https://connect.stripe.com/oauth/authorize?state=fixture" } },
    invoke: (c) => c.connectPublisherStripe(),
  },
  {
    method: "publisherStripeAccount",
    verb: "GET",
    template: "/v1/payments/account",
    mockBody: { data: { account_id: "acct_publisher", layerv_fee_percent: 3 } },
    invoke: (c) => c.publisherStripeAccount(),
  },
  {
    method: "createExternalIdentityBinding",
    verb: "POST",
    template: "/v1/external-identity-bindings",
    mockStatus: 201,
    mockBody: EXTERNAL_BINDING_RESPONSE,
    invoke: (c) =>
      c.createExternalIdentityBinding(
        { provider: "teams", external_id: "synthetic-tenant" },
        { idempotencyKey: "0192f7c4-3b8a-7e2f-9d01-4cf8a1b6e3d2" },
      ),
  },
  {
    method: "inviteConsumer",
    verb: "POST",
    template: "/v1/resources/{id}/invitations",
    mockBody: { data: { id: "a".repeat(64), status: "active", version: 2 } },
    invoke: (c) => c.inviteConsumer(CONNECTOR_RESOURCE_CONTRACT_DATA.crid, "consumer@example.com"),
  },
  {
    method: "listConsumerInvitations",
    verb: "GET",
    template: "/v1/resources/{id}/invitations",
    mockBody: { data: [], meta: { has_more: false } },
    invoke: (c) => c.listConsumerInvitations(CONNECTOR_RESOURCE_CONTRACT_DATA.crid),
  },
  {
    method: "listConsumerGrants",
    verb: "GET",
    template: "/v1/resources/{id}/consumer-grants",
    mockBody: { data: [], meta: { has_more: false } },
    invoke: (c) => c.listConsumerGrants(CONNECTOR_RESOURCE_CONTRACT_DATA.crid),
  },
  {
    method: "resendConsumerInvitation",
    verb: "POST",
    template: "/v1/resources/{id}/invitations/{invitation_id}/resend",
    mockBody: { data: { id: "a".repeat(64), status: "active", version: 2 } },
    invoke: (c) =>
      c.resendConsumerInvitation(CONNECTOR_RESOURCE_CONTRACT_DATA.crid, "a".repeat(64), 1),
  },
  {
    method: "revokeConsumerInvitation",
    verb: "DELETE",
    template: "/v1/resources/{id}/invitations/{invitation_id}",
    mockBody: { data: { id: "a".repeat(64), status: "active", version: 2 } },
    invoke: (c) =>
      c.revokeConsumerInvitation(CONNECTOR_RESOURCE_CONTRACT_DATA.crid, "a".repeat(64), 1),
  },
  {
    method: "approveConsumerGrant",
    verb: "POST",
    template: "/v1/resources/{id}/consumer-grants/{grant_id}/approve",
    mockBody: { data: { id: "a".repeat(64), status: "active", version: 2 } },
    invoke: (c) =>
      c.approveConsumerGrant(CONNECTOR_RESOURCE_CONTRACT_DATA.crid, "a".repeat(64), {
        expected_version: 1,
      }),
  },
  {
    method: "denyConsumerGrant",
    verb: "POST",
    template: "/v1/resources/{id}/consumer-grants/{grant_id}/deny",
    mockBody: { data: { id: "a".repeat(64), status: "active", version: 2 } },
    invoke: (c) => c.denyConsumerGrant(CONNECTOR_RESOURCE_CONTRACT_DATA.crid, "a".repeat(64), 1),
  },
  {
    method: "revokeConsumerGrant",
    verb: "DELETE",
    template: "/v1/resources/{id}/consumer-grants/{grant_id}",
    mockBody: { data: { id: "a".repeat(64), status: "active", version: 2 } },
    invoke: (c) => c.revokeConsumerGrant(CONNECTOR_RESOURCE_CONTRACT_DATA.crid, "a".repeat(64), 1),
  },
  // Portal verbs (mirror qurl-go). They reuse endpoints the REST-shaped
  // surface already declares, so no snapshot additions — the entries pin
  // each verb to its endpoint so a rewire can't slip past.
  {
    method: "protectUrl",
    verb: "POST",
    template: "/v1/resources",
    mockBody: {
      data: {
        resource_id: CONNECTOR_RESOURCE_CONTRACT_DATA.resource_id,
        crid: CONNECTOR_RESOURCE_CONTRACT_DATA.crid,
        target_url: "https://example.com",
      },
    },
    invoke: (c) => c.protectUrl("https://example.com"),
  },
  {
    method: "ensureConnectorResource",
    verb: "POST",
    template: "/v1/resources",
    mockStatus: 201,
    mockBody: {
      data: CONNECTOR_RESOURCE_CONTRACT_DATA,
      meta: { found_existing: false },
    },
    invoke: (c) => c.ensureConnectorResource("conn-x"),
  },
  {
    method: "getConnectorResource",
    verb: "GET",
    template: "/v1/resources/{id}",
    mockBody: { data: { resource: CONNECTOR_RESOURCE_CONTRACT_DATA } },
    invoke: (c) => c.getConnectorResource(CONNECTOR_RESOURCE_CONTRACT_DATA.crid),
  },
  {
    method: "getConnectorResourceBySlug",
    verb: "GET",
    template: "/v1/resources",
    mockBody: { data: [CONNECTOR_RESOURCE_CONTRACT_DATA] },
    invoke: (c) => c.getConnectorResourceBySlug("conn-x"),
  },
  {
    method: "deleteConnectorResource",
    verb: "DELETE",
    template: "/v1/resources/{id}",
    mockStatus: 204,
    mockBody: undefined,
    invoke: (c) => c.deleteConnectorResource(CONNECTOR_RESOURCE_CONTRACT_DATA.crid),
  },
  {
    method: "createPortal",
    verb: "POST",
    template: "/v1/resources/{id}/qurls",
    mockStatus: 201,
    mockBody: {
      data: {
        resource_id: CONNECTOR_RESOURCE_CONTRACT_DATA.resource_id,
        crid: CONNECTOR_RESOURCE_CONTRACT_DATA.crid,
        qurl_link: "https://qurl.link/#at_y",
      },
    },
    invoke: (c) => c.createPortal(CONNECTOR_RESOURCE_CONTRACT_DATA.crid, { validFor: "5m" }),
  },
  {
    method: "createPortalForUrl",
    verb: "POST",
    template: "/v1/qurls",
    mockBody: {
      data: {
        resource_id: CONNECTOR_RESOURCE_CONTRACT_DATA.resource_id,
        crid: CONNECTOR_RESOURCE_CONTRACT_DATA.crid,
        qurl_link: "https://qurl.link/#at_y",
      },
    },
    invoke: (c) => c.createPortalForUrl("https://example.com"),
  },
  {
    method: "enterPortal",
    verb: "POST",
    template: "/v1/resolve",
    mockBody: { data: { target_url: "https://example.com", resource_id: "r_x" } },
    invoke: (c) => c.enterPortal("https://qurl.link/#at_y"),
  },
  {
    method: "create",
    verb: "POST",
    template: "/v1/qurls",
    mockBody: {
      data: {
        resource_id: CONNECTOR_RESOURCE_CONTRACT_DATA.resource_id,
        crid: CONNECTOR_RESOURCE_CONTRACT_DATA.crid,
        qurl_link: "https://qurl.link/#at_y",
      },
    },
    invoke: (c) => c.create({ target_url: "https://example.com" }),
  },
  {
    method: "get",
    verb: "GET",
    template: "/v1/qurls/{id}",
    mockBody: { data: { resource_id: "r_x" } },
    invoke: (c) => c.get(CONNECTOR_RESOURCE_CONTRACT_DATA.crid),
  },
  {
    method: "list",
    verb: "GET",
    template: "/v1/qurls",
    mockBody: { data: [], meta: { has_more: false } },
    invoke: (c) => c.list(),
  },
  {
    method: "listAll",
    verb: "GET",
    template: "/v1/qurls",
    mockBody: { data: [], meta: { has_more: false } },
    invoke: async (c) => {
      const iter = c.listAll();
      while (!(await iter.next()).done) {
        /* no-op */
      }
    },
  },
  {
    method: "update",
    verb: "PATCH",
    template: "/v1/qurls/{id}",
    mockBody: { data: { resource_id: "r_x" } },
    invoke: (c) => c.update(CONNECTOR_RESOURCE_CONTRACT_DATA.crid, { extend_by: "24h" }),
  },
  {
    method: "extend",
    verb: "PATCH",
    template: "/v1/qurls/{id}",
    // `extend` is an alias: `client.ts` implements it as
    // `return this.update(id, input)`. The dedicated case protects
    // against a future refactor silently rewiring the alias to a
    // different endpoint.
    mockBody: { data: { resource_id: "r_x" } },
    invoke: (c) => c.extend(CONNECTOR_RESOURCE_CONTRACT_DATA.crid, { extend_by: "24h" }),
  },
  {
    method: "batchCreate",
    verb: "POST",
    template: "/v1/qurls/batch",
    // batchCreate's response shape guard requires `succeeded + failed
    // === results.length` and per-entry discriminated-union fields, so
    // the mock body has to be a fully-formed BatchCreateOutput rather
    // than the empty `{ data: {} }` default.
    mockBody: {
      data: {
        succeeded: 1,
        failed: 0,
        results: [
          {
            index: 0,
            success: true,
            resource_id: CONNECTOR_RESOURCE_CONTRACT_DATA.resource_id,
            crid: CONNECTOR_RESOURCE_CONTRACT_DATA.crid,
            qurl_link: "https://qurl.link/#at_y",
            qurl_site: "https://r_x.qurl.site",
          },
        ],
      },
      meta: {},
    },
    invoke: (c) => c.batchCreate({ items: [{ target_url: "https://example.com" }] }),
  },
  {
    method: "createDelegatedQurlBatch",
    verb: "POST",
    template: "/v1/delegated-qurl-batches",
    mockStatus: 202,
    mockHeaders: {
      ...DELEGATED_BATCH_HEADERS,
      Location: `https://api.test.layerv.ai/v1/delegated-qurl-batches/${DELEGATED_BATCH_ID}`,
      "Retry-After": "1",
    },
    mockBody: {
      data: {
        batch_id: DELEGATED_BATCH_ID,
        status: "queued",
        item_count: 1,
        submitted_at: "2026-09-07T12:00:00Z",
      },
      meta: { request_id: "req_delegated_create" },
    },
    invoke: (c) =>
      c.createDelegatedQurlBatch(
        { mint_capability: "opaque", grants: [{}] },
        { idempotencyKey: "12345678-1234-1234-1234-123456789012" },
      ),
  },
  {
    method: "getDelegatedQurlBatch",
    verb: "GET",
    template: "/v1/delegated-qurl-batches/{batch_id}",
    mockStatus: 202,
    mockHeaders: { ...DELEGATED_BATCH_HEADERS, "Retry-After": "1" },
    mockBody: {
      data: {
        batch_id: DELEGATED_BATCH_ID,
        status: "running",
        item_count: 1,
        submitted_at: "2026-09-07T12:00:00Z",
      },
      meta: { request_id: "req_delegated_get" },
    },
    invoke: (c) => c.getDelegatedQurlBatch(DELEGATED_BATCH_ID),
  },
  {
    method: "getDelegatedQurl",
    verb: "GET",
    template: "/v1/delegated-qurls/{qurl_id}",
    mockBody: {
      data: {
        qurl_id: DELEGATED_QURL_ID,
        status: "active",
        expires_at: "2026-09-07T13:00:00Z",
        one_time_use: false,
        max_sessions: 0,
        session_duration: 3600,
      },
      meta: { request_id: "req_delegated_qurl" },
    },
    invoke: (c) => c.getDelegatedQurl(DELEGATED_QURL_ID),
  },
  {
    method: "deleteDelegatedQurl",
    verb: "DELETE",
    template: "/v1/delegated-qurls/{qurl_id}",
    mockBody: undefined,
    mockStatus: 204,
    invoke: (c) => c.deleteDelegatedQurl(DELEGATED_QURL_ID),
  },
  {
    method: "delete",
    verb: "DELETE",
    template: "/v1/qurls/{id}",
    // Real API returns 204 No Content on DELETE. Match it so the
    // 204-branch in client.ts's rawRequest actually gets exercised.
    mockBody: undefined,
    mockStatus: 204,
    invoke: (c) => c.delete(CONNECTOR_RESOURCE_CONTRACT_DATA.crid),
  },
  {
    method: "mintLink",
    verb: "POST",
    template: "/v1/qurls/{id}/mint_link",
    mockBody: { data: { qurl_link: "https://qurl.link/#at_y" } },
    invoke: (c) => c.mintLink(CONNECTOR_RESOURCE_CONTRACT_DATA.crid),
  },
  {
    method: "resolve",
    verb: "POST",
    template: "/v1/resolve",
    mockBody: { data: { target_url: "https://example.com" } },
    invoke: (c) => c.resolve("at_y"),
  },
  {
    method: "getIdentity",
    verb: "GET",
    template: "/v1/me",
    mockBody: { data: { owner_id: "test-owner", auth_type: "jwt" } },
    invoke: (c) => c.getIdentity(),
  },
  {
    method: "getAccessRules",
    verb: "GET",
    template: "/v1/me/access-rules",
    mockBody: { data: ACCESS_RULES },
    invoke: (c) => c.getAccessRules(),
  },
  {
    method: "saveAccessRules",
    verb: "PUT",
    template: "/v1/me/access-rules",
    mockBody: { data: ACCESS_RULES },
    invoke: (c) => c.saveAccessRules({ version: 0, items: [] }),
  },
  {
    method: "getInboxState",
    verb: "GET",
    template: "/v1/me/inbox-state",
    mockBody: { data: { version: 0, dismissed: [] } },
    invoke: (c) => c.getInboxState(),
  },
  {
    method: "saveInboxState",
    verb: "PUT",
    template: "/v1/me/inbox-state",
    mockBody: { data: { version: 1, dismissed: [] } },
    invoke: (c) => c.saveInboxState({ version: 0, dismissed: [] }),
  },
  {
    method: "getReceivedHistory",
    verb: "GET",
    template: "/v1/me/received-history",
    mockBody: { data: { version: 0, items: [] } },
    invoke: (c) => c.getReceivedHistory(),
  },
  {
    method: "saveReceivedHistory",
    verb: "PUT",
    template: "/v1/me/received-history",
    mockBody: { data: { version: 0, items: [] } },
    invoke: (c) => c.saveReceivedHistory({ version: 0, items: [] }),
  },
  {
    method: "clearReceivedHistory",
    verb: "DELETE",
    template: "/v1/me/received-history",
    mockBody: { data: { version: 1, items: [], cleared_at: 1 } },
    invoke: (c) => c.clearReceivedHistory(),
  },
  {
    method: "getQuota",
    verb: "GET",
    template: "/v1/quota",
    mockBody: { data: { plan: "free" } },
    invoke: (c) => c.getQuota(),
  },
  {
    method: "listResources",
    verb: "GET",
    template: "/v1/resources",
    mockBody: { data: [], meta: { has_more: false } },
    invoke: (c) => c.listResources(),
  },
  {
    method: "listAllResources",
    verb: "GET",
    template: "/v1/resources",
    mockBody: { data: [], meta: { has_more: false } },
    invoke: async (c) => {
      const iter = c.listAllResources();
      while (!(await iter.next()).done) {
        /* no-op */
      }
    },
  },
  {
    method: "createResource",
    verb: "POST",
    template: "/v1/resources",
    mockBody: { data: { resource_id: "r_x" } },
    invoke: (c) => c.createResource({ target_url: "https://example.com" }),
  },
  {
    method: "getResource",
    verb: "GET",
    template: "/v1/resources/{id}",
    mockBody: { data: { resource: { resource_id: "r_x" }, qurls: [] } },
    invoke: (c) => c.getResource(CONNECTOR_RESOURCE_CONTRACT_DATA.crid),
  },
  {
    method: "updateResource",
    verb: "PATCH",
    template: "/v1/resources/{id}",
    mockBody: { data: { resource_id: "r_x" } },
    invoke: (c) => c.updateResource(CONNECTOR_RESOURCE_CONTRACT_DATA.crid, { description: "x" }),
  },
  {
    method: "deleteResourceByIdentifier",
    verb: "DELETE",
    template: "/v1/resources/{id}",
    mockBody: undefined,
    mockStatus: 204,
    invoke: (c) => c.deleteResourceByIdentifier(CONNECTOR_RESOURCE_CONTRACT_DATA.crid),
  },
  {
    method: "deleteResource",
    verb: "DELETE",
    template: "/v1/resources/{id}",
    mockBody: undefined,
    mockStatus: 204,
    invoke: (c) => c.deleteResource(CONNECTOR_RESOURCE_CONTRACT_DATA.crid),
  },
  {
    method: "createQurlForResource",
    verb: "POST",
    template: "/v1/resources/{id}/qurls",
    mockBody: {
      data: {
        qurl_id: "q_y",
        resource_id: CONNECTOR_RESOURCE_CONTRACT_DATA.resource_id,
        crid: CONNECTOR_RESOURCE_CONTRACT_DATA.crid,
        qurl_link: "https://qurl.link/#at_y",
        qurl_site: "https://q_y.qurl.site",
      },
    },
    invoke: (c) => c.createQurlForResource(CONNECTOR_RESOURCE_CONTRACT_DATA.crid),
  },
  {
    method: "shareResource",
    verb: "POST",
    template: "/v1/resources/{id}/share",
    mockBody: {
      data: {
        crid: CONNECTOR_RESOURCE_CONTRACT_DATA.crid,
        qurl_id: "q_y",
        qurl: "https://qurl.link/#qv2t1.example",
        type: "url",
        expires_at: "2026-03-09T15:35:00Z",
        expires_in_seconds: 300,
        single_use: false,
      },
    },
    invoke: (c) => c.shareResource(CONNECTOR_RESOURCE_CONTRACT_DATA.crid),
  },
  {
    method: "revokeResourceQurl",
    verb: "DELETE",
    template: "/v1/resources/{id}/qurls/{qurl_id}",
    mockBody: undefined,
    mockStatus: 204,
    invoke: (c) => c.revokeResourceQurl(CONNECTOR_RESOURCE_CONTRACT_DATA.crid, "q_y"),
  },
  {
    method: "updateResourceQurl",
    verb: "PATCH",
    template: "/v1/resources/{id}/qurls/{qurl_id}",
    mockBody: { data: { qurl_id: "q_y" } },
    invoke: (c) =>
      c.updateResourceQurl(CONNECTOR_RESOURCE_CONTRACT_DATA.crid, "q_y", { label: "Alice" }),
  },
  {
    method: "listResourceSessions",
    verb: "GET",
    template: "/v1/resources/{id}/sessions",
    mockBody: { data: [] },
    invoke: (c) => c.listResourceSessions(CONNECTOR_RESOURCE_CONTRACT_DATA.crid),
  },
  {
    method: "terminateAllResourceSessions",
    verb: "DELETE",
    template: "/v1/resources/{id}/sessions",
    mockBody: { data: { terminated: 1 } },
    invoke: (c) => c.terminateAllResourceSessions(CONNECTOR_RESOURCE_CONTRACT_DATA.crid),
  },
  {
    method: "terminateResourceSession",
    verb: "DELETE",
    template: "/v1/resources/{id}/sessions/{session_id}",
    mockBody: undefined,
    mockStatus: 204,
    invoke: (c) => c.terminateResourceSession(CONNECTOR_RESOURCE_CONTRACT_DATA.crid, "sess_y"),
  },
  {
    method: "listConnectorInstallations",
    verb: "GET",
    template: "/v1/connectors/installations",
    mockBody: { data: [], meta: { has_more: false } },
    invoke: (c) => c.listConnectorInstallations(),
  },
  {
    method: "listAllConnectorInstallations",
    verb: "GET",
    template: "/v1/connectors/installations",
    mockBody: { data: [], meta: { has_more: false } },
    invoke: async (c) => {
      const iter = c.listAllConnectorInstallations();
      while (!(await iter.next()).done) {
        /* no-op */
      }
    },
  },
  {
    method: "getUsageCurrentPeriod",
    verb: "GET",
    template: "/v1/usage/current-period",
    mockBody: {
      data: {
        tier: "free",
        period_start: "2026-01-01",
        period_end: "2026-02-01",
        qurls_created: 0,
        active_qurls: 0,
      },
    },
    invoke: (c) => c.getUsageCurrentPeriod(),
  },
  {
    method: "getUsageDaily",
    verb: "GET",
    template: "/v1/usage/daily",
    mockBody: {
      data: { tier: "free", period_start: "2026-01-01", period_end: "2026-02-01", daily: [] },
    },
    invoke: (c) => c.getUsageDaily(),
  },
  {
    method: "getCustomer",
    verb: "GET",
    template: "/v1/customer",
    mockBody: {
      data: { tier: "free", spending_cap_cents: 0, current_period_usage: 0, frozen: false },
    },
    invoke: (c) => c.getCustomer(),
  },
  {
    method: "updateCustomer",
    verb: "PATCH",
    template: "/v1/customer",
    mockBody: {
      data: { tier: "free", spending_cap_cents: 0, current_period_usage: 0, frozen: false },
    },
    invoke: (c) => c.updateCustomer({ spending_cap_cents: 0 }),
  },
  {
    method: "createBillingCheckout",
    verb: "POST",
    template: "/v1/billing/checkout",
    mockBody: { data: { url: "https://checkout.stripe.test" } },
    invoke: (c) => c.createBillingCheckout({ plan: "growth" }),
  },
  {
    method: "createBillingPortal",
    verb: "POST",
    template: "/v1/billing/portal",
    mockBody: { data: { url: "https://billing.stripe.test" } },
    invoke: (c) => c.createBillingPortal(),
  },
  {
    method: "listBillingInvoices",
    verb: "GET",
    template: "/v1/billing/invoices",
    mockBody: { data: { invoices: [] }, meta: { has_more: false } },
    invoke: (c) => c.listBillingInvoices(),
  },
  {
    method: "listAllBillingInvoices",
    verb: "GET",
    template: "/v1/billing/invoices",
    mockBody: { data: { invoices: [] }, meta: { has_more: false } },
    invoke: async (c) => {
      const iter = c.listAllBillingInvoices();
      while (!(await iter.next()).done) {
        /* no-op */
      }
    },
  },
  {
    method: "registerDomain",
    verb: "POST",
    template: "/v1/domains",
    mockBody: { data: { domain: "example.com" } },
    invoke: (c) => c.registerDomain({ domain: "example.com" }),
  },
  {
    method: "listDomains",
    verb: "GET",
    template: "/v1/domains",
    mockBody: { data: [], meta: { has_more: false } },
    invoke: (c) => c.listDomains(),
  },
  {
    method: "listAllDomains",
    verb: "GET",
    template: "/v1/domains",
    mockBody: { data: [], meta: { has_more: false } },
    invoke: async (c) => {
      const iter = c.listAllDomains();
      while (!(await iter.next()).done) {
        /* no-op */
      }
    },
  },
  {
    method: "getDomain",
    verb: "GET",
    template: "/v1/domains/{domain}",
    mockBody: { data: { domain: "example.com" } },
    invoke: (c) => c.getDomain("example.com"),
  },
  {
    method: "deleteDomain",
    verb: "DELETE",
    template: "/v1/domains/{domain}",
    mockBody: undefined,
    mockStatus: 204,
    invoke: (c) => c.deleteDomain("example.com"),
  },
  {
    method: "verifyDomain",
    verb: "POST",
    template: "/v1/domains/{domain}/verify",
    mockBody: { data: { domain: "example.com" } },
    invoke: (c) => c.verifyDomain("example.com"),
  },
  {
    method: "regenerateDomainToken",
    verb: "POST",
    template: "/v1/domains/{domain}/regenerate-token",
    mockBody: { data: { domain: "example.com" } },
    invoke: (c) => c.regenerateDomainToken("example.com"),
  },
  {
    method: "listWebhooks",
    verb: "GET",
    template: "/v1/webhooks",
    mockBody: { data: [], meta: { has_more: false } },
    invoke: (c) => c.listWebhooks(),
  },
  {
    method: "listAllWebhooks",
    verb: "GET",
    template: "/v1/webhooks",
    mockBody: { data: [], meta: { has_more: false } },
    invoke: async (c) => {
      const iter = c.listAllWebhooks();
      while (!(await iter.next()).done) {
        /* no-op */
      }
    },
  },
  {
    method: "createWebhook",
    verb: "POST",
    template: "/v1/webhooks",
    mockBody: { data: { webhook_id: "wh_x" } },
    invoke: (c) => c.createWebhook({ url: "https://example.com/hook", events: ["qurl.created"] }),
  },
  {
    method: "listWebhookEventTypes",
    verb: "GET",
    template: "/v1/webhooks/events",
    mockBody: { data: [] },
    invoke: (c) => c.listWebhookEventTypes(),
  },
  {
    method: "getWebhook",
    verb: "GET",
    template: "/v1/webhooks/{id}",
    mockBody: { data: { webhook_id: "wh_x" } },
    invoke: (c) => c.getWebhook("wh_x"),
  },
  {
    method: "updateWebhook",
    verb: "PATCH",
    template: "/v1/webhooks/{id}",
    mockBody: { data: { webhook_id: "wh_x" } },
    invoke: (c) => c.updateWebhook("wh_x", { status: "disabled" }),
  },
  {
    method: "deleteWebhook",
    verb: "DELETE",
    template: "/v1/webhooks/{id}",
    mockBody: undefined,
    mockStatus: 204,
    invoke: (c) => c.deleteWebhook("wh_x"),
  },
  {
    method: "regenerateWebhookSecret",
    verb: "POST",
    template: "/v1/webhooks/{id}/secret",
    mockBody: { data: { webhook_id: "wh_x", secret: "whsec_x" } },
    invoke: (c) => c.regenerateWebhookSecret("wh_x"),
  },
  {
    method: "listWebhookDeliveries",
    verb: "GET",
    template: "/v1/webhooks/{id}/deliveries",
    mockBody: { data: [], meta: { has_more: false } },
    invoke: (c) => c.listWebhookDeliveries("wh_x"),
  },
  {
    method: "listAllWebhookDeliveries",
    verb: "GET",
    template: "/v1/webhooks/{id}/deliveries",
    mockBody: { data: [], meta: { has_more: false } },
    invoke: async (c) => {
      const iter = c.listAllWebhookDeliveries("wh_x");
      while (!(await iter.next()).done) {
        /* no-op */
      }
    },
  },
  {
    method: "createApiKey",
    verb: "POST",
    template: "/v1/api-keys",
    mockBody: { data: { key_id: "key_x", api_key: "test-created-api-key" } },
    invoke: (c) => c.createApiKey({ name: "test", scopes: ["qurl:read"] }),
  },
  {
    method: "listApiKeys",
    verb: "GET",
    template: "/v1/api-keys",
    mockBody: { data: [], meta: { has_more: false } },
    invoke: (c) => c.listApiKeys(),
  },
  {
    method: "listAllApiKeys",
    verb: "GET",
    template: "/v1/api-keys",
    mockBody: { data: [], meta: { has_more: false } },
    invoke: async (c) => {
      const iter = c.listAllApiKeys();
      while (!(await iter.next()).done) {
        /* no-op */
      }
    },
  },
  {
    method: "updateApiKey",
    verb: "PATCH",
    template: "/v1/api-keys/{key_id}",
    mockBody: { data: { key_id: "key_x" } },
    invoke: (c) => c.updateApiKey("key_x", { name: "renamed" }),
  },
  {
    method: "revokeApiKey",
    verb: "DELETE",
    template: "/v1/api-keys/{key_id}",
    mockBody: undefined,
    mockStatus: 204,
    invoke: (c) => c.revokeApiKey("key_x"),
  },
  {
    method: "redeemAccessCode",
    verb: "POST",
    template: "/v1/access-codes/redeem",
    mockBody: { data: { redirect_url: "https://qurl.link/#at_y" } },
    invoke: (c) => c.redeemAccessCode({ code: "ac_y" }),
  },
  {
    method: "createAccessCode",
    verb: "POST",
    template: "/v1/access-codes",
    mockBody: { data: { access_code_id: "acd_x", code: "ac_y" } },
    invoke: (c) =>
      c.createAccessCode({
        resource_id: "ahpviqz46qwcvx56glfatm3p3ooccwfcf2it4sdgjervwdkapykw3o3qdq2a",
      }),
  },
  {
    method: "listAccessCodes",
    verb: "GET",
    template: "/v1/access-codes",
    mockBody: { data: [] },
    invoke: (c) => c.listAccessCodes(),
  },
  {
    method: "revokeAccessCode",
    verb: "DELETE",
    template: "/v1/access-codes/{id}",
    mockBody: undefined,
    mockStatus: 204,
    invoke: (c) => c.revokeAccessCode("acd_x"),
  },
];

// `toJSON` is a diagnostic helper (used by console.log/JSON.stringify),
// not an API call — intentionally outside the contract set. `resourceByCrid`
// constructs a portal-minting handle locally and never issues a request
// (the request happens later, via createPortal, which has its own entry).
// This set only covers string-keyed prototype members; symbol-keyed methods
// (like `[Symbol.for("nodejs.util.inspect.custom")]` on QURLClient)
// are invisible to `Object.getOwnPropertyNames` and are thus
// implicitly unclassified by design.
const NON_API_PROTOTYPE_METHODS: ReadonlySet<string> = new Set([
  "constructor",
  "toJSON",
  "resourceByCrid",
]);

// Internal helpers on the prototype. TypeScript's `private`/`protected`
// keywords erase at runtime, so visibility isn't introspectable —
// this deny-list IS the classification. Anything added here must be
// genuinely internal.
const INTERNAL_HELPERS: ReadonlySet<string> = new Set([
  "request",
  "requestNoContent",
  "rawRequest",
  "checkIssuance",
  "maskKey",
  "log",
  "parseError",
  "parseRetryAfter",
  "paginateAll",
  "retryDelay",
  "classifyFetchError",
  "classifyResponseReadError",
  "mapQurlsField",
  "validateBatchCreateResponse",
]);

describe("API contract", () => {
  it("snapshot parses and has paths", () => {
    expect(Object.keys(spec.paths ?? {}).length).toBeGreaterThan(0);
    expect(pathTemplates.size).toBeGreaterThan(0);
  });

  it("METHOD_CASES covers every QURLClient public method (completeness)", () => {
    // Walks QURLClient.prototype — catches every instance method
    // defined with the `method() {}` form. Does NOT catch static
    // methods, arrow-function class properties, or symbol-keyed
    // methods (`Object.getOwnPropertyNames` ignores symbols). None
    // of those patterns exist in client.ts today.
    const prototypeMethods = Object.getOwnPropertyNames(QURLClient.prototype).filter((name) => {
      if (NON_API_PROTOTYPE_METHODS.has(name) || INTERNAL_HELPERS.has(name)) return false;
      const desc = Object.getOwnPropertyDescriptor(QURLClient.prototype, name);
      return typeof desc?.value === "function";
    });
    const publicMethods = new Set(prototypeMethods);
    const testedMethods = new Set(METHOD_CASES.map((c) => c.method));

    const missingFromCases = [...publicMethods].filter((m) => !testedMethods.has(m));
    const missingFromPrototype = [...testedMethods].filter((m) => !publicMethods.has(m));
    if (missingFromCases.length || missingFromPrototype.length) {
      throw new Error(
        `Contract drift:\n` +
          (missingFromCases.length
            ? `  New public method(s) on QURLClient.prototype: ${missingFromCases.join(", ")}\n` +
              `    → add a METHOD_CASES entry (and the snapshot entry if it's a new endpoint), ` +
              `OR add to INTERNAL_HELPERS if not a user-facing API call.\n`
            : "") +
          (missingFromPrototype.length
            ? `  Listed in METHOD_CASES but missing from prototype: ${missingFromPrototype.join(", ")}\n` +
              `    → either the method was removed/renamed in client.ts, or the name here is wrong.\n`
            : ""),
      );
    }
  });

  it("METHOD_CASES covers every snapshot template (coverage)", () => {
    // Catches the reverse drift direction: an orphaned snapshot entry
    // that no test exercises (e.g., a method was removed from
    // client.ts without trimming the yaml).
    const testedTemplates = new Set(METHOD_CASES.map((c) => `${c.verb} ${c.template}`));
    const staleExceptions = [...PRODUCER_ONLY_TEMPLATES].filter((t) => !pathTemplates.has(t));
    if (staleExceptions.length > 0) {
      throw new Error(
        `Producer-only snapshot exception(s) no longer exist: ${staleExceptions.join(", ")}. ` +
          `Remove the exception now that the upstream route is gone.`,
      );
    }
    const uncovered = [...pathTemplates].filter(
      (t) => !testedTemplates.has(t) && !PRODUCER_ONLY_TEMPLATES.has(t),
    );
    if (uncovered.length > 0) {
      throw new Error(
        `Snapshot entries not exercised by METHOD_CASES: ${uncovered.join(", ")}. ` +
          `Either add a METHOD_CASES entry that asserts each, or remove the entry ` +
          `from contract/openapi.snapshot.yaml if the SDK no longer uses it.`,
      );
    }
  });

  // shortenLink returns a primitive string, which cannot carry response metadata.
  it.each(
    METHOD_CASES.filter(
      (entry) =>
        entry.mockBody !== undefined &&
        entry.method !== "shortenLink" &&
        !entry.method.startsWith("listAll"),
    ),
  )("response metadata: $method", async ({ method, mockBody, mockStatus, mockHeaders, invoke }) => {
    const body = mockBody as Record<string, unknown>;
    const meta = (body.meta ?? {}) as Record<string, unknown>;
    const requestId = typeof meta.request_id === "string" ? meta.request_id : "req_contract";
    const fetch = mockOk(
      { ...body, meta: { ...meta, request_id: requestId } },
      mockStatus,
      mockHeaders,
    );
    const result = await invoke(createClient(fetch));
    expect(getResponseMetadata(result)).toEqual({ requestId });
    if (method === "createPortalForUrl") {
      const composite = result as { portal: unknown; resource: unknown };
      expect(getResponseMetadata(composite.portal)).toEqual({ requestId });
      expect(getResponseMetadata(composite.resource)).toEqual({ requestId });
    }
  });

  // Table-driven case for each method in METHOD_CASES. vitest's `%s`
  // placeholders fill in from the table entry's string/verb/template
  // fields so the test title still reads as
  // `create → POST /v1/qurls`.
  it.each(METHOD_CASES)(
    "$method → $verb $template",
    async ({ mockBody, mockStatus, mockHeaders, verb, template, invoke }) => {
      const fetch = mockOk(mockBody, mockStatus, mockHeaders);
      await invoke(createClient(fetch));
      assertSdkCallMatches(fetch, verb, template);
    },
  );

  // Bespoke cases — variations that don't fit the one-call shape of
  // METHOD_CASES, or assert behavior beyond a single (verb, path).

  it("list with query params → GET /v1/qurls (query stripped)", async () => {
    const fetch = mockOk({ data: [], meta: { has_more: false } });
    await createClient(fetch).list({ limit: 10, cursor: "c" });
    assertSdkCallMatches(fetch, "GET", "/v1/qurls");
  });

  it("listAll multi-page → every page hits GET /v1/qurls", async () => {
    // Two-page mock covers the pagination path — a single-page exit
    // would not exercise that every subsequent fetch also targets the
    // same endpoint. First page carries a non-empty item to make it
    // explicit that pagination terminates on `has_more: false`, not
    // on empty `data`.
    const fetch = mockFetches([
      {
        status: 200,
        body: {
          data: [{ resource_id: "r_p1" }],
          meta: { has_more: true, next_cursor: "c2" },
        },
      },
      { status: 200, body: { data: [], meta: { has_more: false } } },
    ]);
    const iter = createClient(fetch).listAll();
    while (!(await iter.next()).done) {
      /* no-op */
    }
    assertSdkCallMatches(fetch, "GET", "/v1/qurls", 0);
    assertSdkCallMatches(fetch, "GET", "/v1/qurls", 1);
    // Pin exact call count — a listAll regression that looped forever
    // would trip mockFetches's exhaustion throw; this catches the
    // other direction (under-call: generator exits early).
    expect(vi.mocked(fetch).mock.calls.length).toBe(2);
  });

  it("resolve (object arg) → POST /v1/resolve", async () => {
    // resolve() overloads: string token OR ResolveInput object. The
    // METHOD_CASES entry covers the string form; this locks the
    // object form to the same endpoint so a dispatch regression
    // can't slip past.
    const fetch = mockOk({ data: { target_url: "https://example.com" } });
    await createClient(fetch).resolve({ access_token: "at_y" });
    assertSdkCallMatches(fetch, "POST", "/v1/resolve");
  });

  // Anti-vacuous-pass guards — validate the helper itself so a
  // regression can't leave it silently passing on bad inputs.

  it("negative: expected template must exist in snapshot", async () => {
    const fetch = mockOk({ data: { plan: "free" } });
    await createClient(fetch).getQuota();
    expect(() => assertSdkCallMatches(fetch, "GET", "/v1/definitely-not-a-real-endpoint")).toThrow(
      /is not in the snapshot/,
    );
  });

  it("negative: single-segment widening does NOT collide across templates", () => {
    // If anyone ever loosened `[^/]+` to `.+` in templateRegex, the
    // list template would swallow the get path and this check fires.
    expect(templateRegex("/v1/qurls").test("/v1/qurls/r_x")).toBe(false);
    expect(templateRegex("/v1/qurls/{id}").test("/v1/qurls/r_x/mint_link")).toBe(false);
    // Positive sanity.
    expect(templateRegex("/v1/qurls").test("/v1/qurls")).toBe(true);
    expect(templateRegex("/v1/qurls/{id}").test("/v1/qurls/r_x")).toBe(true);
  });

  it("negative: SDK call to a different (but spec-valid) path fails", async () => {
    // If create() ever typo'd to POST /v1/resolve it would be a
    // spec-valid endpoint but the wrong contract. Membership-only
    // checks would pass; the per-template layer-2 check must fail.
    //
    // The error-string regex below is intentionally strict — a copy
    // edit to assertSdkCallMatches's error message breaks this test,
    // forcing a reviewer to re-confirm the message is still
    // operator-actionable. If you edit that message, update this
    // regex too.
    const fetch = mockOk({ data: { target_url: "https://example.com" } });
    await createClient(fetch).resolve("at_y"); // actually calls POST /v1/resolve
    expect(() => assertSdkCallMatches(fetch, "POST", "/v1/qurls")).toThrow(
      /SDK called POST \/v1\/resolve, expected POST \/v1\/qurls/,
    );
  });
});
