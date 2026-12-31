import type { FitImportResult } from "../../../shared/api";
import { tn } from "../../../shared/i18n";

/** What an import added and what Borduro already had. Empty when neither, as after a cancel. */
export function importNotice({ imported, alreadyImported }: FitImportResult): string {
  const added = imported.length;
  const known = alreadyImported.length;
  if (added > 0 && known > 0) {
    return tn(added, "{n} ride added, {known} already in Borduro.", "{n} rides added, {known} already in Borduro.", { known });
  }
  if (added > 0) return tn(added, "{n} ride added.", "{n} rides added.");
  return known > 0 ? tn(known, "{n} ride already in Borduro.", "{n} rides already in Borduro.") : "";
}

/** The same, followed by the failure when files were refused and none was added. For screens with a single message. */
export function importMessage(result: FitImportResult, failure: string): string {
  return [importNotice(result), importFailed(result) ? failure : ""].filter(Boolean).join(" ");
}

/** Files were refused and none was added. A ride already there is not a refusal. */
export const importFailed = ({ imported, refused }: FitImportResult): boolean => imported.length === 0 && refused.length > 0;
