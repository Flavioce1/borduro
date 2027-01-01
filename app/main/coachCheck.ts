import type { CoachRequest } from "../../src/coach/request";
import { locale, t } from "../shared/i18n";
import { usedInRace, type Settings } from "../shared/settings";
import { listModels, phraseDebrief, phraseLive, type DirectMode } from "./directLlm";
import { checkServer } from "./serverCheck";

/** Message shown for a failure of the rider's own model. */
function failureMessage(error: string, mode: DirectMode): string {
  const status = /^Model error (\d+)$/.exec(error)?.[1];
  if (status) return mode === "local" ? t("The local model returned error {status}.", { status }) : t("The provider returned error {status}.", { status });
  switch (error) {
    case "No API address":
      return t("Enter the address first.");
    case "No API key":
      return t("Enter your API key first.");
    case "No model chosen":
      return t("Choose a model first.");
    case "API key rejected":
      return t("The provider rejected the API key.");
    case "Model or address not found":
      return t("Model or address not found. Check the model name and the API address.");
    case "Rate limit or quota reached":
      return t("The provider refused: rate limit or quota reached.");
    case "Model too slow":
      return t("The model took too long to answer.");
    case "Local model unreachable":
      return t("No local model server answered. Is Ollama or LM Studio running?");
    case "Model unreachable":
      return t("Could not reach the provider. Check the API address and your connection.");
    case "Model error":
    case "Incomplete response from the model":
    case "Empty response from the model":
    case "Answer too long":
      return t("The model gave no usable answer. Try again, or choose another model.");
    default: // the provider's own words
      return mode === "local" ? t("The local model returned an error: {error}", { error }) : t("The provider returned an error: {error}", { error });
  }
}

/**
 * Checks whoever phrases the coach's answers: the Borduro server, or the rider's own model,
 * which answers a sample question so the rider sees the latency and the tone.
 * It is waited for as long as it will be in use: as in a race, unless it only answers outside one.
 */
export async function checkCoach(settings: Settings): Promise<{ ok: boolean; message: string; models?: string[] }> {
  // Nobody to ask: the button that tests is not shown.
  if (settings.aiMode === "none") return { ok: true, message: "" };
  if (settings.aiMode === "server") return checkServer(settings.serverUrl, settings.token);
  const mode = settings.aiMode;
  const sample: CoachRequest = {
    kind: "status",
    facts: { balancePercent: 64, cp: 250, profileLikelyLow: false },
    language: settings.language,
  };
  const answer = usedInRace(mode) ? phraseLive(sample, mode, settings) : phraseDebrief(sample, mode, settings);
  const [result, listed] = await Promise.all([answer, listModels(mode, settings)]);
  const models = listed.models.length > 0 ? listed.models : undefined;
  if (!result.text) return { ok: false, message: failureMessage(result.error ?? "", mode), ...(models && { models }) };
  return {
    ok: true,
    message: t("The model answered in {seconds} s: “{text}”", { seconds: (result.ms / 1000).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }), text: result.text }),
    ...(models && { models }),
  };
}
