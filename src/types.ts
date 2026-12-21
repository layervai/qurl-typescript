type OpenString<T extends string> = T | (string & {});

/** Common response metadata returned by the API envelope. */
export interface Meta {
  request_id?: string;
  page_size?: number;
  has_more?: boolean;
  next_cursor?: string;
  tombstone?: TombstoneInfo;
}

/** Read-only metadata returned on tombstoned-resource error envelopes. */
export interface TombstoneInfo {
  tombstoned_at: string;
  final_access_count?: number;
}

/** Shared pagination fields the SDK flattens out of response `meta`. */
export interface PaginatedOutput {
  next_cursor?: string;
  has_more: boolean;
  request_id?: string;
  page_size?: number;
}

/** Resource type values currently advertised by the API. */
export type ResourceType = OpenString<"url" | "tunnel" | "transit">;

/** A well-known AI agent category identifier. */
export type AIAgentCategory = OpenString<
  | "chatgpt"
  | "gptbot"
  | "claude"
  | "gemini"
  | "perplexity"
  | "cohere"
  | "meta"
  | "bytedance"
  | "amazon"
  | "apple"
  | "commoncrawl"
  | "mistral"
  | "generic_ai"
>;

/** AI agent access control policy. */
export interface AIAgentPolicy {
  block_all?: boolean;
  deny_categories?: AIAgentCategory[];
  allow_categories?: AIAgentCategory[];
}

/** Access control policy for a qURL. */
export interface AccessPolicy {
  ip_allowlist?: string[];
  ip_denylist?: string[];
  geo_allowlist?: string[];
  geo_denylist?: string[];
  user_agent_allow_regex?: string;
  user_agent_deny_regex?: string;
  ai_agent_policy?: AIAgentPolicy;
}

/** An individual access token within a qURL resource. */
export interface AccessToken {
  /** Display identifier for this token (q_ prefix). */
  qurl_id: string;
  label?: string;
  status: "active" | "consumed" | "expired" | "revoked";
  one_time_use: boolean;
  max_sessions: number;
  /**
   * Session lifetime in seconds. The corresponding input fields take a
   * human-readable duration string like `"1h"`; the API returns seconds.
   */
  session_duration: number;
  access_policy?: AccessPolicy;
  use_count: number;
  qurl_site?: string;
  created_at: string;
  /** Optional in API summaries; omission does not imply an unlimited lifetime. */
  expires_at?: string;
}

/** Per-qURL summary returned from resource-detail and token-update endpoints. */
export interface QurlSummary {
  qurl_id?: string;
  label?: string;
  status?: "active" | "consumed" | "expired" | "revoked";
  one_time_use?: boolean;
  max_sessions?: number;
  /** Session lifetime in seconds. */
  session_duration?: number;
  access_policy?: AccessPolicy;
  use_count?: number;
  qurl_site?: string;
  created_at?: string;
  expires_at?: string;
}

/**
 * A qURL resource as returned by the legacy `/v1/qurls` management surface.
 *
 * `qurl_link` is delivered exactly once on create/mint responses and is not
 * recoverable from read-side shapes. Persist it at create or mint time.
 */
export interface QURL {
  resource_id: string;
  /** Raw REST metadata; check presence before use, or use a validated resource handle. */
  crid?: string;
  type?: ResourceType;
  target_url: string;
  status: "active" | "revoked";
  description?: string;
  tags?: string[];
  /**
   * The custom hostname this resource is reachable under, or `null` when no
   * custom domain is configured. Read shapes use `string | null`; write shapes
   * use `string | undefined` because JSON `null` and an absent field have
   * different semantics.
   */
  custom_domain?: string | null;
  slug?: string;
  qurl_site?: string;
  qurl_count?: number;
  access_tokens?: AccessToken[];
  created_at: string;
  expires_at?: string;
}

/**
 * Input for creating a qURL.
 *
 * `target_url` remains required for default `url` qURLs. It is optional in the
 * type so callers can create non-url resource types such as tunnels without a
 * URL; the client still throws a `ValidationError` when a url qURL omits it.
 *
 * `tags` and `description` are not accepted on this create path. They live on
 * the resource and must be set through {@link UpdateInput} after creation.
 */
export interface CreateInput {
  /**
   * Public name recipients see: the qURL page, link previews, and the passkey
   * they save. Not `description`, which stays a private owner note. Sent only
   * when set; needs a qURL API version that accepts it. The service requires
   * it when this call creates a resource (`400 name_required` otherwise) and
   * ignores it when an existing resource is reused. Rename later with
   * `PATCH /v1/resources/{id}/preview`.
   */
  name?: string;
  /** Omit to keep an existing resource's privacy; a new URL or Connector resource defaults to private. */
  private?: boolean;
  type?: ResourceType;
  target_url?: string;
  expires_in?: string;
  one_time_use?: boolean;
  max_sessions?: number;
  session_duration?: string;
  label?: string;
  access_policy?: AccessPolicy;
  custom_domain?: string;
}

/** Response from creating a qURL. */
export interface CreateOutput {
  qurl_id: string;
  resource_id: string;
  /** Raw REST metadata; check presence before use, or use a validated resource handle. */
  crid?: string;
  qurl_link: string;
  branded_domain?: string;
  qurl_site: string;
  expires_at?: string;
  label?: string;
  type?: ResourceType;
  /** Recorded Connector path scope; omitted for the bare origin. */
  target_path?: string;
}

/** Input for listing qURLs. */
export interface ListInput {
  limit?: number;
  cursor?: string;
  status?: "active" | "revoked" | (string & {});
  /** Free-text search over description and target_url. */
  q?: string;
  /** Sort field and direction as `field:direction`, for example `created_at:desc`. */
  sort?: string;
  /** RFC 3339 timestamp. */
  created_after?: string;
  /** RFC 3339 timestamp. */
  created_before?: string;
  /** RFC 3339 timestamp. */
  expires_before?: string;
  /** RFC 3339 timestamp. */
  expires_after?: string;
}

