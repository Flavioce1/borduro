import { useEffect, useRef, useState } from "react";
import type { Verdict } from "../../../../src/coach/decide";
import { fmtDuration, fmtInt, fmtKm } from "../format";
import type { Exchange, RaceEngine } from "../race/engine";

/**
 * En course : petite fenetre toujours visible.
 * Priorite 1 : le verdict. Priorite 2 : reserve et puissance. Le reste est cache.
 */
const WORD: Record<Verdict, string> = { go: "Oui", partial: "Partiel", no: "Non" };
const BAND: Record<Verdict, string> = { go: "bg-go", partial: "bg-partial", no: "bg-no" };

export function Race({ engine, onFinish }: { engine: RaceEngine; onFinish: () => void }) {
  const [now, setNow] = useState(Date.now());
  const [question, setQuestion] = useState("");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    input.current?.focus();
    return () => clearInterval(id);
  }, []);

  const ask = () => {
    const q = question.trim();
    if (!q) return;
    setQuestion("");
    void engine.ask(q);
  };

  const last: Exchange | undefined = engine.exchanges[0];
  const progress = engine.progress();
  const power = engine.readings.get("power", now);
  const avg30 = engine.session.average(30);
  const reserve = engine.session.balancePercent;

  return (
    <main className="flex h-full flex-col">
      <header className="flex items-baseline justify-between border-b border-rule px-3 py-2">
        <span className="flex items-baseline gap-2">
          <span className="label">Restant</span>
          <span className="figure text-lead">{progress ? `${fmtKm(progress.remainingM)} km` : "—"}</span>
        </span>
        <span className="figure text-lead text-ink-2">{fmtClock(engine.elapsedS())}</span>
      </header>

      <section aria-live="polite" className={`flex min-h-44 flex-col justify-center gap-2 px-3 py-3 ${verdictClass(last)}`}>
        {!last && (
          <>
            <span className="figure text-figure-m text-ink-3 uppercase">Prêt</span>
            <span className="text-lead text-ink-2">Tape ta question : « je peux attaquer ? »</span>
          </>
        )}
        {last && (
          <>
            <span className="figure text-figure-l uppercase">{headline(last)}</span>
            <span className="text-lead">{last.text ?? withoutHeadline(last.quickText)}</span>
          </>
        )}
      </section>

      <section className="grid grid-cols-2 border-y border-rule">
        <div className="flex flex-col gap-1 border-r border-rule px-3 py-2">
          <span className="label">Réserve</span>
          <span className="figure text-figure-m">{fmtInt(reserve)} %</span>
          <div className="h-1 bg-rule" aria-hidden>
            <div className="h-1 bg-ink" style={{ width: `${Math.max(0, Math.min(100, reserve))}%` }} />
          </div>
        </div>
        <div className="flex flex-col gap-1 px-3 py-2">
          <span className="label">Puissance 30 s</span>
          <span className="figure text-figure-m">{avg30 !== undefined ? `${fmtInt(avg30)} W` : "—"}</span>
          <span className="text-ink-3">
            {power.status === "ok" ? `${fmtInt(power.value ?? 0)} W maintenant` : powerProblem(power.status)}
          </span>
        </div>
      </section>

      <form
        className="flex border-b border-rule"
        onSubmit={(e) => {
          e.preventDefault();
          ask();
        }}
      >
        <label className="sr-only" htmlFor="question">
          Ta question
        </label>
        <input
          id="question"
          ref={input}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Je peux attaquer ?"
          autoComplete="off"
          className="min-w-0 flex-1 bg-band px-3 py-3 text-lead text-ink placeholder:text-ink-3"
        />
        <button type="submit" className="label cursor-pointer bg-ink px-4 text-ground">
          Demander
        </button>
      </form>

      <footer className="mt-auto flex items-center justify-between px-3 py-2">
        <span className="text-ink-3">
          {engine.replayDone
            ? "Rejeu terminé"
            : last?.ms !== undefined
              ? `Réponse en ${(last.ms / 1000).toFixed(1).replace(".", ",")} s${last.error ? ` · ${last.error}` : ""}`
              : last
                ? "Le coach formule…"
                : ""}
        </span>
        <button type="button" onClick={onFinish} className="label cursor-pointer hover:text-ink">
          Terminer
        </button>
      </footer>
    </main>
  );
}

/** "Partiel : 320 W pendant 2 min" -> "320 W pendant 2 min" (le mot est deja affiche en grand). */
function withoutHeadline(text: string): string {
  const i = text.indexOf(" : ");
  return i >= 0 ? text.slice(i + 3) : text;
}

function headline(e: Exchange): string {
  if (e.refused) return "Pas de réponse";
  if (e.verdict) return WORD[e.verdict];
  return "État";
}

function verdictClass(e: Exchange | undefined): string {
  return e?.verdict && !e.refused ? `${BAND[e.verdict]} text-ground` : "";
}

function powerProblem(status: string): string {
  return status === "missing" ? "aucune mesure" : status === "stale" ? "capteur perdu" : "valeur rejetée";
}

function fmtClock(s: number): string {
  const t = Math.floor(s);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

export { fmtClock, fmtDuration };
