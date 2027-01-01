import { useEffect, useRef, useState } from "react";
import { Spinner } from "@/components/affectui/spinner";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { t } from "../../../shared/i18n";
import { sameOrigin } from "../../../shared/address";
import { boundsFor, THINKING_AFTER_MS } from "../../../shared/coachBounds";
import { AI_MODES, SAVED_KEY_MASK, SECRET_ADDRESS, usedInRace, type AiMode, type SecretField, type Settings } from "../../../shared/settings";
import { useMessage } from "../lib/message";
import { playSfx } from "../sfx/sfx";
import { AddressField, validAddress } from "./AddressField";

/** The settings that say who phrases the coach's answers. */
export type AiFields = Pick<
  Settings,
  "aiMode" | "serverUrl" | "token" | "anthropicKey" | "anthropicModel" | "grokKey" | "grokModel" | "openaiBaseUrl" | "openaiKey" | "openaiModel" | "localBaseUrl" | "localModel"
>;

export const aiFieldsOf = (s: Settings): AiFields => ({
  aiMode: s.aiMode,
  serverUrl: s.serverUrl,
  token: s.token,
  anthropicKey: s.anthropicKey,
  anthropicModel: s.anthropicModel,
  grokKey: s.grokKey,
  grokModel: s.grokModel,
  openaiBaseUrl: s.openaiBaseUrl,
  openaiKey: s.openaiKey,
  openaiModel: s.openaiModel,
  localBaseUrl: s.localBaseUrl,
  localModel: s.localModel,
});

/** False while the address of the chosen AI cannot be used (the other modes' addresses do not matter). */
export const aiAddressValid = (ai: AiFields): boolean =>
  ai.aiMode === "none" || ai.aiMode === "anthropic" || ai.aiMode === "grok" ||
  validAddress({ server: ai.serverUrl, openai: ai.openaiBaseUrl, local: ai.localBaseUrl }[ai.aiMode]);

export type CoachCheck = { ok: boolean; message: string; models?: string[] };

const modeLabel = (mode: AiMode): string =>
  ({
    none: t("No AI: computed answers"),
    server: t("Borduro server"),
    anthropic: t("Claude, with your API key"),
    grok: t("Grok, with your API key"),
    openai: t("OpenAI-compatible API, with your key"),
    local: t("Local AI (Ollama, LM Studio)"),
  })[mode];

const modeHint = (mode: AiMode): string =>
  ({
    none: t("The coach computes each answer on this computer: nothing to set up, nothing sent. An AI would say the same in more natural words and take freer questions, such as “should I eat now?”."),
    server: t("The coach server turns the computed figures into a short spoken sentence. Without it, the coach still answers with the figures."),
    anthropic: t("Your key stays on this computer, encrypted, and only goes to Anthropic. Create one in the Claude Console (console.anthropic.com)."),
    grok: t("Your key stays on this computer, encrypted, and only goes to xAI. Create one in the xAI Console (console.x.ai)."),
    openai: t("For OpenAI, Mistral, Groq, OpenRouter or any API that speaks the OpenAI format. Your key stays on this computer, encrypted, and only goes to that address."),
    local: t("The model runs on this computer and nothing leaves it. Ollama listens on http://127.0.0.1:11434/v1, LM Studio on http://127.0.0.1:1234/v1. Pick a small model such as gemma4:e4b (6.6 GB) and test it: small models make more mistakes than the computed answers."),
  })[mode];

/** How long the test waits for the first words of the chosen model (ms), as the main process does (see checkCoach). */
function firstTextWait(ai: AiFields): number {
  // Claude and Grok have a constant address, on the internet.
  const address = ai.aiMode === "openai" ? ai.openaiBaseUrl : ai.aiMode === "local" ? ai.localBaseUrl : "";
  return boundsFor(usedInRace(ai.aiMode) ? "live" : "debrief", address).firstText;
}

/**
 * Choice of who phrases the coach's answers: the Borduro server, Claude, Grok or an OpenAI-compatible API with
 * the rider's own key, or a model running on this computer. Controlled by the parent, which saves the fields;
 * `onTest` saves them and asks the chosen AI a sample question.
 */