/** Response from listing qURLs. */
export interface ListOutput extends PaginatedOutput {
  qurls: QURL[];
}

/**
 * Input for extending a qURL's expiration. Exactly one of `extend_by` or
 * `expires_at` must be provided. The union moves the "provide at least one"
 * and "do not provide both" checks into TypeScript for typed callers.
 *
 * ```ts
 * client.extend("r_x", { extend_by: "7d" });
 * client.extend("r_x", { expires_at: "2026-06-06T00:00:00Z" });
 * client.extend("r_x", {}); // compile error
 * client.extend("r_x", { extend_by: "7d", expires_at: "..." }); // compile error
 * ```
 */
export type ExtendInput =
  | {
      /** Relative duration to extend by (e.g., `"24h"`, `"7d"`). */
      extend_by: string;
      expires_at?: never;
    }
  | {
      /** Absolute RFC 3339 expiration timestamp. */
      expires_at: string;
      extend_by?: never;
    };

/**
 * Input for updating a qURL resource.
 *
 * `access_policy` is intentionally absent: token access policy is immutable on
 * the resource-level update path and must be supplied at create/mint time or
 * changed through the resource-scoped qURL-token endpoint.
 */
export interface UpdateInput {
  /** Relative duration to extend by (e.g., `"24h"`, `"7d"`). */
  extend_by?: string;
  /** Absolute RFC 3339 expiration timestamp. */
  expires_at?: string;
  /** Resource-level description. Pass an empty string to clear. */
  description?: string;
  /** Replace all tags on this resource. Pass an empty array to clear all tags. */
  tags?: string[];
}

/**
 * Input for minting an access link.
 *
 * `expires_in` and `expires_at` are mutually exclusive. If neither is set, the
 * server applies its default expiration.
 *
 * This is intentionally not an {@link ExtendInput}-style union: minting allows
 * zero or one expiration field, while extending requires exactly one. A
 * three-arm union would make the common "omit both" case noisier than the
 * runtime mutual-exclusion check is worth.
 */
export interface MintInput {
  /** Relative duration until expiration (e.g., `"5m"`, `"24h"`, `"7d"`). */
  expires_in?: string;
  /** Absolute RFC 3339 expiration timestamp. */
  expires_at?: string;
  /** Human-readable label identifying who this link is for. Max 500 chars. */
  label?: string;
  one_time_use?: boolean;
  /** Maximum concurrent sessions. `0` = unlimited (default); max `1000`. */
  max_sessions?: number;
  /**
   * How long access lasts after the page loads (e.g., `"1h"`). Min 1s, max
   * 24h. The first create for a `target_url` anchors the resource-level cap;
   * later mints/updates that exceed it are rejected by the server.
   */
  session_duration?: string;
  access_policy?: AccessPolicy;
}

/** Response from minting an access link. */
export interface MintOutput {
  qurl_id?: string;
  qurl_link: string;
  branded_domain?: string;
  expires_at?: string;
  type?: ResourceType;
}

// ---- Portal verbs (mirrors qurl-go) --------------------------------------

/**
 * A request header qURL adds to every request it forwards to a URL resource's
 * target, for example Vercel's `x-vercel-protection-bypass` secret. The origin
 * can then refuse every request that did not come through qURL.
 *
 * Write-only: the API never returns `value`; reads show `origin_header_name`.
 * Only URL resources accept it. `name` must be a header token and may not be a
 * header qURL controls or one that changes how the request is framed: `Host`,
 * `Cookie`, `Content-Type`, `Content-Encoding`, `Via`, `Expect`,
 * `X-Request-ID`, `X-Real-IP`, `Forwarded`, hop-by-hop headers, and any name
 * starting with `X-Forwarded-`, `X-Qurl-` or `Proxy-`. `Authorization` is
 * allowed (for basic-auth or bearer-protected origins) and replaces the
 * visitor's own. `value` is 1–4096 bytes with no control characters or
 * surrounding whitespace.
 */
export interface OriginHeader {
  name: string;
  value: string;
}

/** Options for `QURLClient.protectUrl`. */
export interface ProtectUrlOptions {
  /** Public resource name; see {@link CreateInput.name}. */
  name?: string;
  private?: boolean;
  consumerAccess?: ConsumerAccessPolicy;
  /** Optional resource-level metadata. Max 500 chars. */
  description?: string;
  /** Optional resource-level tags. Max 10 items. */
  tags?: string[];
  /** Custom domain already verified in LayerV. */
  customDomain?: string;
  /** Owner-scoped handle for the resource. */
  alias?: string;
  /**
   * Header qURL sends to the target on every granted request; see
   * {@link OriginHeader}. If the URL is already protected and its resource
   * has a different header, or none, the call fails with
   * `origin_header_mismatch` and writes nothing; set or rotate it with
   * `updateResource`. Omit it to reuse the resource with the header it has.
   */
  originHeader?: OriginHeader;
}

/**
 * Options for minting a portal (mirrors qurl-go's `PortalOption` set).
 *
 * Duration options accept either a duration string (`"5m"`, `"24h"`) that is
 * passed through for the server to validate, or a number of milliseconds that
 * gets qurl-go's client-side guardrails: whole seconds only, at least one
 * minute for `validFor` and at least one second for `sessionDuration`.
 * Millisecond values are serialized to the API's h/m/s duration grammar with
 * hours as the largest unit.
 */
