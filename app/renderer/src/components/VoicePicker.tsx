import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import { t, type Language } from "../../../shared/i18n";
import {
  DEFAULT_NEURAL_VOICE,
  statusFor,
  isNeuralVoiceId,
  modelMB,
  voiceForLanguage,
  neuralVoice,
  neuralVoicesFor,
  type NeuralVoice,
  type NeuralVoiceStatus,
} from "../../../shared/neuralVoice";
import { useNeuralVoiceStatus } from "../race/neuralVoiceState";
import { onVoicesChanged, resolveVoice, speak, systemVoices, voicesFor } from "../race/speech";
import { isHighQualityVoice, systemVoiceLabel } from "../race/voices";

/**
 * What the rider can do about the system voices. macOS has better ones to download. Windows gives apps no better one, but
 * it may have none for the rider's language: an English voice then reads French, which is hard to follow. A voice added
 * is only seen after a restart.
 */
function systemVoiceHint(platform: string, voice: SpeechSynthesisVoice | undefined): string | undefined {
  if (platform === "darwin" && voice && !isHighQualityVoice(voice)) {
    return t("For a more natural voice, download an Enhanced or Premium voice: System Settings → Accessibility → Spoken Content → System voice → Manage Voices. Then pick it here.");
  }
  if (platform === "win32" && !voice && systemVoices().length > 0) {
    return t("Windows has no voice for your language: one made for another language reads the answers. Download the natural voice, or add a voice in Windows Settings → Time & language → Speech, then restart Borduro.");
  }
  return undefined;
}

/** "Natural voice, male 2", with "(recommended)" for the language's default. */
export function neuralVoiceLabel(voice: NeuralVoice, language: Language): string {
  if (voice.engine === "pocket") return voice.name;
  const label = voice.gender === "male"
    ? t("Natural voice, male {number}", { number: voice.number })
    : t("Natural voice, female {number}", { number: voice.number });
  return voice.id === DEFAULT_NEURAL_VOICE[language] ? t("{voice} (recommended)", { voice: label }) : label;
}

/** The credit each model's license asks for, shown where its voice is chosen (THIRD_PARTY_NOTICES.md). */
function voiceCredit(voice: NeuralVoice): string {
  switch (voice.model) {
    case "supertonic": return t("Synthetic voice: Supertonic 3 by Supertone, under a license that forbids some uses (OpenRAIL-M).");
    case "pocket-fr": return t("Synthetic voice: Pocket TTS by Kyutai, converted by Vincweb (CC BY 4.0).");
    case "pocket-en": return t("Synthetic voice: Pocket TTS by Kyutai, converted by Vincweb, from a recording of Alba MacKenna (CC BY 4.0).");
  }
}

/** The state of the natural voice in words, with the action that moves it on. */
function NeuralVoiceState({ status, voice, usingNeural }: { status: NeuralVoiceStatus; voice: NeuralVoice; usingNeural: boolean }) {
  const download = () => void window.coach.downloadNeuralVoice(voice.id);
  if (status.engine === "unavailable") {
    return <FieldDescription role="status">{t("The natural voice is not available on this computer: a system voice speaks.")}</FieldDescription>;
  }
  if (status.model === "downloading") {
    return (
      <div className="grid gap-1.5">
        <FieldDescription role="status">{t("Downloading the natural voice: {percent}%. A system voice speaks until it is ready.", { percent: status.percent ?? 0 })}</FieldDescription>
        <Progress className="h-1.5" value={status.percent ?? 0} aria-label={t("Downloading the natural voice")} />
      </div>
    );
  }
  if (status.model === "missing") {
    return (
      <div className="grid gap-1.5">
        <FieldDescription role="status">{t("The natural voice is not downloaded yet: a system voice speaks.")}</FieldDescription>
        <Button type="button" variant="outline" size="sm" className="w-fit" onClick={download}>
          {t("Download the natural voice ({mb} MB)", { mb: modelMB(voice.model) })}
        </Button>
      </div>
    );
  }
  if (status.model === "failed") {
    return (
      <div className="grid gap-1.5">
        <FieldDescription role="status">
          {t("The download of the natural voice failed. {error} A system voice speaks.", { error: status.downloadError ?? "" })}
        </FieldDescription>
        <Button type="button" variant="outline" size="sm" className="w-fit" onClick={download}>{t("Retry the download")}</Button>
      </div>
    );
  }
  if (status.engine === "failed") {
    return (
      <div className="grid gap-1.5">
        <FieldDescription role="status">
          {t("The natural voice stopped working: {error} A system voice speaks.", { error: status.engineError ?? "" })}
        </FieldDescription>
        <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => void window.coach.resetNeuralVoice(voice.id)}>
          {t("Try the natural voice again")}
        </Button>
      </div>
    );
  }
  if (status.engineError && usingNeural) {
    return <FieldDescription role="status">{t("The natural voice had trouble reading a sentence ({error}).", { error: status.engineError })}</FieldDescription>;
  }
  return usingNeural ? <FieldDescription role="status">{t("Natural voice ready. It speaks on this computer, without the network.")}</FieldDescription> : null;
}

