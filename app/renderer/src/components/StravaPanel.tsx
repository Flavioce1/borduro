import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import type { StravaStatusMessage } from "../../../shared/api";
import { locale, t, tn } from "../../../shared/i18n";
import { fmtDecimal } from "../format";
import { useConfirm } from "../lib/confirm";
import { useMessage } from "../lib/message";

const fmtDate = (ms: number) => new Date(ms).toLocaleString(locale(), { dateStyle: "medium", timeStyle: "short" });

/** "Update from Strava" with its progress and result. */
export function StravaUpdate({
  status,
  onChange,
  autoStart = false,
}: {
  status: StravaStatusMessage;
  onChange: (status: StravaStatusMessage) => void;
  /** Starts the update as soon as it is shown (the first import, right after connecting). */
  autoStart?: boolean;
}) {
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useMessage();

  useEffect(() => window.coach.onStravaSyncProgress(setProgress), []);

  const update = async () => {
    setRunning(true);
    setMessage();
    setProgress(undefined);
    try {
      const result = await window.coach.syncStrava();
      setMessage(result.message);
      onChange(await window.coach.stravaStatus());
    } catch {
      setMessage(t("Could not reach Strava."));
    } finally {
      setRunning(false);
    }
  };

  useEffect(() => {
    if (autoStart) void update();
  }, []);

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" onClick={() => void update()} disabled={running}>
          {running ? t("Reading Strava…") : t("Update from Strava")}
        </Button>
        <span className="text-xs text-muted-foreground">
          {status.lastSyncMs !== undefined ? t("Last update: {date}", { date: fmtDate(status.lastSyncMs) }) : t("Never updated")}
        </span>
      </div>
      {running && progress && progress.total > 0 && (
        <div className="grid gap-1">
          <Progress value={(progress.done / progress.total) * 100} aria-label={t("Strava update")} />
          <span className="text-xs text-muted-foreground">
            {t("Power of {done} of {total} rides read", { done: progress.done, total: progress.total })}
          </span>
        </div>
      )}
      {message && <p className="text-xs text-muted-foreground" role="status">{message}</p>}
    </div>
  );
}

/**
 * Strava connection: the rider's own API application (client ID and secret), sign-in in the browser,
 * the first import right after, then updates on demand.
 */
