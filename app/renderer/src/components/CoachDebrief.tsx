import { useEffect, useRef, useState } from "react";
import { Spinner } from "@/components/affectui/spinner";
import { Button } from "@/components/ui/button";
import type { RaceJournal } from "../../../shared/api";
import { COACH_TIMEOUT_MS, THINKING_AFTER_MS } from "../../../shared/coachBounds";
import { debriefSummary } from "../../../shared/debrief";
import { t, typeset } from "../../../shared/i18n";
import { alertTitle } from "../screens/Race";

/** The comment of the rider's own model on the race just finished, when the rider asks for it. */
export function CoachDebrief({ race }: { race: RaceJournal }) {
  const [asking, setAsking] = useState(false);
  /** That the model is at work, or what went wrong. */
  const [message, setMessage] = useState<string>();
  const [answer, setAnswer] = useState<string>();
  /** An answer was shown, even if it is gone while another one is asked for. */
  const [answered, setAnswered] = useState(false);
  const thinkingTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(thinkingTimer.current), []);

  const ask = async () => {
    setAsking(true);
    setAnswer(undefined);
    setMessage(t("Coach is answering…"));
    thinkingTimer.current = setTimeout(
      () => setMessage(t("The coach is thinking… This can take up to {seconds} s.", { seconds: COACH_TIMEOUT_MS.debrief.cloud.firstText / 1000 })),
      THINKING_AFTER_MS,
    );
    try {
      const result = await window.coach.debrief(debriefSummary(race, alertTitle));
      setAnswer(result.ok ? result.text : undefined);
      setMessage(result.ok ? undefined : result.message);
      if (result.ok) setAnswered(true);
    } catch {
      setMessage(t("Could not get the debrief. Try again, or restart Borduro."));
    } finally {
      clearTimeout(thinkingTimer.current);
      setAsking(false);
    }
  };

  return (
    <section className="panel panel-pad grid min-w-0 justify-items-start gap-3" aria-labelledby="report-debrief">
      <h2 className="section-title" id="report-debrief">{t("Coach debrief")}</h2>
      <Button type="button" variant="outline" disabled={asking} onClick={() => void ask()}>
        {asking && <Spinner />}
        {answered ? t("Ask for another debrief") : t("Ask the coach for a debrief")}
      </Button>
      {/* Always there: a screen reader only announces what changes in a region it already knows. */}
      <div aria-live="polite">
        {message && <p className="text-sm text-muted-foreground">{message}</p>}
        {answer && <p className="max-w-[72ch] text-base">{typeset(answer)}</p>}
      </div>
    </section>
  );
}