export interface CreatePortalOptions {
  /** RFC 3339 start time for an existing resource. Early opens do not consume the link. */
  notBefore?: string;
  /** RFC 3339 end time. With notBefore, this also caps active sessions. */
  expiresAt?: string;
  /**
   * How long the qURL link stays valid. Omit to use the API default
   * lifetime; prefer short lifetimes such as `"5m"`. The LayerV API remains
   * the source of truth for account limits — there is intentionally no
   * SDK-side maximum.
   */
  validFor?: string | number;
  /** Human-readable label for the link. Max 500 chars, must not be blank. */
  label?: string;
  /** If `true`, the link expires after its first successful use. */
  oneTimeUse?: boolean;
  /**
   * Concurrent-session limit. `0` is sent explicitly and means unlimited;
   * omit to keep the server default.
   */
  maxSessions?: number;
  /**
   * How long access lasts after someone opens the link. Omit to use the
   * server default; zero is rejected rather than treated as default.
   */
  sessionDuration?: string | number;
  /**
   * Scope a qURL for an existing tunnel resource to one path and its
   * descendants. Must be a canonical ASCII path with optional query, at most
   * 2048 bytes. The API enforces the tunnel-only resource boundary.
   * This option is invalid with `createPortalForUrl`.
   */
  targetPath?: string;
  /**
   * Public name of the resource `createPortalForUrl` creates; see
   * {@link CreateInput.name}. Required by the service when that call creates a
   * resource. `createPortal` rejects it: the resource already exists.
   */
  name?: string;
}

/**
 * A qURL link minted for a protected resource.
 *
 * A portal is cryptographic, just-in-time permission for one actor to reach
 * one private resource. `link` is the shareable qURL link; recipients open it
 * directly and need no LayerV credentials.
 *
 * Mirrors `qurl.Portal` in qurl-go.
 */
export interface Portal {
  /** Identifies the protected resource this link opens. */
  crid: string;
  /** Public key used for verification. */
  resourcePublicKey: string;
  /** The shareable qURL link. */
  link: string;
  /** The qURL-hosted site for this resource, when returned by the API. */
  site?: string;
  /** Link expiration time, when returned by the API. */
  expiresAt?: Date;
  /** Identifies the specific access token, when returned by the API. */
  qurlId?: string;
  /** Token label, when returned by the API. */
  label?: string;
  /** Recorded Connector path scope; absent means bare origin. */
  targetPath?: string;
}

/**
 * Result of a successful `enterPortal`: the reachable resource.
 *
 * Carries the reachable resource URL and the access lifetime reported by
 * qURL (`openSeconds` is `0` when the API does not report one). `resourcePublicKey`
 * is populated by this SDK's API-backed opener; the field does not exist on
 * qurl-go's offline `ResourceHandle`.
 */
export interface ResourceHandle {
  /** The reachable resource location. */
  resourceUrl: string;
  /** How long access stays open in seconds, as reported by qURL. */
  openSeconds: number;
  /** The verification key behind the portal, when reported. */
  resourcePublicKey?: string;
}

/** Input for headless qURL resolution. */
export interface ResolveInput {
  access_token: string;
}

/** Details of the network access that was granted. */
export interface AccessGrant {
  expires_in: number;
  granted_at: string;
  src_ip: string;
}

/** Response from headless resolution. */
export interface ResolveOutput {
  target_url: string;
  resource_id: string;
  access_grant?: AccessGrant;
}

/**
 * Quota information. The API schema does not require rate_limits, usage, or
 * their inner fields; minimal responses may omit them. Check presence before use.
 */
export interface Quota {
  plan: "free" | "growth" | "enterprise" | (string & {});
  period_start: string;
  period_end: string;
  /**
   * The parent object and each inner limit are optional. Guard each field
   * individually; partial responses and future tiers may expose only a subset.
   */
  rate_limits?: {
    create_per_minute?: number;
    create_per_hour?: number;
    list_per_minute?: number;
    resolve_per_minute?: number;
    max_active_qurls?: number;
    max_expiry_seconds?: number;
  };
  usage?: {
    qurls_created?: number;
    active_qurls?: number;
    /**
     * Active qURLs as a percentage of the plan's `max_active_qurls`, or `null`
     * when the plan is unlimited. Guard the null case before arithmetic:
     * `usage.active_qurls_percent * 0.01` yields `NaN` on unlimited plans.
     */
    active_qurls_percent?: number | null;
    total_accesses?: number;
  };
}

/** Input for batch creating qURLs. */
export interface BatchCreateInput {
  /** Max 100 items per request; min 1. */
  items: CreateInput[];
}

/**
 * A successfully created item in a batch create response.
 *
 * This shape is intentionally slimmer than {@link CreateOutput}: batch items do
 * not include `qurl_id` or `label`. Use the returned `crid` to fetch more
 * detail when per-token identifiers are needed.
 */
export interface BatchItemSuccess {
  index: number;
  success: true;
  resource_id: string;
  /** Raw REST metadata; check presence before use, or use a validated resource handle. */
  crid?: string;
  qurl_link: string;
  branded_domain?: string;
  qurl_site: string;
  expires_at?: string;
}

/** A failed item in a batch create response. */
export interface BatchItemFailure {
  index: number;
  success: false;
  error: { code: string; message: string };
}

/** Result for a single item in a batch create response. */
export type BatchItemResult = BatchItemSuccess | BatchItemFailure;

/** Response from batch creating qURLs. */
export interface BatchCreateOutput {
  succeeded: number;
  failed: number;
  results: BatchItemResult[];
  /** Canonical meta.request_id wins; data.request_id is preserved when meta omits it. */
  request_id?: string;
}

/** One recipient grant redeemed from an opaque delegated mint capability. */
export interface DelegatedQurlGrant {
  expires_in?: string;
  label?: string;
  one_time_use?: boolean;
  /** Zero means unlimited. */
  max_sessions?: number;
  session_duration?: string;
  access_policy?: AccessPolicy;
}

/** Input for one durable asynchronous delegated qURL batch. */
export interface CreateDelegatedQurlBatchInput {
  mint_capability: string;
  /** One through 100 independent grants, preserved in input order. */
  grants: DelegatedQurlGrant[];
}

