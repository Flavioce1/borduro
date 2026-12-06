import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { t, type Language } from "../../../shared/i18n";
import { onVoicesChanged, resolveVoice, speak, voicesFor } from "../race/speech";
import { isHighQualityVoice } from "../race/voices";

/** Where to download a more natural voice, by system. */
function upgradeHint(platform: string): string | undefined {
  if (platform === "darwin") {
    return t("For a more natural voice, download an Enhanced or Premium voice: System Settings → Accessibility → Spoken Content → System voice → Manage Voices. Then pick it here.");
  }
  if (platform === "win32") {
    return t("For a more natural voice, add a voice in Windows Settings → Time & language → Speech. Then pick it here.");
  }
  return undefined;
}

/**
 * Choice of the coach's voice among the system voices of the language (the most natural one by default),
 * with a sample sentence to hear it.
 */
export function VoicePicker({ id, language, value, onChange }: {
  id: string;
  language: Language;
  /** Chosen voice name; empty for automatic. */
  value: string;
  onChange: (name: string) => void;
}) {
  const [voices, setVoices] = useState(() => voicesFor(language));

  useEffect(() => {
    setVoices(voicesFor(language));
    return onVoicesChanged(() => setVoices(voicesFor(language)));
  }, [language]);

  const current = resolveVoice(language, value);
  const hint = current && !isHighQualityVoice(current) ? upgradeHint(window.coach.platform) : undefined;
  const missing = value !== "" && !voices.some((voice) => voice.name === value);

  return (
    <Field className="gap-2">
      <FieldLabel htmlFor={id}>{t("Voice")}</FieldLabel>
      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect className="min-h-9 max-w-72" id={id} value={missing ? "" : value} onChange={(event) => onChange(event.target.value)}>
          <NativeSelectOption value="">
            {voices[0] ? t("Automatic ({voice})", { voice: voices[0].name }) : t("Automatic")}
          </NativeSelectOption>
          {voices.map((voice) => (
            <NativeSelectOption key={voice.voiceURI || voice.name} value={voice.name}>{voice.name}</NativeSelectOption>
          ))}
        </NativeSelect>
        <Button type="button" variant="outline" size="sm" onClick={() => speak(t("You've still got 80 percent in the tank. Go now, but keep it to two minutes."), value)}>
          {t("Test the voice")}
        </Button>
      </div>
      {hint && <FieldDescription>{hint}</FieldDescription>}
    </Field>
  );
}
