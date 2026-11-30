import { useReducer } from "react";
import type { Verdict } from "../../../../src/coach/decide";
import { Header, PrimaryButton } from "../components/Field";
import { fmtInt, fmtKm } from "../format";
import type { Exchange, RaceEngine } from "../race/engine";
import { fmtClock, fmtDuration } from "./Race";

const WORD: Record<Verdict, string> = { go: "OUI", partial: "PARTIEL", no: "NON" };

/**
 * Apres la course : ce qui s'est passe, puis ton avis sur chaque conseil.
 * Ces avis (utile ou non) servent a mesurer le critere du PRD : 4 conseils utiles sur 5.
 * Le journal est enregistre sur ton ordinateur uniquement.
 */
export function After({ engine, onNew }: { engine: RaceEngine; onNew: () => void }) {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const s = engine.session.summary();
  const answered = engine.exchanges.filter((e) => !e.refused);
  const judged = answered.filter((e) => e.useful !== undefined);
  const useful = judged.filter((e) => e.useful).length;
  const slowest = answered.length ? Math.max(...answered.map((e) => e.ms ?? 0)) : undefined;

  const judge = (e: Exchange, value: boolean) => {
    e.useful = e.useful === value ? undefined : value;
    refresh();
    void window.coach.saveRace(engine.journal());
  };

  return (
    <main className="flex min-h-full flex-col">
      <Header
        title="Après la course"
        right={
          <span className="text-ink-3">
            {engine.source.kind === "replay" ? "Rejeu" : `${fmtKm(engine.raceDistanceM)} km`}
          </span>
        }
      />

      <section className="grid grid-cols-2 gap-y-4 border-b border-rule px-4 py-4">
        <Stat label="Durée" value={fmtClock(s.durationS)} />
        <Stat label="Puissance moyenne" value={s.avgPower !== undefined ? `${fmtInt(s.avgPower)} W` : "—"} />
        <Stat label="Réserve au plus bas" value={`${fmtInt(s.minBalancePercent)} %`} />
        <Stat
          label="Réponse la plus lente"
          value={slowest !== undefined ? `${(slowest / 1000).toFixed(1).replace(".", ",")} s` : "—"}
        />
      </section>
      {s.gapS > 0 && (
        <p className="border-b border-rule px-4 py-3">
          Capteur coupé {fmtDuration(s.gapS)} au total : la réserve n'a pas été suivie pendant ce temps.
        </p>
      )}

      <section className="flex-1 px-4 py-4" aria-label="Conseils">
        <h2 className="mb-1 flex items-baseline justify-between">
          <span className="label">Conseils ({answered.length})</span>
          {judged.length > 0 && (
            <span className="figure text-lead">
              {useful} utile{useful > 1 ? "s" : ""} sur {judged.length}
            </span>
          )}
        </h2>
        {answered.length > 0 && <p className="mb-2 text-ink-3">Dis-nous si chaque conseil t'a aidé.</p>}
        {engine.exchanges.length === 0 && <p className="text-ink-3">Aucune question posée.</p>}
        <ol className="flex flex-col">
          {[...engine.exchanges].reverse().map((e, i) => (
            <li key={i} className="flex flex-col gap-1 border-b border-rule py-3">
              <span className="flex justify-between gap-3">
                <span className="figure text-ink-2">{fmtClock(e.at)}</span>
                <span className="label">{e.refused ? "SANS RÉPONSE" : e.verdict ? WORD[e.verdict] : "ÉTAT"}</span>
              </span>
              <span className="text-ink-2">« {e.question} »</span>
              <span>{e.text ?? e.quickText}</span>
              {e.text && <span className="text-ink-3">Calcul : {e.quickText}</span>}
              {!e.refused && (
                <span className="mt-1 flex gap-2" role="group" aria-label="Ce conseil était-il utile ?">
                  <Judge active={e.useful === true} onClick={() => judge(e, true)}>
                    Utile
                  </Judge>
                  <Judge active={e.useful === false} onClick={() => judge(e, false)}>
                    Pas utile
                  </Judge>
                </span>
              )}
            </li>
          ))}
        </ol>
      </section>

      <footer className="border-t border-rule px-4 py-3">
        <PrimaryButton onClick={onNew}>Nouvelle course</PrimaryButton>
      </footer>
    </main>
  );
}

function Judge(props: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={props.active}
      onClick={props.onClick}
      className={`label cursor-pointer rounded-hair border px-3 py-1 ${props.active ? "border-ink bg-ink text-ground" : "border-rule text-ink-2 hover:border-ink-2"}`}
    >
      {props.children}
    </button>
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
