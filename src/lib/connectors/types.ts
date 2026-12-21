// Shared types for WhyIQ's multi-stack Connections & Visual MCP Hub.
// Zero external SDK dependencies; safe to import from server and client modules.

export type ConnectorStackRole = "input" | "delivery";

export type ConnectorAuthTier =
  | "built_in"
  | "google_bundle"
  | "oauth"
  | "framer_server_api"
  | "byok_free"
  | "byok_metered";

export type ConnectorPrimaryAuthKind =
  | "oauth_1click"
  | "browser_approve_1click"
  | "managed_1click"
  | "key_only"
  | "built_in";

export type VendorPricingTier =
  | "free"
  | "free_tier"
  | "paid_vendor"
  | "starter_pool"
  | "built_in";

export type ConnectorConnMode = "builtin" | "oauth" | "managed" | "mcp" | "byok";

export type ConnectorSyncCadence = "daily" | "weekly" | "manual";

export type ConnectorAutomationMode = "off" | "flag" | "stage" | "auto";

export type ConnectorInputSubGroup =
  | "AI Visibility & Page CRO"
  | "Search & Web Traffic"
  | "Product & Behavior"
  | "Authority & SERP"
  | "Ecommerce & Revenue";

export type ConnectorDeliverySubGroup =
  | "Website & CMS (Draft-Only)"
  | "Code & Edge"
  | "Team & Human Channels";

export type ConnectorSubGroup = ConnectorInputSubGroup | ConnectorDeliverySubGroup;

export type ReportGroupId = "truth_reports" | "action_queues";

export interface ConnectorGuardrailSpec {
  title: string;
  body: string;
  tone: "teal" | "emerald" | "indigo" | "amber" | "slate";
}

export interface ConnectorFeedSpec {
  id: string;
  label: string;
  detail: string;
  defaultOn: boolean;
  locked?: boolean;
}

export interface ConnectorManifest {
  id: string;
  name: string;
  fullName: string;
  stackRole: ConnectorStackRole;
  subGroup: ConnectorSubGroup;
  dualBadge?: string;
  desc: string;
  authTier: ConnectorAuthTier;
  primaryAuthKind: ConnectorPrimaryAuthKind;
  oneClickLabel?: string;
  oneClickStartPath?: string;
  noOauthReason?: string;
  costLabel: string;
  vendorPricingTier: VendorPricingTier;
  dirBadge: string;
  dirTone: "teal" | "emerald" | "indigo" | "amber" | "slate";
  allowedModes: ConnectorAutomationMode[];
  defaultAutomationMode: ConnectorAutomationMode;
  isMetered: boolean;
  hasFreeManagedAllowance: boolean;
  officialMcpUrl?: string;
  providerKeyUrl?: string;
  providerKeyHint?: string;
  oauthScopeSummary?: string;
  supportsDelegatedInvite: boolean;
  defaultOnCanvas: boolean;
  pulls: string[];
  sends: string[];
  guardrail: ConnectorGuardrailSpec;
  feeds: ConnectorFeedSpec[];
}

export interface ReportManifest {
  id: string;
  title: string;
  fullTitle: string;
  reportGroup: ReportGroupId;
  desc: string;
  reqInputs: string[];
  optInputs: string[];
  deliveries: string[];
}

export interface EncryptedSecretEnvelope {
  encryptedPayload: string;
  encryptedDek: string;
  iv: string;
  authTag: string;
  keyVersion: string;
}