export function CoachAiPanel({ idPrefix, value, saved, onChange, onTest }: {
  idPrefix: string;
  value: AiFields;
  /** The settings as last saved: a saved key only goes to the address it was saved with. */
  saved: AiFields & Pick<Settings, "unreadableKeys">;
  onChange: (patch: Partial<AiFields>) => void;
  onTest: () => Promise<CoachCheck>;
}) {
  const [message, setMessage] = useMessage();
  const [testing, setTesting] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const id = (name: string) => `${idPrefix}-${name}`;
  const mode = value.aiMode;
  const thinkingTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(thinkingTimer.current), []);

  const test = async () => {
    setTesting(true);
    setMessage(mode === "server" ? t("Testing the server…") : t("Asking the model a sample question…"));
    const wait = firstTextWait(value);
    // With the wait of a race in the cloud, the test ends before there is anything more to say.
    if (mode !== "server" && wait > THINKING_AFTER_MS) {
      thinkingTimer.current = setTimeout(
        () => setMessage(t("The model is thinking… This can take up to {seconds} s.", { seconds: wait / 1000 })),
        THINKING_AFTER_MS,
      );
    }
    try {
      const result = await onTest();
      setMessage(result.message);
      if (result.models) setModels(result.models);
      playSfx(result.ok ? "confirm" : "error");
    } catch {
      setMessage(t("Could not run the test."));
      playSfx("error");
    } finally {
      clearTimeout(thinkingTimer.current);
      setTesting(false);
    }
  };

  /** What happens to the saved key or token shown as a mask, or that it cannot be read any more. */
  const secretNote = (field: SecretField) => {
    if (!value[field] && saved.unreadableKeys?.includes(field)) {
      return <FieldDescription className="text-destructive">{t("The saved key cannot be read on this computer. Paste it again.")}</FieldDescription>;
    }
    if (value[field] !== SAVED_KEY_MASK) return null;
    const address = field === "anthropicKey" || field === "grokKey" ? undefined : SECRET_ADDRESS[field];
    const kept = !address || value[address] === saved[address] || sameOrigin(saved[address], value[address]);
    return (
      <FieldDescription>
        {kept ? t("Key saved. Paste a new one to replace it.") : t("The saved key was for the previous address and will not be sent to this one: paste the key to use here.")}
      </FieldDescription>
    );
  };

  const keyField = (field: "anthropicKey" | "grokKey" | "openaiKey") => (
    <Field className="gap-2">
      <FieldLabel htmlFor={id("key")}>{t("API key")}</FieldLabel>
      <Input
        id={id("key")}
        type="password"
        autoComplete="off"
        spellCheck={false}
        value={value[field]}
        onFocus={(event) => event.target.select()}
        onChange={(event) => onChange({ [field]: event.target.value })}
      />
      {secretNote(field)}
    </Field>
  );

  const modelField = (field: "anthropicModel" | "grokModel" | "openaiModel" | "localModel", placeholder: string) => (
    <Field className="gap-2">
      <FieldLabel htmlFor={id("model")}>{t("Model")}</FieldLabel>
      <Input
        id={id("model")}
        list={models.length > 0 ? id("models") : undefined}
        spellCheck={false}
        placeholder={placeholder}
        value={value[field]}
        onChange={(event) => onChange({ [field]: event.target.value })}
      />
      {models.length > 0 && (
        <datalist id={id("models")}>
          {models.map((name) => <option key={name} value={name} />)}
        </datalist>
      )}
      <FieldDescription>
        {models.length > 0
          ? t("{count} models available: start typing to pick one.", { count: models.length })
          : t("The test lists the models available.")}
      </FieldDescription>
    </Field>
  );

  const urlField = (field: "serverUrl" | "openaiBaseUrl" | "localBaseUrl", label: string) => (
    <AddressField key={field} id={id(field === "serverUrl" ? "server-url" : "base-url")} label={label} value={value[field]} onChange={(url) => onChange({ [field]: url })} />
  );

  return (
    <FieldGroup className="gap-[18px]">
      <Field className="gap-2">
        <FieldLabel htmlFor={id("mode")}>{t("Who phrases the answers")}</FieldLabel>
        <NativeSelect
          id={id("mode")}
          className="min-h-9"
          value={mode}
          onChange={(event) => {
            const next = event.target.value as AiMode;
            if (!AI_MODES.includes(next)) return;
            onChange({ aiMode: next });
            clearTimeout(thinkingTimer.current);
            setMessage();
            setModels([]);
          }}
        >
          {AI_MODES.map((m) => <NativeSelectOption key={m} value={m}>{modeLabel(m)}</NativeSelectOption>)}
        </NativeSelect>
        <FieldDescription>{modeHint(mode)}</FieldDescription>
        {/* The figures come from docs/COACH-MODELS.md. */}
        <FieldDescription>{t("Recommendations: during a race, the computed answers, because no measured model had at least 95% of its first words within 6 s and at least 80% of good answers. For the debrief after the ride, Grok 4.7, with 97% of good answers from the script on in-race questions: its wait does not matter after the ride. You can still choose any model.")}</FieldDescription>
      </Field>

      {mode === "server" && (
        <>
          {urlField("serverUrl", t("Server URL"))}
          <Field className="gap-2">
            <FieldLabel htmlFor={id("token")}>{t("Access token")}</FieldLabel>
            <Input id={id("token")} type="password" autoComplete="off" value={value.token} onFocus={(event) => event.target.select()} onChange={(event) => onChange({ token: event.target.value })} />
            {secretNote("token")}
          </Field>
        </>
      )}
      {mode === "anthropic" && (
        <>
          {keyField("anthropicKey")}
          {modelField("anthropicModel", "claude-haiku-4-5")}
        </>
      )}
      {mode === "grok" && (
        <>
          <FieldDescription>{t("Grok comments on your race after the ride. During a race, you hear the computed answers.")}</FieldDescription>
          {keyField("grokKey")}
          {modelField("grokModel", "grok-4.7")}
        </>
      )}
      {mode === "openai" && (
        <>
          {urlField("openaiBaseUrl", t("API address"))}
          {keyField("openaiKey")}
          {modelField("openaiModel", t("Model name"))}
        </>
      )}
      {mode === "local" && (
        <>
          {urlField("localBaseUrl", t("Local server address"))}
          {modelField("localModel", t("Model name"))}
        </>
      )}

      <div hidden={mode === "none"}>
        <Button type="button" variant="outline" onClick={() => void test()} disabled={testing}>
          {testing && <Spinner />}
          {mode === "server" ? t("Save and test") : t("Save and ask a test question")}
        </Button>
      </div>
      {message && <p className="text-sm text-muted-foreground" role="status">{message}</p>}
    </FieldGroup>
  );
}