/** A stable caller key is required because the mutation is never retried automatically. */
export interface CreateDelegatedQurlBatchOptions {
  idempotencyKey: string;
}

/** Optional strong validator from an earlier delegated batch response. */
export interface GetDelegatedQurlBatchOptions {
  etag?: string;
}

export type DelegatedQurlBatchStatus =
  "queued" | "running" | "succeeded" | "partially_failed" | "failed";

interface DelegatedQurlBatchBase {
  batch_id: string;
  item_count: number;
  submitted_at: string;
  /** Strong validator when the response provides one. */
  etag?: string;
  request_id: string;
}

/** Exact HTTP 202 result from delegated batch creation. */
export interface DelegatedQurlBatchAccepted extends DelegatedQurlBatchBase {
  http_status: 202;
  status: "queued";
  etag?: string;
  location: string;
  /** Positive Retry-After delta in seconds. */
  retry_after?: number;
}

export interface DelegatedQurlCreatedData {
  qurl_id: string;
  /** Fresh bearer link returned only in a terminal batch result. */
  qurl_link: string;
  expires_at: string;
}

export interface DelegatedQurlBatchItemSuccess {
  index: number;
  status: "succeeded";
  qurl: DelegatedQurlCreatedData;
}

export interface DelegatedQurlBatchItemFailure {
  index: number;
  status: "failed";
  error: {
    code: string;
    message: string;
  };
}

export type DelegatedQurlBatchItemResult =
  DelegatedQurlBatchItemSuccess | DelegatedQurlBatchItemFailure;

/** Exact HTTP 202 result for a queued or running batch. */
export interface DelegatedQurlBatchPending extends DelegatedQurlBatchBase {
  http_status: 202;
  status: "queued" | "running";
  etag?: string;
  /** Positive Retry-After delta in seconds. */
  retry_after?: number;
}

/** Exact HTTP 200 terminal result. */
export interface DelegatedQurlBatchTerminal extends DelegatedQurlBatchBase {
  http_status: 200;
  status: "succeeded" | "partially_failed" | "failed";
  completed_at: string;
  results: DelegatedQurlBatchItemResult[];
}

/** Exact body-free HTTP 304 result for an unchanged non-terminal batch. */
export interface DelegatedQurlBatchNotModified {
  http_status: 304;
  etag: string;
  /** Positive Retry-After delta in seconds, when the batch is still pending. */
  retry_after?: number;
}

export type GetDelegatedQurlBatchOutput =
  DelegatedQurlBatchPending | DelegatedQurlBatchTerminal | DelegatedQurlBatchNotModified;

/** Owner-visible metadata for one delegated qURL. The bearer link is never returned here. */
export interface DelegatedQurl {
  request_id: string;
  qurl_id: string;
  status: "active" | "consumed" | "expired" | "revoked";
  expires_at: string;
  label?: string;
  one_time_use: boolean;
  max_sessions: number;
  session_duration: number;
  access_policy?: AccessPolicy;
}

/** Private resource policy. Contract fulfillment comes from the publisher backend. */
export interface CRIDPaymentPolicy {
  account_id: string;
  price_id: string;
  /** One-time access duration; zero lasts for the resource lifetime. Subscriptions require zero. */
  access_seconds: number;
}
export interface ConsumerAccessPolicy {
  mode: "keys" | "invite_only" | "email_capture" | "email_domain" | "review" | "contract";
  version: number;
  contract_id?: string;
  payment?: CRIDPaymentPolicy;
  /** Required only for `email_domain`: one lowercase DNS domain, matched exactly. */
  email_domain?: string;
  /** Optional exact mailbox exceptions for `email_domain`. */
  allowed_emails?: string[];
  /**
   * Only for `review` and `keys`: how long each approval or key opt-in lasts,
   * from `1h` to `365d` in whole minutes. The service stores one form for equal
   * durations (`1w` and `168h` read back as `7d`). Omit for approvals that never expire.
   */
  approval_expires_in?: string;
}

/** Input for creating a resource directly. */
export interface CreateResourceInput {
  /** Public resource name; see {@link CreateInput.name}. */
  name?: string;
  private?: boolean;
  consumer_access?: ConsumerAccessPolicy;
  type?: ResourceType;
  target_url?: string;
  description?: string;
  tags?: string[];
  custom_domain?: string;
  alias?: string;
  slug?: string;
  find_or_create?: boolean;
  /** See {@link OriginHeader}. URL resources only. */
  origin_header?: OriginHeader;
}

/** Input for updating resource metadata. */
export interface UpdateResourceInput {
  /** Canonical padded-base64 X25519 public keys to add, at most 256. */
  allowed_device_keys_add?: string[];
  /** Remove allowed devices; links they already created keep their lifetime. */
  allowed_device_keys_remove?: string[];
  consumer_access?: ConsumerAccessPolicy;
  expected_consumer_access_version?: number;
  description?: string;
  tags?: string[];
  /** Omit to leave unchanged; send `""` to clear. `null` is not a clear signal. */
  custom_domain?: string;
  preserve_host?: boolean;
  /** Use `null` to clear the alias. */
  alias?: string | null;
  /**
   * Replace the saved link defaults whole, or send `null` to remove them. Update
   * separately from `custom_domain`.
   */
  link_defaults?: LinkDefaultsInput | null;
  /** Set or rotate the origin header; null removes it. */
  origin_header?: OriginHeader | null;
}

/**
 * Limits a client applies when it creates a new link for a resource, saved with
 * the resource so every device reads the same values. The service stores them
 * but never applies them: send them with each link-create request. Durations
 * keep the form they were saved in (`1h` and `60m` differ). `rule_name` is
 * display text; escape it before showing it.
 */
export interface LinkDefaults {
  expires_in: string;
  one_time_use: boolean;
  session_duration?: string;
  rule_name?: string;
}

