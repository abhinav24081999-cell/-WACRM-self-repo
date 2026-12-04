"use client";

import { useState } from "react";
import { CircleAlert, CircleMinus, Clock, TriangleAlert, FlaskConical, Infinity as MetaMark, RotateCw, Loader2 } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { useCan } from "@/hooks/use-can";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import type { CapiLabel, CapiStatus, InboxLabels, InboxTag } from "@/lib/inbox/labels";
import { cn } from "@/lib/utils";

const statusStyle = {
  accepted: { icon: MetaMark, color: "bg-emerald-500/15 text-emerald-700 in-[html[data-mode=dark]]:text-emerald-300" },
  pending: { icon: Clock, color: "bg-amber-500/15 text-amber-800 in-[html[data-mode=dark]]:text-amber-300" },
  failed: { icon: CircleAlert, color: "bg-red-500/15 text-red-700 in-[html[data-mode=dark]]:text-red-300" },
  needs_review: { icon: TriangleAlert, color: "bg-amber-500/15 text-foreground" },
  tested: { icon: FlaskConical, color: "bg-sky-500/15 text-foreground" },
  skipped: { icon: CircleMinus, color: "bg-muted text-muted-foreground" },
  not_sent: { icon: CircleMinus, color: "bg-muted text-muted-foreground" },
} satisfies Record<Exclude<CapiStatus, "sending" | "retrying">, { icon: typeof Clock; color: string }>;

type Capi = NonNullable<InboxLabels[string]["capi"]>;
type ShownStatus = keyof typeof statusStyle;

export const CAPI_TIME = { dateStyle: "medium", timeStyle: "short" } as const;

/** Fired after a retry, so every Meta status on the page reloads Meta's answer. */
export const CAPI_STATUS_CHANGED = "wacrm:capi-status-changed";

/** The icon a status shows: in-flight states count as pending, and an accepted test event as tested. */
export function shownStatus(event: Pick<CapiLabel, "status" | "test">): ShownStatus {
  const state = event.status;
  return state === "sending" || state === "retrying" ? "pending" : event.test && state === "accepted" ? "tested" : state;
}

export function CapiStatusIcon({ event, className }: { event: Pick<CapiLabel, "status" | "test">; className?: string }) {
  const { icon: Icon, color } = statusStyle[shownStatus(event)];
  return (
    <span className={cn("inline-flex size-6 shrink-0 items-center justify-center rounded", color, className)}>
      <Icon aria-hidden="true" className="size-3.5" />
    </span>
  );
}

/**
 * Requeues a failed event (the same stored event, so Meta never gets a second one) and sends it now.
 * Only failed events can be requeued; the server refuses anything else.
 */
export function useCapiRetry() {
  const t = useTranslations("Inbox.conversationLabels");
  const canRetry = useCan("edit-settings");
  const [busy, setBusy] = useState(false);
  async function retry(eventId: string) {
    setBusy(true);
    try {
      const response = await fetch("/api/conversion-feedback", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "retry", eventId }),
      });
      if (!response.ok) throw new Error();
      // Answers once Meta has replied, so the reload below shows Meta's actual answer.
      const sent = await fetch("/api/conversion-feedback/dispatch", { method: "POST" }).then(r => r.ok, () => false);
      toast.success(t(sent ? "retried" : "requeued"));
    } catch {
      toast.error(t("retryError"));
    } finally {
      window.dispatchEvent(new Event(CAPI_STATUS_CHANGED));
      setBusy(false);
    }
  }
  return { canRetry, busy, retry };
}

export function CapiRetryButton({ eventId, className }: { eventId: string; className?: string }) {
  const t = useTranslations("Inbox.conversationLabels");
  const { canRetry, busy, retry } = useCapiRetry();
  if (!canRetry) return null;
  return (
    <button type="button" disabled={busy} title={t("retryHint")}
      onClick={event => { event.stopPropagation(); void retry(eventId); }}
      className={cn(focusRing, "inline-flex min-h-7 items-center gap-1 rounded-md border border-primary/40 px-2 text-xs font-medium text-primary hover:bg-primary/10 disabled:opacity-50", className)}>
      {busy ? <Loader2 aria-hidden="true" className="size-3 animate-spin" /> : <RotateCw aria-hidden="true" className="size-3" />}
      {t("retry")}
    </button>
  );
}

const focusRing = "rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function TagChip({ tag, expanded = false }: { tag: InboxTag; expanded?: boolean }) {
  return (
    <span className={cn("inline-block min-w-0 rounded border-l-2 bg-muted px-1.5 py-0.5 text-xs font-medium leading-tight text-foreground",
      expanded ? "break-words" : "max-w-[7rem] truncate")}
      style={{ borderLeftColor: tag.color, backgroundColor: `color-mix(in srgb, ${tag.color} 17%, var(--muted))` }}>
      {tag.name}
    </span>
  );
}