export function StravaPanel({
  status,
  onChange,
  weightKg,
  onUseWeight,
}: {
  status?: StravaStatusMessage;
  onChange: (status: StravaStatusMessage) => void;
  weightKg?: number;
  onUseWeight?: (kg: number) => void;
}) {
  const [clientId, setClientId] = useState(status?.clientId ?? "");
  const [clientSecret, setClientSecret] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useMessage();
  const [firstImport, setFirstImport] = useState(false);

  useEffect(() => {
    if (status?.clientId && !clientId) setClientId(status.clientId);
  }, [status?.clientId]);

  const connect = async () => {
    setConnecting(true);
    setError();
    try {
      const next = await window.coach.connectStrava(clientId, clientSecret);
      setClientSecret("");
      onChange(next);
      setFirstImport(next.lastSyncMs === undefined);
    } catch (e) {
      // Electron prefixes errors thrown in the main process; keep the message only.
      setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(e));
    } finally {
      setConnecting(false);
    }
  };

  const disconnection = useConfirm(6000);
  const disconnect = async () => {
    disconnection.disarm();
    setError();
    try {
      const { revoked, ...next } = await window.coach.disconnectStrava();
      onChange(next);
      if (!revoked) setError(t("Disconnected on this computer, but Strava could not be told. Remove Borduro in your Strava settings, under My Apps."));
    } catch {
      setError(t("Could not disconnect Strava. Try again."));
    }
  };

  if (status?.connected) {
    const weightOffer = status.weightKg !== undefined && status.weightKg !== weightKg && onUseWeight;
    return (
      <div className="grid gap-3">
        <p className="text-sm">
          {status.athleteName ? t("Connected as {name}.", { name: status.athleteName }) : t("Connected to Strava.")}{" "}
          <span className="text-muted-foreground">
            {status.rides > 0
              ? tn(status.ridesWithPower, "{rides}, {n} with power.", "{rides}, {n} with power.", {
                  rides: tn(status.rides, "{n} ride read", "{n} rides read"),
                })
              : t("No rides read yet.")}
          </span>
        </p>
        {status.pending > 0 && (
          <p className="text-xs text-muted-foreground">
            {tn(status.pending, "{n} ride still waiting for its power: update again in 15 minutes.", "{n} rides still waiting for their power: update again in 15 minutes.")}
          </p>
        )}
        <StravaUpdate status={status} onChange={onChange} autoStart={firstImport} />
        {weightOffer && (
          <div>
            <Button type="button" variant="ghost" size="sm" className="-ml-2" onClick={() => onUseWeight(status.weightKg as number)}>
              {t("Use my Strava weight ({kg} kg)", { kg: fmtDecimal(status.weightKg as number) })}
            </Button>
          </div>
        )}
        <div className="grid justify-items-start gap-1">
          {disconnection.armed ? (
            <>
              <p className="text-xs text-muted-foreground" role="status">{t("The rides read from Strava will be erased from this computer.")}</p>
              <Button type="button" variant="destructive" size="sm" onClick={() => disconnection.confirm(() => void disconnect())}>{t("Confirm")}</Button>
            </>
          ) : (
            <Button type="button" variant="ghost" size="sm" className="-ml-2 text-muted-foreground" onClick={disconnection.arm}>
              {t("Disconnect Strava")}
            </Button>
          )}
          {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
        </div>
      </div>
    );
  }

  return (
    <FieldGroup className="gap-4">
      {status?.unreadable && (
        <FieldDescription className="text-destructive">{t("The saved Strava connection cannot be read on this computer. Connect again.")}</FieldDescription>
      )}
      <FieldDescription>
        {t("Reads your own rides with a power meter to complete your power profile. Only power curves and ride summaries are kept on this computer.")}
      </FieldDescription>
      <Collapsible>
        <CollapsibleTrigger asChild>
          <Button type="button" variant="ghost" size="sm" className="-ml-2 h-auto min-h-8 whitespace-normal text-left [&[data-state=open]>svg]:rotate-180 [&>svg]:transition-transform">
            {t("Create your Strava API application (2 minutes)")}<ChevronDown aria-hidden />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="mt-1 grid gap-1 text-xs text-muted-foreground">
          <p>
            {t("1. Open")}{" "}
            <a className="font-[560] text-foreground underline underline-offset-2" href="https://www.strava.com/settings/api" target="_blank" rel="noreferrer">strava.com/settings/api</a>
            {" "}{t("and create an application (any name and website).")}
          </p>
          <p>{t("2. Set “Authorization Callback Domain” to localhost.")}</p>
          <p>{t("3. Copy the Client ID and the Client Secret below, then connect.")}</p>
        </CollapsibleContent>
      </Collapsible>
      <Field className="gap-2">
        <FieldLabel htmlFor="strava-client-id">{t("Client ID")}</FieldLabel>
        <Input id="strava-client-id" inputMode="numeric" autoComplete="off" value={clientId} onChange={(event) => setClientId(event.target.value)} />
      </Field>
      <Field className="gap-2">
        <FieldLabel htmlFor="strava-client-secret">{t("Client Secret")}</FieldLabel>
        <Input
          id="strava-client-secret"
          type="password"
          autoComplete="off"
          placeholder={status?.hasClientSecret ? t("Saved (leave empty to keep it)") : ""}
          value={clientSecret}
          onChange={(event) => setClientSecret(event.target.value)}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={() => void connect()} disabled={connecting || !/^\d+$/.test(clientId.trim()) || (!clientSecret.trim() && !status?.hasClientSecret)}>
          {connecting ? t("Waiting for Strava in your browser…") : t("Connect Strava")}
        </Button>
      </div>
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
    </FieldGroup>
  );
}
