import type { Verdict } from "../../../../src/coach/decide";
import { fmtInt } from "../format";
import type { RaceEngine } from "../race/engine";
import { fmtClock, fmtDuration } from "./Race";

const WORD: Record<Verdict, string> = { go: "OUI", partial: "PARTIEL", no: "NON" };

/** Apres la course : resume et journal des questions (pour juger si les conseils etaient bons). */
export function After({ engine, onNew }: { engine: RaceEngine; onNew: () => void }) {
  const s = engine.session.summary();
  const answered = engine.exchanges.filter((e) => e.ms !== undefined && !e.refused);
  const slowest = answered.length ? Math.max(...answered.map((e) => e.ms ?? 0)) : undefined;

  return (
    <main className="flex min-h-full flex-col">
      <header className="flex items-center justify-between border-b border-rule px-4 py-3">
        <span className="label">Après la course</span>
        <span className="text-ink-3">{engine.source.kind === "replay" ? `Rejeu ${engine.source.file}` : "Capteurs"}</span>
      </header>

      <section className="grid grid-cols-2 gap-y-4 border-b border-rule px-4 py-4">
        <Stat label="Durée" value={fmtClock(s.durationS)} />
        <Stat label="Puissance moyenne" value={s.avgPower !== undefined ? `${fmtInt(s.avgPower)} W` : "—"} />
        <Stat label="Réserve au plus bas" value={`${fmtInt(s.minBalancePercent)} %`} />
        <Stat label="Réponse la plus lente" value={slowest !== undefined ? `${(slowest / 1000).toFixed(1).replace(".", ",")} s` : "—"} />
      </section>
      {s.gapS > 0 && (
        <p className="border-b border-rule px-4 py-3">Capteur coupé pendant {fmtDuration(s.gapS)} au total : réserve non suivie pendant ce temps.</p>
      )}

      <section className="flex-1 px-4 py-4" aria-label="Questions">
        <h2 className="label mb-3">Questions ({engine.exchanges.length})</h2>
        {engine.exchanges.length === 0 && <p className="text-ink-3">Aucune question posée.</p>}
        <ol className="flex flex-col">
          {[...engine.exchanges].reverse().map((e, i) => (
            <li key={i} className="flex flex-col gap-1 border-b border-rule py-3">
              <span className="flex justify-between gap-3">
                <span className="figure text-ink-2">{fmtClock(e.at)}</span>
                <span className="label">{e.refused ? "REFUS" : e.verdict ? WORD[e.verdict] : "ÉTAT"}</span>
              </span>
              <span className="text-ink-2">« {e.question} »</span>
              <span>{e.text ?? e.quickText}</span>
              {e.text && <span className="text-ink-3">Calcul : {e.quickText}</span>}
              {e.error && <span className="text-ink-3">{e.error}</span>}
            </li>
          ))}
        </ol>
      </section>

      <footer className="border-t border-rule px-4 py-3">
        <button type="button" onClick={onNew} className="figure w-full cursor-pointer rounded-hair bg-ink py-3 text-lead text-ground uppercase">
          Nouvelle course
        </button>
      </footer>
    </main>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="label">{label}</span>
      <span className="figure text-figure-s">{value}</span>
    </div>
  );
}
