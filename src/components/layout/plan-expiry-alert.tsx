"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { CalendarClock } from "lucide-react";

import { useAuth } from "@/hooks/use-auth";
import { Button, buttonVariants } from "@/components/ui/button";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { WorkspacePlanSummary } from "@/lib/platform/workspace-plan-summary";

const dismissKey = "wacrm:plan-expiry-dismissed";
const warnDays = 7;

function readDismissed() {
  try { return window.sessionStorage.getItem(dismissKey); } catch { return null; }
}

/** Warns a workspace's admins in the last 7 days of a trial or paid term, so renewal isn't a surprise. */
export function PlanExpiryAlert() {
  const { accountRole } = useAuth();
  const t = useTranslations("WorkspacePlanPanel");
  const format = useFormatter();
  const [summary, setSummary] = useState<WorkspacePlanSummary | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(readDismissed);
  const isAdmin = accountRole === "owner" || accountRole === "admin";

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    void fetch("/api/account/plan")
      .then((response) => (response.ok ? (response.json() as Promise<WorkspacePlanSummary>) : null))
      .then((data) => { if (active) setSummary(data); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [isAdmin]);

  if (!isAdmin || !summary?.endsOn || summary.daysLeft === null) return null;
  if ((summary.state !== "active" && summary.state !== "trial") || summary.daysLeft < 0 || summary.daysLeft > warnDays) return null;
  if (dismissed === summary.endsOn) return null;

  const endsOn = summary.endsOn;
  const date = format.dateTime(new Date(`${endsOn}T00:00:00`), { dateStyle: "medium" });
  const dismiss = () => {
    try { window.sessionStorage.setItem(dismissKey, endsOn); } catch { /* storage may be blocked */ }
    setDismissed(endsOn);
  };

  return (
    <Alert className="mb-4">
      <CalendarClock />
      <AlertTitle>
        {t(summary.state === "trial" ? "alert.trialTitle" : "alert.planTitle", { days: summary.daysLeft })}
      </AlertTitle>
      <AlertDescription>{t("alert.body", { date })}</AlertDescription>
      <AlertAction className="flex gap-2">
        <Link href="/settings?tab=plan" className={buttonVariants({ variant: "outline", size: "sm" })}>
          {t("alert.view")}
        </Link>
        <Button size="sm" variant="ghost" onClick={dismiss}>{t("alert.dismiss")}</Button>
      </AlertAction>
    </Alert>
  );
}