/** Link defaults to save. An omitted `one_time_use` means `false`. */
export interface LinkDefaultsInput {
  expires_in: string;
  one_time_use?: boolean;
  session_duration?: string;
  rule_name?: string;
}

/** Resource data returned by the `/v1/resources` surface. */
export interface Resource {
  private?: boolean;
  consumer_access?: ConsumerAccessPolicy;
  consumer_access_version?: number;
  resource_id: string;
  /** Cryptographic Resource ID derived from the resource public key. */
  crid?: string;
  type?: ResourceType;
  target_url?: string;
  knock_resource_id?: string;
  /** Opaque reverse-connection routing label for qURL Connector resources. */
  connector_routing_id?: string;
  status?: "active" | "revoked" | (string & {});
  /** Durable qURL Connector sharing intent. */
  desired_state?: "on" | "off" | (string & {});
  /** Monotonic qURL Connector serving lifecycle; zero means never started. */
  serving_epoch?: number;
  description?: string;
  tags?: string[];
  custom_domain?: string | null;
  alias?: string | null;
  slug?: string;
  preserve_host?: boolean;
  /** Name of the configured {@link OriginHeader}; the value is never returned. */
  origin_header_name?: string;
  session_duration_cap?: number;
  /** Saved limits for new links; omitted when none are saved. */
  link_defaults?: LinkDefaults;
  qurl_count?: number;
  created_at?: string;
  expires_at?: string;
  tombstoned_at?: string;
}

/** Detail payload for one resource plus its bounded qURL preview. */
export interface ResourceDetail {
  resource?: Resource;
  qurls?: QurlSummary[];
}

export interface ResourceListInput {
  cursor?: string;
  limit?: number;
  alias?: string;
  slug?: string;
  status?: "active" | "revoked" | (string & {});
  type?: ResourceType;
}

export interface ResourceListOutput extends PaginatedOutput {
  resources: Resource[];
}

/** Options for minting a fresh share link from an existing CRID. */
export interface ShareResourceOptions {
  /**
   * Requested lifetime in positive whole seconds. Omit to use the platform
   * default; an explicit zero is rejected to avoid silently lengthening a
   * computed lifetime.
   */
  ttlSeconds?: number;
}

/** Input for minting a qURL against an existing resource. */
export type CreateQurlForResourceInput = Omit<
  CreateInput,
  "target_url" | "custom_domain" | "type" | "private" | "name"
> & {
  /** RFC 3339 start time for the link. */
  not_before?: string;
  /** RFC 3339 absolute expiry. Mutually exclusive with expires_in. */
  expires_at?: string;
  /**
   * Path this resource qURL resolves to (e.g. "/api/detect").
   *
   * Creation-only and valid only for tunnel resources. The SDK rejects empty
   * values and values over 2048 UTF-8 bytes before sending a request; server
   * validation rejects invalid path grammar, including paths missing a
   * leading "/".
   */
  target_path?: string;
};

type UpdateResourceQurlBaseInput = {
  label?: string;
  access_policy?: AccessPolicy;
  max_sessions?: number;
  session_duration?: string;
};

/**
 * Input for updating a specific qURL token on a resource.
 *
 * `extend_by` and `expires_at` are mutually exclusive. Callers may omit both
 * when only updating non-expiration token fields such as `label`,
 * `max_sessions`, `session_duration`, or `access_policy`.
 */
export type UpdateResourceQurlInput =
  | (UpdateResourceQurlBaseInput & {
      extend_by?: string;
      expires_at?: never;
    })
  | (UpdateResourceQurlBaseInput & {
      expires_at?: string;
      extend_by?: never;
    });

export interface Session {
  session_id?: string;
  qurl_id?: string;
  src_ip?: string;
  user_agent?: string;
  created_at?: string;
  last_seen_at?: string;
}

/** Metadata surfaced by list endpoints that are not paginated today. */
export interface UnpaginatedOutput {
  request_id?: string;
  /**
   * These endpoints do not accept cursor query params today; pagination drift
   * is surfaced through debug logs, not through a pageable output contract.
   */
  has_more: false;
  page_size?: number;
}

/** All session pages collected by the SDK; request_id and page_size describe the last page. */
export interface SessionListOutput {
  sessions: Session[];
  request_id?: string;
  /** Always false because the SDK follows every page; retained for compatibility. */
  has_more: false;
  page_size?: number;
}

export interface SessionTerminateOutput {
  terminated: number;
  request_id?: string;
}

export interface ConnectorInstallationStats {
  resources: number;
  qurls: number;
  accesses_24h: number;
  accesses_7d: number;
  errors_24h: number;
}

export interface ConnectorInstallationCapabilities {
  configure: boolean;
  disconnect: boolean;
  reauth: boolean;
  view_activity: boolean;
}

export interface ConnectorInstallation {
  installation_id: string;
  plugin_id: string;
  label: string;
  subject_kind: string;
  subject_display_name: string;
  status: OpenString<"active" | "degraded" | "disconnected" | "needs_reauth">;
  installed_at: string;
  last_activity_at?: string | null;
  stats: ConnectorInstallationStats;
  capabilities: ConnectorInstallationCapabilities;
}

export interface ListConnectorInstallationsInput {
  cursor?: string;
  limit?: number;
}

export interface ConnectorInstallationListOutput extends PaginatedOutput {
  installations: ConnectorInstallation[];
}

export interface UsageCostEstimate {
  currency: string;
  amount_cents: number;
  description: string;
}

export interface UsageCurrentPeriod {
  tier: "free" | "growth" | "enterprise" | (string & {});
  period_start: string;
  period_end: string;
  qurls_created: number;
  active_qurls: number;
  cost_estimate?: UsageCostEstimate;
}

export interface UsageDailyEntry {
  date: string;
  qurls_created: number;
}

export interface UsageDaily {
  tier: "free" | "growth" | "enterprise" | (string & {});
  period_start: string;
  period_end: string;
  daily: UsageDailyEntry[];
}

