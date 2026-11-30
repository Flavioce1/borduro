import { useEffect, useRef, useState } from "react";
import type { Verdict } from "../../../../src/coach/decide";
import { fmtDuration, fmtInt, fmtKm } from "../format";
import type { Exchange, RaceEngine } from "../race/engine";
import { shortcutLabel } from "../shortcuts";

/**
 * En course : petite fenetre toujours visible, lue en un coup d'oeil.
 * Priorite 1 : le verdict. Priorite 2 : reserve et puissance. Priorite 3 : poser une question.
 * Une reponse vieillit vite : apres une minute elle perd sa couleur et invite a redemander.
 */
const WORD: Record<Verdict, string> = { go: "Oui", partial: "Partiel", no: "Non" };
const BAND: Record<Verdict, string> = { go: "bg-go", partial: "bg-partial", no: "bg-no" };
const FRESH_MS = 60_000;

export function Race({ engine, onFinish }: { engine: RaceEngine; onFinish: () => void }) {
  const [now, setNow] = useState(Date.now());
  const [question, setQuestion] = useState("");
  const [typing, setTyping] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);
  // Raccourcis globaux (Zwift garde le clavier) : la question arrive du processus principal.
  useEffect(() => window.coach.onShortcutAsk((q) => void engine.ask(q)), [engine]);
  useEffect(() => {
    if (typing) input.current?.focus();
  }, [typing]);

  const send = () => {
    const q = question.trim();
    if (!q) return;
    setQuestion("");
    setTyping(false);
    void engine.ask(q);
  };

  const last: Exchange | undefined = engine.exchanges[0];
  const fresh = last !== undefined && now - last.atMs < FRESH_MS;
  const pending = last !== undefined && last.ms === undefined;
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

      <section
        aria-live="polite"
        className={`flex flex-1 flex-col justify-center gap-2 px-3 py-3 ${fresh ? verdictClass(last) : ""}`}
      >
        {!last && (
          <>
            <span className="figure text-figure-m text-ink-3 uppercase">Prêt</span>
            <span className="text-ink-2">
              Demande pendant l'effort, sans quitter Zwift : {shortcutLabel("A")} pour attaquer, {shortcutLabel("E")} pour
              ton état.
            </span>
          </>
        )}
        {last && (
          <>
            <span className={`figure uppercase ${fresh ? "text-figure-l" : "text-figure-m text-ink-2"}`}>
              {headline(last)}
            </span>
            <span className={fresh ? "text-lead" : "text-ink-2"}>{last.text ?? withoutHeadline(last.quickText)}</span>
            <span className={fresh && last.verdict && !last.refused ? "text-ground/70" : "text-ink-3"}>
              {pending
                ? "Le coach formule…"
                : now - last.atMs < 5000
                  ? "à l'instant"
                  : fresh
                    ? `il y a ${fmtDuration((now - last.atMs) / 1000)}`
                    : `Réponse d'il y a ${fmtDuration((now - last.atMs) / 1000)} : redemande`}
            </span>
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
          {reserve < 0 && <span className="text-ink-2">Au-delà de ton profil</span>}
        </div>
        <div className="flex flex-col gap-1 px-3 py-2">
          <span className="label">Puissance 30 s</span>
          <span className="figure text-figure-m">{avg30 !== undefined ? `${fmtInt(avg30)} W` : "—"}</span>
          <span className={power.status === "ok" ? "text-ink-3" : "text-ink"}>
            {power.status === "ok" ? `${fmtInt(power.value ?? 0)} W maintenant` : powerProblem(power.status)}
          </span>
        </div>
      </section>

      {typing ? (
        <form
          className="flex border-b border-rule"
          onSubmit={(e) => {
            e.preventDefault();
            send();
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
            onKeyDown={(e) => e.key === "Escape" && setTyping(false)}
            placeholder="+80 W ? il reste 3 km ?"
            autoComplete="off"
            className="min-w-0 flex-1 bg-band px-3 py-3 text-lead text-ink placeholder:text-ink-3"
          />
          <button type="submit" className="label cursor-pointer bg-ink px-4 text-ground">
            OK
          </button>
        </form>
      ) : (
        <div className="grid grid-cols-[1fr_1fr_auto] border-b border-rule">
          <AskButton label="Attaquer ?" hint={shortcutLabel("A")} onClick={() => void engine.ask("je peux attaquer ?")} />
          <AskButton label="Mon état ?" hint={shortcutLabel("E")} onClick={() => void engine.ask("comment je suis ?")} />
          <button
            type="button"
            onClick={() => setTyping(true)}
            aria-label="Poser une autre question"
            className="label cursor-pointer px-3 text-ink-2 hover:bg-band hover:text-ink"
          >
            Autre
          </button>
        </div>
      )}

      <footer className="flex items-center justify-between px-3 py-2">
        <span className="text-ink-3">
          {engine.replayDone
            ? "Rejeu terminé"
            : last?.ms !== undefined && !last.refused
              ? `Réponse en ${(last.ms / 1000).toFixed(1).replace(".", ",")} s${last.error ? " · sans reformulation" : ""}`
              : ""}
        </span>
        <button type="button" onClick={onFinish} className="label cursor-pointer hover:text-ink">
          Terminer
        </button>
      </footer>
    </main>
  );
}

function AskButton(props: { label: string; hint: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className="flex cursor-pointer flex-col items-start border-r border-rule px-3 py-2 text-left hover:bg-band"
    >
      <span className="figure text-lead uppercase">{props.label}</span>
      <span className="text-ink-3">{props.hint}</span>
    </button>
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

export function fmtClock(s: number): string {
  const t = Math.floor(s);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

export { fmtDuration };
