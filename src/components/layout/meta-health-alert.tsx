"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { TriangleAlert } from "lucide-react";

import { useAuth } from "@/hooks/use-auth";
import { Button, buttonVariants } from "@/components/ui/button";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";

type Health = { status: "ok" | "warning" | "error" | null; problems: string[]; checkedAt: string | null };

const dismissKey = "wacrm:meta-health-dismissed";

function readDismissed() {
  try { return window.sessionStorage.getItem(dismissKey); } catch { return null; }
}

/**
 * Tells a workspace's admins when the daily check found a problem with their own Meta connection
 * (an expired token, a missing permission, a RED number, webhooks that stopped arriving).
 * Renders nothing when the connection is healthy or was never checked.
 */
export function MetaHealthAlert() {
  const { accountRole } = useAuth();
  const t = useTranslations("MetaConnection");
  const [health, setHealth] = useState<Health | null>(null);
  // The banner only appears after the fetch, so reading storage here cannot cause a hydration mismatch.
  const [dismissed, setDismissed] = useState<string | null>(readDismissed);
  const isAdmin = accountRole === "owner" || accountRole === "admin";

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    void fetch("/api/meta/health")
      .then((response) => (response.ok ? (response.json() as Promise<Health>) : null))
      .then((data) => { if (active) setHealth(data); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [isAdmin]);

  if (!isAdmin || !health || (health.status !== "warning" && health.status !== "error")) return null;
  // Dismissing hides this exact result for the session; a new check with a different result shows again.
  const fingerprint = `${health.status}:${health.checkedAt}`;
  if (dismissed === fingerprint) return null;

  const first = health.problems[0];
  const [token, kind, permission] = (first ?? "").split(":");
  const tokenName = t.has(`tokens.${token}`) ? t(`tokens.${token}`) : token;
  const reason = !first ? null
    : kind === "missing" ? t("problems.missing", { token: tokenName, permission })
    : kind && t.has(`problems.${kind}`) ? t(`problems.${kind}`, { token: tokenName })
    : null;

  const dismiss = () => {
    try { window.sessionStorage.setItem(dismissKey, fingerprint); } catch { /* storage may be blocked */ }
    setDismissed(fingerprint);
  };

  return (
    <Alert variant={health.status === "error" ? "destructive" : "default"} className="mb-4">
      <TriangleAlert />
      <AlertTitle>{t(health.status === "error" ? "alert.errorTitle" : "alert.warningTitle")}</AlertTitle>
      <AlertDescription>
        {reason ?? t("alert.generic")}
        {health.problems.length > 1 ? ` ${t("alert.more", { count: health.problems.length - 1 })}` : null}
      </AlertDescription>
      <AlertAction className="flex gap-2">
        <Link href="/settings?tab=meta" className={buttonVariants({ variant: "outline", size: "sm" })}>
          {t("alert.fix")}
        </Link>
        <Button size="sm" variant="ghost" onClick={dismiss}>{t("alert.dismiss")}</Button>
      </AlertAction>
    </Alert>
  );
}