export interface Customer {
  tier: "free" | "growth" | "enterprise" | (string & {});
  spending_cap_cents: number;
  current_period_usage: number;
  frozen: boolean;
  frozen_reason?: OpenString<"spending_cap" | "payment_failed" | "manual"> | null;
}

export interface UpdateCustomerInput {
  /** Non-negative spending cap in cents. Clearing/removal is not exposed by the current contract. */
  spending_cap_cents: number;
}

export interface CreateBillingCheckoutInput {
  plan: OpenString<"growth">;
}

export interface CheckoutSession {
  url: string;
}

export interface PortalSession {
  url: string;
}

export interface Invoice {
  id: string;
  amount_cents: number;
  status: "paid" | "open" | "void" | "draft" | (string & {});
  created_at: string;
  pdf_url?: string | null;
}

export interface ListBillingInvoicesInput {
  limit?: number;
  cursor?: string;
}

export interface BillingInvoiceListOutput extends PaginatedOutput {
  invoices: Invoice[];
}

export interface RegisterDomainInput {
  domain: string;
}

export interface DnsRecord {
  type?: string;
  name?: string;
  value?: string;
  verified?: boolean;
}

export interface Domain {
  domain?: string;
  status?: OpenString<
    "pending_verification" | "verified" | "provisioning_tls" | "active" | "failed"
  >;
  verification_token?: string;
  token_expires_at?: string | null;
  acme_cname_target?: string;
  created_at?: string;
  verified_at?: string | null;
  activated_at?: string | null;
  ready_for_qurls?: boolean;
  dns_records?: DnsRecord[];
}

export interface ListDomainsInput {
  limit?: number;
  cursor?: string;
}

export interface DomainListOutput extends PaginatedOutput {
  domains: Domain[];
}

export interface DomainCheckDetail {
  verified: boolean;
  error?: string;
  found?: string;
}

export interface DomainVerifyResult {
  domain?: string;
  status?: Domain["status"];
  checks?: {
    txt?: DomainCheckDetail;
    acme_cname?: DomainCheckDetail;
    traffic_routing?: DomainCheckDetail;
  };
}

export type WebhookEventType = OpenString<
  | "qurl.created"
  | "qurl.expired"
  | "qurl.revoked"
  | "qurl.updated"
  | "resource.closed"
  | "qurl.accessed"
  | "consumer.subscribed"
  | "qurl.access_denied"
  | "qurl.token_exhausted"
  | "quota.warning"
  | "quota.exceeded"
  | "token.minted"
  | "token.expired"
  | "domain.verified"
  | "domain.failed"
  | "domain.deleted"
>;

export interface CreateWebhookInput {
  /** Webhook receiver URL. The service accepts public http/https URLs; prefer https in production. */
  url: string;
  events: WebhookEventType[];
  description?: string;
}

export interface UpdateWebhookInput {
  url?: string;
  events?: WebhookEventType[];
  description?: string;
  status?: "active" | "disabled" | (string & {});
}

export interface Webhook {
  webhook_id?: string;
  owner_id?: string;
  url?: string;
  events?: WebhookEventType[];
  status?: "active" | "disabled" | (string & {});
  description?: string;
  created_at?: string;
  updated_at?: string;
  failure_count?: number;
  last_delivery_success?: boolean;
  last_delivery_time?: number;
}

export interface WebhookWithSecret extends Webhook {
  secret?: string;
}

export interface ListWebhooksInput {
  limit?: number;
  cursor?: string;
}

export interface WebhookListOutput extends PaginatedOutput {
  webhooks: Webhook[];
}

export interface WebhookDelivery {
  delivery_id?: string;
  webhook_id?: string;
  event_type?: WebhookEventType;
  status?: "pending" | "success" | "failed" | "retrying" | "abandoned" | (string & {});
  response_code?: number;
  response_body?: string;
  error_message?: string;
  duration_ms?: number;
  retry_count?: number;
  created_at?: string;
  completed_at?: string;
}

export interface ListWebhookDeliveriesInput {
  limit?: number;
  cursor?: string;
}

export interface WebhookDeliveryListOutput extends PaginatedOutput {
  deliveries: WebhookDelivery[];
}

export interface WebhookEventTypeInfo {
  type?: WebhookEventType;
  category?: "resource" | "access" | "quota" | "token" | (string & {});
  description?: string;
}

export interface WebhookPayload {
  id?: string;
  type?: WebhookEventType;
  owner_id?: string;
  timestamp?: string;
  api_version?: string;
  data?: Record<string, unknown>;
}

/** Closed scope vocabulary accepted by current create/update request schemas. */
export type ApiKeyRequestScope = "qurl:read" | "qurl:write" | "qurl:resolve" | "qurl:agent";

export type ApiKeyScope = OpenString<ApiKeyRequestScope>;

/** Which credential `createApiKey` mints. `device` is system-minted only. */
export type CredentialKind = OpenString<"api_key" | "enrollment_token" | "device">;

/** Closed target vocabulary accepted by the current enrollment-token request schema. */
export type CredentialTargetInput = "agent" | "connector";

/** What a `kind: "enrollment_token"` credential enrolls. */
export type CredentialTarget = OpenString<CredentialTargetInput>;

/** Closed resource claim binding an enrollment token to one resource. */
export interface CredentialClaimInput {
  type: "connector";
  /** Immutable 3-64 character connector slug. */
  id: string;
}

/** A potentially partial resource claim returned for a credential. */
export interface CredentialClaim {
  /** `connector` is the only claim type today; responses remain forward-compatible. */
  type?: OpenString<CredentialClaimInput["type"]>;
  id?: string;
}

interface CreateCredentialBase {
  name: string;
}

