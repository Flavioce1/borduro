import { useEffect, useState } from "react";
import { Spinner } from "@/components/affectui/spinner";
import { Button } from "@/components/ui/button";
import { t } from "../../../shared/i18n";
import { microphoneProblem, VoiceRecorder } from "../race/recorder";
import { stopSpeech } from "../race/speech";

/** Long enough to read what to say, then say it. */
const LISTEN_MS = 5000;
/** Under this, from 0 to 1, the loudest sound of a recording is no voice: the microphone is muted, or not the rider's. */
const SILENCE = 0.01;

/** The loudest sound of a recording made by VoiceRecorder, from 0 to 1. */
const loudest = (wav: Uint8Array) => new Int16Array(wav.buffer, 44).reduce((max, sample) => Math.max(max, Math.abs(sample)), 0) / 0x8000;

/**
 * Opens the microphone for a few seconds before the race: the system asks for its permission now, not on the bike, and
 * the rider reads whether Borduro hears them. With `ready`, the question is transcribed too, as in a race.
 */
export function MicrophoneTest({ ready }: { ready: boolean }) {
  const [testing, setTesting] = useState(false);
  const [message, setMessage] = useState("");
  const [recorder] = useState(() => new VoiceRecorder());
  useEffect(() => () => recorder.cancel(), [recorder]);

  const test = async () => {
    setTesting(true);
    setMessage("");
    stopSpeech();
    try {
      await recorder.start();
      setMessage(t("Listening… Ask a question out loud, such as “can I attack?”."));
      await new Promise((listened) => setTimeout(listened, LISTEN_MS));
      const wav = await recorder.stop();
      if (loudest(wav) < SILENCE) {
        setMessage(t("Borduro hears nothing. Check that the microphone is not muted, and that it is the one chosen in the system's sound settings."));
        return;
      }
      setMessage(t("The microphone works."));
      const heard = ready ? await window.coach.transcribeAudio(wav).catch(() => undefined) : undefined;
      const said = heard?.text ? t("Borduro heard: “{text}”", { text: heard.text }) : heard?.error;
      if (said) setMessage(`${t("The microphone works.")} ${said}`);
    } catch (error) {
      setMessage(microphoneProblem(error));
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="grid gap-2">
      {/* No click sound: the microphone would hear it. */}
      <Button type="button" variant="outline" size="sm" className="w-fit" data-sfx="none" disabled={testing} onClick={() => void test()}>
        {testing && <Spinner />}
        {t("Test the microphone")}
      </Button>
      {message && <p className="text-sm" role="status">{message}</p>}
    </div>
  );
}