/**
 * Choice of the coach's voice: Borduro's natural voices first (downloaded once, synthesized on this computer),
 * then the system voices of the language. Automatic picks the natural voice when it is ready, the most natural
 * system voice otherwise. The sample sentence lets the rider hear the choice.
 */
export function VoicePicker({ id, language, value, onChange }: {
  id: string;
  language: Language;
  /** Chosen voice: a natural voice id, a system voice name, or empty for automatic. */
  value: string;
  onChange: (name: string) => void;
}) {
  const [voices, setVoices] = useState(() => voicesFor(language));
  const all = useNeuralVoiceStatus();
  const setting = voiceForLanguage(value, language);
  const selected = neuralVoice(setting) ?? neuralVoice(DEFAULT_NEURAL_VOICE[language])!;
  const status = statusFor(all, selected.id);

  useEffect(() => {
    setVoices(voicesFor(language));
    return onVoicesChanged(() => setVoices(voicesFor(language)));
  }, [language]);

  const available = neuralVoicesFor(language).filter(voice => all && all.engines[voice.engine].engine !== "unavailable");

  const choose = (next: string) => {
    onChange(next);
    const target = statusFor(all, next);
    // Only the Pocket voices give their size in the list; the others wait for the button below, which gives it.
    if (neuralVoice(next)?.engine === "pocket" && (target?.model === "missing" || target?.model === "failed")) {
      void window.coach.downloadNeuralVoice(next);
    }
  };

  const current = resolveVoice(language, value);
  const auto = resolveVoice(language, "");
  const autoName = auto.kind === "neural" ? neuralVoiceLabel(neuralVoice(auto.id)!, language) : auto.name && systemVoiceLabel(auto.name, language);
  const currentSystem = current.kind === "system" ? voices.find((voice) => voice.name === current.name) : undefined;
  const hint = current.kind === "system" ? systemVoiceHint(window.coach.platform, currentSystem) : undefined;
  const known = value === "" || (isNeuralVoiceId(value) ? available.some(voice => voice.id === value) : voices.some((voice) => voice.name === value));

  return (
    <Field className="gap-2">
      <FieldLabel htmlFor={id}>{t("Voice")}</FieldLabel>
      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect className="min-h-9 max-w-72" id={id} value={known ? value : ""} onChange={(event) => choose(event.target.value)}>
          <NativeSelectOption value="">{autoName ? t("Automatic ({voice})", { voice: autoName }) : t("Automatic")}</NativeSelectOption>
          {(["supertonic", "pocket"] as const).map(engine => {
            const group = available.filter(voice => voice.engine === engine);
            if (!group.length) return null;
            return (
              <NativeSelectOptGroup key={engine} label={engine === "supertonic" ? t("Supertonic 3") : t("Pocket TTS")}>
                {group.map(voice => {
                  const label = neuralVoiceLabel(voice, language);
                  const missing = voice.engine === "pocket" && ["missing", "failed"].includes(all?.models[voice.model].model ?? "");
                  return (
                    <NativeSelectOption key={voice.id} value={voice.id}>
                      {missing ? t("{voice} (download {mb} MB)", { voice: label, mb: modelMB(voice.model) }) : label}
                    </NativeSelectOption>
                  );
                })}
              </NativeSelectOptGroup>
            );
          })}
          {voices.length > 0 && (
            <NativeSelectOptGroup label={t("System voices")}>
              {voices.map((voice) => (
                <NativeSelectOption key={voice.voiceURI || voice.name} value={voice.name}>{systemVoiceLabel(voice.name, language)}</NativeSelectOption>
              ))}
            </NativeSelectOptGroup>
          )}
        </NativeSelect>
        <Button type="button" variant="outline" size="sm" onClick={() => speak(t("You've still got 80 percent in the tank. Go now, but keep it to two minutes."), value)}>
          {t("Test the voice")}
        </Button>
      </div>
      {status && <NeuralVoiceState voice={selected} status={status} usingNeural={current.kind === "neural"} />}
      {status && status.engine !== "unavailable" && (current.kind === "neural" || status.model !== "ready") && <FieldDescription>{voiceCredit(selected)}</FieldDescription>}
      {hint && <FieldDescription>{hint}</FieldDescription>}
    </Field>
  );
}
