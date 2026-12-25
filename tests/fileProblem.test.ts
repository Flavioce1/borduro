import { afterEach, expect, it } from "vitest";
import { fileProblem } from "../app/main/fileProblem";
import { setLanguage } from "../app/shared/i18n";

afterEach(() => setLanguage("en"));

it("says why the system refuses a file in the language of the rider, not with the words of the system", () => {
  setLanguage("fr");
  const refused = (code: string) => fileProblem(Object.assign(new Error(`${code}: permission denied, open`), { code }));
  expect(["EACCES", "ENOSPC", "EBUSY", "EIO"].map(refused)).toEqual([
    "le système refuse l’accès au fichier", "le disque est plein", "un autre programme utilise le fichier", "erreur EIO",
  ]);
  expect(fileProblem(new Error("Unexpected token"))).toBeUndefined();
});