export interface ConnectorCredentialRow {
  id: string;
  owner_user_id: string;
  connector_id: string;
  auth_tier: ConnectorAuthTier;
  conn_mode: ConnectorConnMode;
  account_label: string | null;
  secret_hint: string | null;
  encrypted_payload: string;
  encrypted_dek: string;
  iv: string;
  auth_tag: string;
  key_version: string;
  granted_scopes: string;
  status: "active" | "expired" | "revoked" | "error";
  last_error: string | null;
  last_tested_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface ConnectorBindingView {
  id: string;
  domain: string;
  connectorId: string;
  credentialId: string | null;
  propertyId: string;
  propertyLabel: string | null;
  connMode: ConnectorConnMode;
  authStatus: "active" | "expired" | "revoked" | "error" | "builtin";
  secretHint: string | null;
  accountLabel: string | null;
  isEnabled: boolean;
  syncCadence: ConnectorSyncCadence;
  automationMode: ConnectorAutomationMode;
  enabledFeeds: string[];
  monthlyCapCents: number;
  lastSyncedAt: number | null;
  lastSyncStatus: string | null;
  lastTestedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface ConnectionInviteView {
  id: string;
  domain: string;
  connectorId: string;
  connectorName: string;
  recipientHint: string | null;
  expiresAt: number;
  consumedAt: number | null;
  revokedAt: number | null;
  createdAt: number;
}

export interface MonthlySpendSummary {
  billingMonth: string;
  freeAllowanceCents: number;
  freeUsedCents: number;
  paidUsedCents: number;
  byokEstimatedCents: number;
  totalCapCents: number;
  byConnector: Record<
    string,
    {
      freeUsedCents: number;
      paidUsedCents: number;
      byokEstimatedCents: number;
      capCents: number;
      capReached: boolean;
    }
  >;
}

export interface SpendReservationRequest {
  ownerUserId: string;
  bindingId: string | null;
  connectorId: string;
  estimatedCostCents: number;
  connMode: ConnectorConnMode;
  operationKind: string;
  idempotencyKey?: string;
}

export interface SpendReservationResult {
  allowed: boolean;
  reason?: "hard_cap_reached" | "invalid_amount" | "duplicate_idempotency_key";
  ledgerId?: string;
  sourceBucket?: "free_managed_allowance" | "paid_managed" | "byok_estimated";
  freeRemainingCents: number;
  paidRemainingCents: number;
  capCents: number;
}

export interface StackDetectionResult {
  domain: string;
  checkedUrl: string;
  detectedConnectorIds: string[];
  signals: Array<{
    connectorId: string;
    evidence: string;
  }>;
  error?: string;
}

export interface LiveRadarSummary {
  tenantId: string;
  domain: string;
  visibilityPct: number | null;
  totalAnswers: number;
  visibleAnswers: number;
  engineBreakdown: Array<{
    engine: string;
    label: string;
    pct: number | null;
    total: number;
  }>;
  topLoss: string | null;
  lastScanAt: number | null;
}

export interface LiveScannerSummary {
  scanId: string;
  url: string;
  ctaPull: number | null;
  clarityScore: number | null;
  topIssue: string | null;
  completedAt: number | null;
}

export interface LiveLedgerSummary {
  id: string;
  title: string;
  target: string;
  status: string;
  createdAt: number;
}

export interface LiveTruthSnapshot {
  domain: string;
  hasAnyScanData: boolean;
  radar: LiveRadarSummary | null;
  scanner: LiveScannerSummary | null;
  gscClicksLabel: string | null;
  ga4SignupsLabel: string | null;
  ga4AiReferralLabel: string | null;
  ledger: LiveLedgerSummary[];
}

export interface ConnectorMetricItem {
  key: string;
  label: string;
  value: string;
  numericValue?: number | null;
  unit?: string;
  note?: string;
}

export interface ConnectorSyncSnapshotView {
  bindingId: string;
  connectorId: string;
  domain: string;
  status: "ok" | "error" | "not_configured";
  summary: string;
  metrics: ConnectorMetricItem[];
  rawHighlights: string[];
  syncedAt: number;
  error: string | null;
}

export interface CrossSourceConflict {
  id: string;
  severity: "high" | "medium" | "info";
  title: string;
  detail: string;
  sources: string[];
  suggestedReportId: string;
}

export interface ComputedReportAction {
  id: string;
  title: string;
  detail: string;
  targetUrl: string;
  suggestedDeliveries: string[];
}

export interface ComputedReportView {
  reportId: string;
  title: string;
  fullTitle: string;
  headline: string;
  sourcesUsed: string[];
  missingInputs: string[];
  findings: string[];
  conflicts: CrossSourceConflict[];
  recommendedActions: ComputedReportAction[];
  markdown: string;
  generatedAt: number;
}

export interface DeliveryDryRunResult {
  ok: boolean;
  dryRun: boolean;
  deliveryConnectorId: string;
  targetLabel: string;
  mode: "live_external" | "staged_in_whyiq";
  beforeHash: string;
  previewSummary: string;
  payloadPreview: Record<string, unknown>;
  unresolvedPlaceholders?: string[];
  ledgerId?: string;
  externalRef?: string | null;
  error?: string;
}