/** Input for a durable, caller-scoped account API key. */
export interface CreateDurableApiKeyInput extends CreateCredentialBase {
  /** Omit for backward compatibility; the SDK sends `api_key`. */
  kind?: "api_key";
  scopes: ApiKeyRequestScope[];
  target?: never;
  claims?: never;
  expires_in?: never;
}

/** Input for a one-shot agent or Connector enrollment token. */
export interface CreateEnrollmentTokenInput extends CreateCredentialBase {
  kind: "enrollment_token";
  /**
   * Omit for enrollment tokens: the server derives scopes from the target.
   */
  scopes?: never;
  /** Derived from `claims` when omitted. */
  target?: CredentialTargetInput;
  /** At most one entry is supported today. */
  claims?: CredentialClaimInput[];
  /** Defaults to 24h and cannot exceed 24h. */
  expires_in?: string;
}

export type CreateApiKeyInput = CreateDurableApiKeyInput | CreateEnrollmentTokenInput;

export interface UpdateApiKeyInput {
  name?: string;
  scopes?: ApiKeyRequestScope[];
}

/** Identity of the credential used for the current request. */
export interface CallerIdentity {
  owner_id: string;
  auth_type: OpenString<"api_key" | "jwt">;
  /**
   * Available API-key metadata, which may be omitted even for an API-key caller.
   * JWT callers omit it. Display fields are optional; no credential secret is returned.
   */
  api_key?: ApiKey;
}

/** A saved rule's Stripe price and access duration: a `CRIDPaymentPolicy` without its account. */
export interface AccessRulePayment {
  price_id: string;
  /** Access after a one-time payment; zero lasts for the resource lifetime. */
  access_seconds: number;
}

/** Limits for each temporary link a public rule shares. An omitted `one_time_use` means `false`. */
export interface AccessRuleLinkLimits {
  expires_in: string;
  one_time_use?: boolean;
  session_duration?: string;
}

/**
 * A saved access-rule preset: the admission policy and link settings a client
 * applies when it shares with the rule. Saving or editing a rule grants no
 * access and never changes an existing resource or link. `name` is display
 * text; escape it before showing it. The service validates every field.
 */
export interface AccessRule {
  /** A client-generated lowercase UUID, or a fixed `builtin.*` identifier. */
  id: string;
  name: string;
  mode: OpenString<"public" | ConsumerAccessPolicy["mode"]>;
  /** `email_domain` only. */
  email_domain?: string;
  /** `email_domain` only. */
  allowed_emails?: string[];
  /** `contract` only. */
  contract_id?: string;
  /** `public` only: share a new temporary link with these limits. */
  link_limits?: AccessRuleLinkLimits;
  /** `review` and `keys` only; copy it into `consumer_access.approval_expires_in`. */
  approval_expires_in?: string;
  /** `contract` only; apply it with the connected account from `publisherStripeAccount()`. */
  payment?: AccessRulePayment;
}

/** The account's saved access-rule library and the service's read-only built-ins. */
export interface AccessRules {
  /** The authenticated account, for partitioning a private sync cache. */
  account_id: string;
  version: number;
  items: AccessRule[];
  built_ins: AccessRule[];
  /** qURL Desktop's Quick share choice. Other clients ignore it; a save keeps it unless it removes that rule. */
  quick_share_rule_id?: string;
}

/** Replace the whole custom library at the version last read (zero for a new library). */
export interface SaveAccessRulesInput {
  version: number;
  items: AccessRule[];
}

/** What the account has seen and cleared in its approvals inbox, synced across devices. */
export interface InboxState {
  version: number;
  /** RFC 3339 time; requests made at or before it are seen. Absent until first set. */
  seen_through?: string;
  /** Opaque keys of cleared items, oldest first. The service keeps the newest 500. */
  dismissed: string[];
}

/**
 * Replace the inbox state at the version last read. `seen_through` never moves
 * backwards, and omitting it keeps the stored value. Keys are printable ASCII
 * without spaces, at most 200 characters, and never personal data.
 */
export interface SaveInboxStateInput {
  version: number;
  seen_through?: string;
  dismissed: string[];
}

/** One link the account opened. Times are Unix milliseconds. History never grants access. */
export interface ReceivedLink {
  crid: string;
  opened_at: number;
  /** Display name the recipient saw; escape it before showing it. */
  name?: string;
  /** When the link first entered history; not after `opened_at`. */
  added_at?: number;
}

/** The account's received links, newest `opened_at` first. */
export interface ReceivedHistory {
  version: number;
  /**
   * When the account last cleared its history (Unix milliseconds, service clock).
   * Drop local entries opened at or before it before merging. Read-only.
   */
  cleared_at?: number;
  items: ReceivedLink[];
}

/** Replace the history at the version last read. `cleared_at` is not accepted. */
export interface SaveReceivedHistoryInput {
  version: number;
  items: ReceivedLink[];
}

export interface ApiKey {
  key_id?: string;
  key_prefix?: string;
  /** Unknown future kinds may appear; clients must tolerate them. */
  kind?: CredentialKind;
  name?: string;
  /** Server-assigned for enrollment tokens and device credentials. */
  scopes?: ApiKeyScope[];
  status?: "active" | "revoked" | (string & {});
  created_at?: string;
  updated_at?: string;
  last_used_at?: string;
  expires_at?: string;
  /** Present only on enrollment tokens. */
  target?: CredentialTarget;
  /** Present only on bound enrollment tokens. */
  claims?: CredentialClaim[];
}

export interface CreateApiKeyOutput extends ApiKey {
  /** Full API key secret, returned only on create. Store it immediately. */
  api_key?: string;
}

export interface ListApiKeysInput {
  limit?: number;
  cursor?: string;
  status?: "active" | "revoked" | (string & {});
}

export interface ApiKeyListOutput extends PaginatedOutput {
  api_keys: ApiKey[];
}

export interface RedeemAccessCodeInput {
  code: string;
  honeypot?: string;
  elapsed_ms?: number;
}

