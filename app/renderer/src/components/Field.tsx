import type { ReactNode } from "react";

/** Ligne de formulaire : etiquette a gauche, champ a droite, aide en dessous. */
export function Field(props: { label: string; help?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 border-b border-rule px-4 py-3">
      <span className="flex items-center justify-between gap-3">
        <span className="label">{props.label}</span>
        {props.children}
      </span>
      {props.help && <span className="text-ink-3">{props.help}</span>}
    </label>
  );
}

export const inputClass =
  "rounded-hair border border-rule bg-band px-2 py-1 text-ink placeholder:text-ink-3 focus:border-ink-2";

export function Header(props: { title: string; onBack?: () => void; right?: ReactNode }) {
  return (
    <header className="flex items-center justify-between border-b border-rule px-4 py-3">
      {props.onBack ? (
        <button type="button" onClick={props.onBack} className="label cursor-pointer hover:text-ink">
          ← {props.title}
        </button>
      ) : (
        <span className="label">{props.title}</span>
      )}
      {props.right}
    </header>
  );
}

export function PrimaryButton(props: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      disabled={props.disabled}
      className="figure w-full cursor-pointer rounded-hair bg-ink px-3 py-3 text-lead text-ground uppercase disabled:cursor-not-allowed disabled:bg-band disabled:text-ink-3"
    >
      {props.children}
    </button>
  );
}

export function SecondaryButton(props: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      disabled={props.disabled}
      className="label shrink-0 cursor-pointer rounded-hair border border-ink-2 px-3 py-2 text-ink hover:bg-band disabled:cursor-wait disabled:text-ink-3"
    >
      {props.children}
    </button>
  );
}
