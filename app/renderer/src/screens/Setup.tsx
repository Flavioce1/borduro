import { useEffect, useState } from "react";
import type { SetupStatus } from "../../../shared/api";
import type { Settings } from "../../../shared/settings";
import { Header, PrimaryButton, SecondaryButton, inputClass } from "../components/Field";
import { SensorPanel } from "../components/Sensors";

/**
 * Premiere installation : trois verifications, dans l'ordre ou elles comptent.
 * 1. tes sorties Zwift (indispensable : sans elles, pas de profil) ;
 * 2. tes capteurs (facultatif ici, possible avant chaque course) ;
 * 3. le serveur du coach (facultatif : sans lui, les reponses restent celles calculees par le code).
 */
export function Setup({ settings, onDone }: { settings: Settings; onDone: (s: Settings) => void }) {
  const [status, setStatus] = useState<SetupStatus | undefined>();
  const [token, setToken] = useState(settings.token);
  const [check, setCheck] = useState<{ ok: boolean; message: string } | undefined>();
  const [checking, setChecking] = useState(false);

  const refresh = () => void window.coach.setupStatus().then(setStatus);
  useEffect(refresh, []);

  const chooseFolder = async () => {
    const dir = await window.coach.chooseFolder();
    if (!dir) return;
    await window.coach.setSettings({ activitiesDir: dir });
    refresh();
  };

  const testServer = async () => {
    setChecking(true);
    await window.coach.setSettings({ token });
    setCheck(await window.coach.checkServer());
    setChecking(false);
  };

  const finish = async () => onDone(await window.coach.setSettings({ token, setupDone: true }));

  return (
    <main className="flex min-h-full flex-col">
      <Header title="Première installation" />

      <Step n={1} title="Tes sorties Zwift" state={status ? (status.rides > 0 ? "Prêt" : "À faire") : undefined}>
        {!status && <p className="text-ink-3">Recherche…</p>}
        {status && (
          <>
            <p>
              {status.rides > 0
                ? `${status.rides} sorties trouvées.`
                : status.exists
                  ? "Dossier trouvé, mais aucune sortie dedans."
                  : "Dossier introuvable."}
            </p>
            <p className="break-all text-ink-3">{status.activitiesDir}</p>
            <div>
              <SecondaryButton onClick={() => void chooseFolder()}>Choisir un autre dossier</SecondaryButton>
            </div>
          </>
        )}
      </Step>

      <Step n={2} title="Tes capteurs" state="Facultatif" note="Tu pourras aussi les connecter avant chaque course. Ils seront retenus.">
        <div className="-mx-4">
          <SensorPanel />
        </div>
      </Step>

      <Step n={3} title="Le coach" state={check?.ok ? "Prêt" : "Facultatif"} note="Sans serveur, tu gardes les réponses calculées, sans reformulation.">
        <label className="flex items-center justify-between gap-3">
          <span className="label">Jeton d'abonné</span>
          <input value={token} onChange={(e) => setToken(e.target.value)} className={`${inputClass} w-40`} />
        </label>
        <div className="flex items-center gap-3">
          <SecondaryButton onClick={() => void testServer()} disabled={checking}>
            Tester
          </SecondaryButton>
          {check && <span className={check.ok ? "text-ink" : "text-ink-2"}>{check.message}</span>}
        </div>
      </Step>

      <footer className="mt-auto flex flex-col gap-2 px-4 py-4">
        <PrimaryButton onClick={() => void finish()} disabled={!status || status.rides === 0}>
          Terminer l'installation
        </PrimaryButton>
        {status && status.rides === 0 && (
          <p className="text-ink-3">Il faut au moins une sortie pour calculer ton profil.</p>
        )}
      </footer>
    </main>
  );
}

function Step(props: { n: number; title: string; note?: string; state?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-b border-rule px-4 py-4">
      <h2 className="flex items-baseline justify-between">
        <span className="flex items-baseline gap-3">
          <span className="figure text-figure-s text-ink-3">{props.n}</span>
          <span className="figure text-lead uppercase">{props.title}</span>
        </span>
        {props.state && <span className="label">{props.state}</span>}
      </h2>
      {props.note && <p className="text-ink-3">{props.note}</p>}
      {props.children}
    </section>
  );
}
