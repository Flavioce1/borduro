import { useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldTitle } from "@/components/ui/field";
import { Kbd } from "@/components/ui/kbd";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { ShortcutProblem } from "../../../shared/shortcuts";
import { acceleratorFromKey, isMediaKey, MEDIA_KEYS, sameShortcut, typesText, VOLUME_KEYS } from "../../../shared/shortcuts";
import { t } from "../../../shared/i18n";
import type { Settings } from "../../../shared/settings";
import { useMessage } from "../lib/message";
import { keyLabel, shortcutLabel } from "../shortcuts";

type Role = "remoteVoiceKey" | "remoteStatusKey";

/** The keys a cheap Bluetooth media remote sends, offered when pressing them here does not reach the app. */
const REMOTE_KEYS = [...MEDIA_KEYS.filter((key) => key !== "MediaStop"), ...VOLUME_KEYS.filter((key) => key !== "VolumeMute")];

interface Note {
  text: string;
  /** macOS media key without the Accessibility permission: offer the system prompt. */
  accessibility?: boolean;
  warn?: boolean;
}

/** What the rider sees after choosing a key, from the check made by the main process. */
function noteFor(accelerator: string, result: { ok: boolean; problem?: ShortcutProblem }): Note {
  if (!result.ok) {
    const problem = result.problem ?? "invalid";
    if (problem === "needs-accessibility") {
      return {
        text: t("macOS lets Borduro hold media keys only with the Accessibility permission. Allow it, then choose the key again. If it still does not respond, restart Borduro."),
        accessibility: true,
        warn: true,
      };
    }
    if (problem === "taken") return { text: t("Another app holds this key right now. Close it or choose another key."), warn: true };
    if (problem === "reserved") return { text: t("This key is already one of Borduro's shortcuts."), warn: true };
    return { text: t("This key cannot be used as a shortcut."), warn: true };
  }
  if (typesText(accelerator)) return { text: t("This key types text: during a race, Zwift and other apps will not receive it."), warn: true };
  if (isMediaKey(accelerator)) return { text: t("Ready. During a race, music apps will not receive this key.") };
  return { text: t("Ready. During a race, this key goes to Borduro only.") };
}

/**
 * The keys of a handlebar remote: one asks by voice (press to start, press again to send), one asks "how am I
 * doing?". Each choice is checked by trying to hold the key, and saved at once.
 */
export function RemoteKeys({ settings, onSaved }: { settings: Settings; onSaved: (settings: Settings) => void }) {
  const platform = window.coach.platform;
  const [keys, setKeys] = useState<Record<Role, string>>({ remoteVoiceKey: settings.remoteVoiceKey, remoteStatusKey: settings.remoteStatusKey });
  const [notes, setNotes] = useMessage<Partial<Record<Role, Note>>>();
  const [capturing, setCapturing] = useState<Role>();

  const choose = async (role: Role, accelerator: string) => {
    setCapturing(undefined);
    const other = keys[role === "remoteVoiceKey" ? "remoteStatusKey" : "remoteVoiceKey"];
    if (accelerator && other && sameShortcut(accelerator, other, platform)) {
      setNotes({ ...notes, [role]: { text: t("This key is already used by the other button."), warn: true } });
      return;
    }
    let note: Note | undefined;
    if (accelerator) {
      const result = await window.coach.checkShortcut(accelerator).catch(() => ({ ok: false, problem: "invalid" as const }));
      note = noteFor(accelerator, result);
      // A key the system refuses for good is not kept; one waiting for a permission or held by an app for now is.
      if (!result.ok && (result.problem === "invalid" || result.problem === "reserved")) {
        setNotes({ ...notes, [role]: note });
        return;
      }
    }
    try {
      const updated = await window.coach.setSettings({ [role]: accelerator });
      setKeys({ remoteVoiceKey: updated.remoteVoiceKey, remoteStatusKey: updated.remoteStatusKey });
      onSaved(updated);
      setNotes({ ...notes, [role]: note });
    } catch {
      setNotes({ ...notes, [role]: { text: t("Could not save settings."), warn: true } });
    }
  };

  const capture = (role: Role, event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "Tab") return;
    event.preventDefault();
    if (event.key === "Escape") {
      setCapturing(undefined);
      return;
    }
    const accelerator = acceleratorFromKey(event, platform);
    if (accelerator) void choose(role, accelerator);
  };

  const allow = async (role: Role) => {
    const trusted = await window.coach.allowMediaKeys().catch(() => false);
    if (trusted && keys[role]) await choose(role, keys[role]);
  };

  const row = (role: Role, title: string, description: string) => {
    const key = keys[role];
    const note = notes?.[role];
    const id = role === "remoteVoiceKey" ? "remote-voice" : "remote-status";
    return (
      <Field className="gap-2" data-remote-role={id}>
        <FieldTitle id={`${id}-label`}>{title}</FieldTitle>
        <FieldDescription>{description}</FieldDescription>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-labelledby={`${id}-label`}>
          {key ? <Kbd className="h-7 px-2 text-[13px]" data-key={key}>{keyLabel(key)}</Kbd> : <span className="text-sm text-muted-foreground">{t("No key")}</span>}
          <Button
            id={`${id}-capture`}
            type="button"
            variant="outline"
            size="sm"
            aria-pressed={capturing === role}
            onClick={() => setCapturing(capturing === role ? undefined : role)}
            onKeyDown={capturing === role ? (event) => capture(role, event) : undefined}
            onBlur={() => setCapturing((cur) => (cur === role ? undefined : cur))}
            data-sfx="none"
          >
            {capturing === role ? t("Press the key… (Esc to cancel)") : t("Press a key")}
          </Button>
          <NativeSelect
            className="min-h-8 max-w-48"
            aria-label={t("Or a media key")}
            value=""
            onChange={(event) => { if (event.target.value) void choose(role, event.target.value); }}
          >
            <NativeSelectOption value="">{t("Or a media key")}</NativeSelectOption>
            {REMOTE_KEYS.map((name) => <NativeSelectOption key={name} value={name}>{keyLabel(name)}</NativeSelectOption>)}
          </NativeSelect>
          {key && <Button type="button" variant="ghost" size="sm" onClick={() => void choose(role, "")}>{t("Remove")}</Button>}
        </div>
        {note && (
          <FieldDescription role="status" className={note.warn ? "text-foreground" : undefined}>
            {note.text}
            {note.accessibility && (
              <Button type="button" variant="outline" size="sm" className="mt-2 flex" onClick={() => void allow(role)}>{t("Allow media keys")}</Button>
            )}
          </FieldDescription>
        )}
      </Field>
    );
  };

  return (
    <FieldGroup className="field-rows gap-0">
      {row("remoteVoiceKey", t("Ask by voice"), t("Press once to speak, press again to send, like {shortcut}.", { shortcut: shortcutLabel("V") }))}
      {row("remoteStatusKey", t("Status?"), t("Asks “how am I doing?”, like {shortcut}.", { shortcut: shortcutLabel("E") }))}
      <p className="text-xs text-muted-foreground">
        {t("Pair the remote with this computer first. The keys work only while the race window is open, even when Zwift has focus.")}
      </p>
    </FieldGroup>
  );
}
