import type { Tag } from "@/types";

export const INBOX_LABEL_BATCH = 100;
export const META_INBOX_SOURCES = ["whatsapp", "instagram_dm", "messenger"] as const;

export type InboxTag = Pick<Tag, "id" | "name" | "color">;
export type CapiStatus = "accepted" | "pending" | "sending" | "failed" | "retrying" | "skipped" | "tested" | "needs_review" | "not_sent";
export type CapiStage = "new" | "qualified" | "converted";
/** Only these CRM stages are sent to Meta. Other stages stay in the CRM. */
export type MetaStage = "qualified" | "converted";
const stageRank: Record<MetaStage, number> = { qualified: 1, converted: 2 };
export type CapiIssue = "credentials" | "identifiers" | "value" | "uncertain" | "delivery";
/** `id` is the stored event, for workspace admins, so they can retry a failed one. */
export type CapiLabel = { status: CapiStatus; test: boolean; stage?: MetaStage; issue?: CapiIssue; id?: string };
export type CapiEventLabel = CapiLabel & {
  stage: MetaStage;
  eventName: string;
  occurredAt: string;
  sentAt: string | null;
  /** When the last delivery attempt was made, whatever its outcome. */
  attemptedAt: string | null;
  attempts: number;
  /** The provider's reason code, for workspace admins. */
  reason?: string;
};
export type InboxLabels = Record<string, { tags: InboxTag[]; capi?: { latest: CapiLabel; events: CapiEventLabel[]; source?: string } }>;

export type InboxThreadIdentity = {
  id: string;
  contact_id: string;
  channel: "whatsapp" | "instagram" | "messenger";
  channel_account_id: string | null;
  channel_sender_id: string | null;
};

export type StoredCapiEvent = {
  id: string;
  source: string;
  stage: CapiStage;
  destination: string;
  test_mode: boolean;
  state: Exclude<CapiStatus, "not_sent">;
  event_time: string;
  sent_at: string | null;
  attempted_at: string | null;
  attempts: number;
  reason: string | null;
};

export type InboxMetaLead = {
  id?: string;
  contact_id: string;
  source: string;
  status: string;
  meta_event_key: string;
  attribution: { ctwa_clid?: unknown; whatsapp_business_account_id?: unknown } | null;
  lead_status_history: { status: string }[];
  conversion_feedback_events: StoredCapiEvent[];
};

/** The active rules of one lead source, by stage. */
export type InboxMetaRule = { messagingAccount?: string; stages: Partial<Record<MetaStage, { test_mode: boolean }>> };

const isMetaStage = (stage: string): stage is MetaStage => Object.hasOwn(stageRank, stage);

export function inboxLeadKey(lead: InboxMetaLead) {
  const [source, account, sender] = lead.meta_event_key.split(":", 3);
  if (lead.source !== source) return null;
  return source === "whatsapp"
    ? [source, lead.contact_id].join(":")
    : [source, lead.contact_id, account, sender].join(":");
}

export function inboxThreadKey(thread: InboxThreadIdentity) {
  return thread.channel === "whatsapp"
    ? ["whatsapp", thread.contact_id].join(":")
    : [thread.channel === "instagram" ? "instagram_dm" : "messenger", thread.contact_id,
      thread.channel_account_id, thread.channel_sender_id].join(":");
}

function issueFor(event: StoredCapiEvent): CapiIssue | undefined {
  if (event.state === "needs_review") return "uncertain";
  if (!["failed", "retrying", "skipped"].includes(event.state)) return undefined;
  if (/credential|token|test_code|destination|not_configured|^meta_error_190$|^meta_http_40[13]$/.test(event.reason ?? "")) return "credentials";
  if (/identifiers|account_mismatch/.test(event.reason ?? "")) return "identifiers";
  if (event.reason === "missing_purchase_value") return "value";
  return "delivery";
}

export function inboxCapiLabel(lead: InboxMetaLead, rule: InboxMetaRule | undefined, showDiagnostics: boolean): InboxLabels[string]["capi"] {
  const events = lead.conversion_feedback_events
    .filter((event): event is StoredCapiEvent & { stage: MetaStage } => event.source === lead.source &&
      isMetaStage(event.stage) &&
      ["accepted", "pending", "sending", "failed", "retrying", "skipped", "tested", "needs_review"].includes(event.state))
    .sort((a, b) => stageRank[b.stage] - stageRank[a.stage] ||
      Number(a.test_mode) - Number(b.test_mode) || b.event_time.localeCompare(a.event_time) || b.id.localeCompare(a.id));
  const newest = events[0];
  const ids = lead.attribution;
  const attributable = lead.source === "whatsapp"
    ? typeof ids?.ctwa_clid === "string" && lead.meta_event_key === "whatsapp:click:" + ids.ctwa_clid &&
      ids.whatsapp_business_account_id === rule?.messagingAccount
    : lead.source === "meta_instant_form"
      ? /^meta_instant_form:\d{1,40}$/.test(lead.meta_event_key)
      : Boolean(rule?.messagingAccount) && lead.meta_event_key.split(":", 3)[1] === rule?.messagingAccount;

  // Opening a thread is not a submitted lead. Only a reached Qualified or Converted stage with a rule is unsent.
  const reached = (stage: MetaStage) => lead.status === stage || lead.status === "converted" && stage === "qualified" ||
    lead.lead_status_history.some(entry => entry.status === stage || entry.status === "converted" && stage === "qualified");
  const unsent = (["converted", "qualified"] as const).find(stage => {
    const stageRule = rule?.stages[stage];
    return stageRule && attributable && reached(stage) && (!newest || stageRank[newest.stage] <= stageRank[stage]) &&
      !events.some(event => event.stage === stage && (!event.test_mode || event.test_mode === stageRule.test_mode));
  });

  const latest: CapiLabel | undefined = unsent
    ? { status: "not_sent", test: rule!.stages[unsent]!.test_mode, stage: unsent }
    : newest && {
      status: newest.state, test: newest.test_mode || newest.state === "tested", stage: newest.stage,
      ...(showDiagnostics && { id: newest.id }),
      ...(issueFor(newest) && { issue: issueFor(newest) }),
    };
  if (!latest) return undefined;
  return {
    latest,
    events: events.map(event => ({
      ...(showDiagnostics && { id: event.id }),
      status: event.state,
      test: event.test_mode || event.state === "tested",
      stage: event.stage,
      eventName: event.destination,
      occurredAt: event.event_time,
      sentAt: event.sent_at,
      attemptedAt: event.attempted_at,
      attempts: event.attempts,
      ...(issueFor(event) && { issue: issueFor(event) }),
      ...(showDiagnostics && event.reason && { reason: event.reason }),
    })),
  };
}