export function ConversationLabels({ tags, capi }: { tags: InboxTag[]; capi?: InboxLabels[string]["capi"] }) {
  const t = useTranslations("Inbox.conversationLabels");
  if (!tags.length && !capi) return null;
  const visible = tags.slice(0, 2);

  return (
    <div className="ml-16 flex min-w-0 items-center gap-1.5 pb-2 pr-3">
      {tags.length > 0 && (
        <Popover>
          <PopoverTrigger aria-label={t("viewTags", { count: tags.length })}
            className={cn(focusRing, "flex min-h-7 min-w-0 items-center gap-1 text-left")}>
            {visible.map(tag => <TagChip key={tag.id} tag={tag} />)}
            {tags.length > visible.length &&
              <span className="shrink-0 rounded bg-muted px-1 text-xs text-muted-foreground">+{tags.length - visible.length}</span>}
          </PopoverTrigger>
          <PopoverContent align="start" className="max-h-64 max-w-[calc(100vw-2rem)] overflow-y-auto">
            <PopoverTitle>{t("tags")}</PopoverTitle>
            <div className="flex min-w-0 flex-wrap gap-1.5">
              {tags.map(tag => <TagChip key={tag.id} tag={tag} expanded />)}
            </div>
          </PopoverContent>
        </Popover>
      )}
      {capi && <MetaStatusBadge capi={capi} compact />}
      {capi?.latest.status === "failed" && capi.latest.id && <CapiRetryButton eventId={capi.latest.id} />}
    </div>
  );
}

/** The lead's Meta status. `compact` shows the icon alone, with its meaning on hover. */
export function MetaStatusBadge({ capi, compact = false }: { capi: Capi; compact?: boolean }) {
  const t = useTranslations("Inbox.conversationLabels");
  const sources = useTranslations("Contacts.leads.sources");
  const stages = useTranslations("Contacts.leads.statuses");
  const state = capi.latest.status;
  const status = shownStatus(capi.latest);
  const { icon: Icon, color } = statusStyle[status];
  const labelFor = useCapiStatusLabel();

  const statusLabel = labelFor({ ...capi.latest, status });
  const stageLabel = capi.latest.stage ? t("stageStatus", { stage: stages(capi.latest.stage), status: statusLabel }) : statusLabel;
  // A delivery problem is written on the label itself, not only in the details.
  const issue = capi.latest.issue && ["failed", "retrying", "needs_review", "skipped"].includes(state)
    ? t(`issueShort.${capi.latest.issue}`) : undefined;
  const label = issue ? `${stageLabel} · ${issue}` : stageLabel;

  return (
    <Popover>
      <PopoverTrigger aria-label={t("viewCapi", { status: label })}
        title={compact ? `${label}. ${t(`iconHint.${status}`)}` : undefined}
        onClick={event => event.stopPropagation()}
        className={cn(focusRing, "inline-flex min-h-7 min-w-0 max-w-full items-center")}>
        {compact ? <CapiStatusIcon event={capi.latest} /> : (
          <span className={cn("inline-flex min-w-0 max-w-full items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium leading-tight", color)}>
            <Icon aria-hidden="true" className="size-3 shrink-0" />
            <span className="truncate">{label}</span>
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" onClick={event => event.stopPropagation()}
        className="max-h-80 max-w-[calc(100vw-2rem)] overflow-y-auto whitespace-normal">
        <PopoverTitle>{t("conversionStatus")}</PopoverTitle>
        {capi.source && <p className="text-xs font-medium">{sources(capi.source)}</p>}
        <PopoverDescription>{t("receiptHint")}</PopoverDescription>
        {state === "not_sent" && <p className="text-xs">{t("notSentHint")}</p>}
        <CapiEventList events={capi.events} latestId={capi.latest.id} />
      </PopoverContent>
    </Popover>
  );
}

export function useCapiStatusLabel() {
  const t = useTranslations("Inbox.conversationLabels");
  return (event: CapiLabel) => {
    if (event.test && event.status === "accepted") return t("status.tested");
    const label = t(`status.${event.status}`);
    return event.test && event.status !== "tested" ? t("testStatus", { status: label }) : label;
  };
}

/** Every Meta event of a lead, newest stage first, with Meta's answer and any failure reason. */
/** `latestId`, whose Retry is already shown beside the status, gets none here. */
export function CapiEventList({ events, latestId, withIcons = false }: { events: Capi["events"]; latestId?: string; withIcons?: boolean }) {
  const t = useTranslations("Inbox.conversationLabels");
  const stages = useTranslations("Contacts.leads.statuses");
  const format = useFormatter();
  const labelFor = useCapiStatusLabel();
  if (!events.length) return null;
  return (
    <ul className="divide-y divide-border">
      {events.map((event) => (
        <li key={`${event.stage}-${event.test}-${event.occurredAt}`} className="flex gap-2 py-2 text-xs">
          {withIcons && <CapiStatusIcon event={event} />}
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-start justify-between gap-2">
              <strong className="min-w-0 break-words">{stages(event.stage)} · {event.eventName}</strong>
              <span className="shrink-0 text-muted-foreground">{labelFor(event)}</span>
            </div>
            <p className="text-muted-foreground">
              {format.dateTime(new Date(event.occurredAt), CAPI_TIME)} · {t("attempts", { count: event.attempts })}
            </p>
            {event.attemptedAt && <p className="text-muted-foreground">{t("attemptedAt", { date: format.dateTime(new Date(event.attemptedAt), CAPI_TIME) })}</p>}
            {event.sentAt && <p className="text-muted-foreground">{t("sentAt", { date: format.dateTime(new Date(event.sentAt), CAPI_TIME) })}</p>}
            {event.issue && <p className="text-destructive">{t(`issue.${event.issue}`)}</p>}
            {event.reason && <p className="break-all font-mono text-muted-foreground">{t("reasonCode", { reason: event.reason })}</p>}
            {event.status === "failed" && event.id && event.id !== latestId && <CapiRetryButton eventId={event.id} />}
          </div>
        </li>
      ))}
    </ul>
  );
}