export interface RedeemAccessCodeOutput {
  redirect_url?: string;
}

export interface CreateAccessCodeInput {
  /** The resource CRID; the wire field retains its API name. */
  resource_id: string;
  name?: string;
  max_uses?: number;
  expires_at?: string;
}

export interface AccessCode {
  access_code_id?: string;
  resource_id?: string;
  name?: string;
  status?: "active" | "revoked" | (string & {});
  max_uses?: number;
  use_count?: number;
  created_at?: string;
  expires_at?: string | null;
}

export interface CreateAccessCodeOutput extends AccessCode {
  /** Full access code secret, returned only on create. Store it immediately. */
  code?: string;
}

export interface AccessCodeListOutput extends UnpaginatedOutput {
  /**
   * Access codes. The current OpenAPI contract has no cursor query params; if
   * pagination metadata appears, the SDK surfaces it for observability but
   * returns this page only.
   */
  access_codes: AccessCode[];
}

/** API error from the qURL service (RFC 7807). */
export interface QURLErrorData {
  status: number;
  code: string;
  title: string;
  /** Human-readable explanation. Optional per RFC 7807. */
  detail?: string;
  /** Problem-type URI (RFC 7807 `type`). Optional. */
  type?: string;
  /** URI reference that identifies the specific occurrence (RFC 7807 `instance`). Optional. */
  instance?: string;
  invalid_fields?: Record<string, string>;
  request_id?: string;
  retry_after?: number;
  tombstone?: TombstoneInfo;
}

/** Per-call options accepted by mutating requests. */
export interface RequestOptions {
  /**
   * Override the auto-generated `Idempotency-Key` sent on POST/PATCH.
   *
   * Use this when an upstream operation already has a stable request ID
   * and application-level retry loops should deduplicate against that ID
   * instead of a fresh SDK-created UUIDv7. Values must be non-empty printable
   * ASCII strings of at most 256 characters and must not start or end with
   * spaces. Use a unique key for each logical operation.
   */
  idempotencyKey?: string;
}

/** Client configuration options. */
export interface ClientOptions {
  /** Verify managed issuance locally with both pinned keys. Supply an ML-DSA-65 verifier.
   * Proof-enabled batches with an idempotency key accept at most 25 items. */
  verifyMLDSA65?: import("./issuer.js").VerifyMLDSA65;
  /** API key (required). */
  apiKey: string;
  /** Base URL. Defaults to https://api.layerv.ai */
  baseUrl?: string;
  /**
   * Custom fetch implementation, called with globalThis as its receiver.
   * Bind methods that need a different receiver. Redirect-safety requires it to honor
   * `redirect: "manual"`, accurately expose `Response.redirected`, and leave
   * `Response.url` empty or set it to the normalized request URL when no
   * redirect was followed. Every Response-like result must also provide a
   * `headers` object with a WHATWG-compatible `headers.get(name)` method.
   */
  fetch?: typeof globalThis.fetch;
  /**
   * Decoded API response bytes per request. Default: 1 MiB.
   * Integer range: 1 byte through 16 MiB.
   */
  maxResponseBodyBytes?: number;
  /** Maximum retry attempts for transient errors (429, 5xx). Default: 3. */
  maxRetries?: number;
  /**
   * Request timeout in milliseconds, per attempt (not total). Default: 30000.
   *
   * Worst-case total time for a request that exhausts all retries is roughly
   * `timeout * (maxRetries + 1) + sum(retryDelay)`.
   */
  timeout?: number;
  /** User-Agent header value. */
  userAgent?: string;
  /** Enable debug logging. Pass `true` for console.debug, or a custom callback. */
  debug?: boolean | ((message: string, data?: Record<string, unknown>) => void);
}

/** Publisher-only invitation status; no link secret is returned. */
export interface ConsumerInvitation {
  id: string;
  email: string;
  status: "open" | "enrolled" | "revoked";
  delivery: "queued" | "accepted" | "failed";
  version: number;
  expires_at: string;
  session_cleanup?: "pending" | "complete";
}

/** Resource-scoped consumer decision. Contract mode omits identity. */
export interface ConsumerGrant {
  id: string;
  status: "pending" | "active" | "revoked";
  version: number;
  credential_kind?: "passkey" | "device" | "email";
  credential_id?: string;
  credential_public_key_b64?: string;
  email?: string;
  email_verified_at?: string;
  entitlement_id?: string;
  expires_at?: string;
  session_cleanup?: "pending" | "complete";
}

export interface ConsumerGrantApprovalInput {
  expected_version: number;
  credential_kind?: "passkey" | "device";
  credential_id?: string;
  credential_public_key_b64?: string;
  entitlement_id?: string;
  expires_at?: string;
}

export interface ConsumerListInput {
  cursor?: string;
  limit?: number;
}
export interface ConsumerInvitationListOutput extends PaginatedOutput {
  invitations: ConsumerInvitation[];
}
export interface ConsumerGrantListOutput extends PaginatedOutput {
  grants: ConsumerGrant[];
}

/** Provider authenticated by its configured confidential OAuth client. */
export type ExternalIdentityProvider = "slack" | "discord" | "teams";

export interface CreateExternalIdentityBindingInput {
  provider: ExternalIdentityProvider;
  external_id: string;
  display_name?: string;
  /** Explicit reauthorization only; revokes the previous binding key. */
  rotate_existing?: boolean;
}

/** Persist api_key.plaintext securely immediately; never log this result. */
export interface CreateExternalIdentityBindingOutput {
  binding_id: string;
  provider: ExternalIdentityProvider;
  external_id: string;
  display_name?: string;
  api_key: {
    key_id: string;
    key_prefix: string;
    /** One-time secret, replayable only with the same request within 24 hours. */
    plaintext: string;
  };
  scopes: ApiKeyRequestScope[];
  created_at: string;
}
