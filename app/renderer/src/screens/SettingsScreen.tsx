import { useState } from "react";
import type { Settings } from "../../../shared/settings";
import { Field, Header, PrimaryButton, SecondaryButton, inputClass } from "../components/Field";
import { parsePositive } from "../format";

/** Reglages : dossier des sorties, marge de securite, ecart d'attaque, serveur. */
export function SettingsScreen({
  settings,
  onBack,
  onDiagnostic,
}: {
  settings: Settings;
  onBack: (s: Settings) => void;
  onDiagnostic: () => void;
}) {
  const [devices, setDevices] = useState(settings.devices);
  const [dir, setDir] = useState(settings.activitiesDir);
  const [marginText, setMarginText] = useState(String(Math.round((1 - settings.safety) * 100)));
  const [deltaText, setDeltaText] = useState(String(settings.attackDeltaW));
  const [serverUrl, setServerUrl] = useState(settings.serverUrl);
  const [token, setToken] = useState(settings.token);
  const [message, setMessage] = useState("");

  const margin = marginText.trim() === "0" ? 0 : parsePositive(marginText);
  const delta = parsePositive(deltaText);
  const valid = margin !== undefined && margin <= 20 && delta !== undefined && delta >= 10 && delta <= 500;

  const save = async (): Promise<Settings | undefined> => {
    if (!valid) return undefined;
    const saved = await window.coach.setSettings({
      activitiesDir: dir,
      safety: 1 - margin / 100,
      attackDeltaW: delta,
      serverUrl,
      token,
    });
    setMessage("Réglages enregistrés.");
    return saved;
  };

  const test = async () => {
    await save();
    setMessage((await window.coach.checkServer()).message);
  };

  const back = async () => onBack((await save()) ?? settings);

  return (
    <main className="flex min-h-full flex-col">
      <Header title="Réglages" onBack={() => void back()} />

      <h2 className="label px-4 pt-4 pb-2">Profil</h2>
      <Field label="Dossier des sorties" help={dir || "Par défaut : Documents/Zwift/Activities"}>
        <SecondaryButton
          onClick={() =>
            void window.coach.chooseFolder().then((d) => {
              if (d) setDir(d);
            })
          }
        >
          Choisir
        </SecondaryButton>
      </Field>
      <Field label="Marge de sécurité" help="Le coach compte avec tes records diminués de cette marge (0 à 20 %).">
        <span className="flex items-baseline gap-1">
          <input inputMode="numeric" value={marginText} onChange={(e) => setMarginText(e.target.value)} className={`${inputClass} figure w-16 text-right text-lead`} />
          <span className="text-ink-2">%</span>
        </span>
      </Field>

      <h2 className="label px-4 pt-4 pb-2">Questions</h2>
      <Field label="« Je peux attaquer ? »" help="Sans chiffre dans la question, le coach teste ta puissance 30 s plus cet écart (10 à 500 W).">
        <span className="flex items-baseline gap-1">
          <span className="text-ink-2">+</span>
          <input inputMode="numeric" value={deltaText} onChange={(e) => setDeltaText(e.target.value)} className={`${inputClass} figure w-16 text-right text-lead`} />
          <span className="text-ink-2">W</span>
        </span>
      </Field>

      <h2 className="label px-4 pt-4 pb-2">Capteurs</h2>
      {(["power", "hr"] as const).map((kind) => (
        <Field
          key={kind}
          label={kind === "power" ? "Home-trainer" : "Cardio"}
          help={devices[kind] ? `Retenu : ${devices[kind]?.name}` : "Aucun capteur retenu : la liste s'affichera à la connexion."}
        >
          {devices[kind] && (
            <SecondaryButton
              onClick={() => {
                window.coach.forgetBle(kind);
                const next = { ...devices };
                delete next[kind];
                setDevices(next);
              }}
            >
              Oublier
            </SecondaryButton>
          )}
        </Field>
      ))}
      <div className="border-b border-rule px-4 py-3">
        <SecondaryButton onClick={onDiagnostic}>Diagnostic des capteurs</SecondaryButton>
      </div>

      <h2 className="label px-4 pt-4 pb-2">Serveur du coach</h2>
      <Field label="Adresse">
        <input value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} className={`${inputClass} w-52`} />
      </Field>
      <Field label="Jeton d'abonné" help="Identifie ton abonnement. La clé du modèle reste sur le serveur, jamais ici.">
        <input value={token} onChange={(e) => setToken(e.target.value)} className={`${inputClass} w-52`} />
      </Field>

      <footer className="mt-auto flex flex-col gap-3 px-4 py-4">
        <div className="flex items-center gap-3">
          <SecondaryButton onClick={() => void test()} disabled={!valid}>
            Tester le serveur
          </SecondaryButton>
          <span className="text-ink-2" aria-live="polite">{valid ? message : "Une valeur est hors limites."}</span>
        </div>
        <PrimaryButton onClick={() => void save()} disabled={!valid}>
          Enregistrer
        </PrimaryButton>
      </footer>
    </main>
  );
}
