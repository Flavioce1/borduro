import { useState, type ReactNode } from "react";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { readAddress } from "../../../shared/address";
import { t } from "../../../shared/i18n";

export const validAddress = (typed: string): boolean => "url" in readAddress(typed);

function problemText(typed: string): string | undefined {
  const read = readAddress(typed);
  if ("url" in read) return undefined;
  return {
    missing: t("Enter the address."),
    invalid: t("This address is not complete. Example: https://api.mistral.ai/v1"),
    insecure: t("Start the address with https://, so that nothing travels in clear."),
  }[read.problem];
}

/**
 * An address the app sends a key, a token or requests to. The problem shows once the field is left, not on each key;
 * a missing scheme is completed, and shown, at the same moment.
 */
export function AddressField({ id, label, value, onChange, action, message }: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Button next to the field. */
  action?: ReactNode;
  /** Result of the action. */
  message?: string;
}) {
  const problem = problemText(value);
  const [checked, setChecked] = useState(problem !== undefined);
  const invalid = checked && problem !== undefined;
  const leave = () => {
    setChecked(true);
    const read = readAddress(value);
    if ("url" in read && read.url !== value) onChange(read.url);
  };
  return (
    <Field data-invalid={invalid} className="gap-2">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="flex gap-2">
        <Input
          id={id}
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={invalid}
          aria-describedby={invalid ? `${id}-error` : undefined}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onBlur={leave}
        />
        {action}
      </div>
      {invalid && <FieldError id={`${id}-error`}>{problem}</FieldError>}
      {message && <FieldDescription role="status">{message}</FieldDescription>}
    </Field>
  );
}
