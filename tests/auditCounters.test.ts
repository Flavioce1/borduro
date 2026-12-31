import fs from "node:fs";
import { describe, expect, it } from "vitest";

/** AUDIT.md gives the same totals in several places: each one must match the lists of findings of section 7. */

const SEVERITIES = ["Élevée", "Moyenne", "Faible"] as const;
const STATES = ["Corrigé", "En partie", "Accepté", "Non traité"] as const;
type State = (typeof STATES)[number];
/** States allowed in "Ce qui reste". "Accepté" is a decision to leave the finding as it is: it is not corrected. */
const REMAINING_STATES: readonly string[] = STATES.filter((state) => state !== "Corrigé");

/** Same line endings, spaces and accents whatever the editor. */
const normalize = (text: string) => text.normalize("NFC").replace(/\r\n?/g, "\n").replace(/[\u00a0\u202f]/g, " ");

/** Text under the first heading that starts with `title`, up to the next heading of the same level or above. */
const section = (text: string, title: string) => {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.startsWith(title));
  if (start < 0) throw new Error(`AUDIT.md : titre « ${title} » introuvable`);
  const level = title.indexOf(" ");
  const length = lines.slice(start + 1).findIndex((line) => (/^(#+) /.exec(line)?.[1]!.length ?? Infinity) <= level);
  return lines.slice(start + 1, length < 0 ? undefined : start + 1 + length).join("\n");
};

/** Rows of the table whose first column is `first`, as objects keyed by column name. */
const table = (text: string, first: string) => {
  const lines = text.split("\n").map((line) => line.trim());
  const cells = (line: string) => line.replace(/^\||\|$/g, "").split("|").map((cell) => cell.replace(/[*`]/g, "").trim());
  const start = lines.findIndex((line) => line.startsWith("|") && cells(line)[0] === first);
  if (start < 0) throw new Error(`AUDIT.md : tableau « ${first} » introuvable`);
  const header = cells(lines[start]!);
  const end = lines.findIndex((line, i) => i > start && !line.startsWith("|"));
  return lines.slice(start + 2, end < 0 ? undefined : end).map((line) => {
    const row = cells(line);
    return Object.fromEntries(header.map((name, i) => [name, row[i] ?? ""])) as Record<string, string>;
  });
};

/** "B2, B3" or "U1 à U11", ends included. Anything else is kept as is, and then reported as an unknown ID. */
const expandIds = (cell: string) =>
  cell.split(",").map((part) => part.trim()).filter((part) => part !== "").flatMap((part) => {
    const [, prefix, from, to] = /^([A-Z]+)(\d+) à \1(\d+)$/.exec(part) ?? [];
    if (Number(from) <= Number(to)) return Array.from({ length: Number(to) - Number(from) + 1 }, (_, i) => `${prefix}${Number(from) + i}`);
    return [part];
  });

const parse = (source: string) => {
  const text = normalize(source);
  const findings = SEVERITIES.flatMap((severity) =>
    table(section(section(text, "## 3."), `### Gravité ${severity.toLowerCase()}`), "ID").map((row) => ({ id: row["ID"]!, severity })),
  );
  const followUp = section(text, "## 7.");
  // Everything in the first list is corrected, even with a reservation such as "à confirmer sur un capteur réel" (B17).
  const corrected = table(section(followUp, "### Ce qui est corrigé"), "ID").flatMap((row) => expandIds(row["ID"]!).map((id) => ({ id, state: "Corrigé" })));
  const remaining = table(section(followUp, "### Ce qui reste"), "ID").flatMap((row) => expandIds(row["ID"]!).map((id) => ({ id, state: row["État"] ?? "" })));
  return { text, findings, followUp, corrected, remaining };
};

/** IDs missing, listed twice or unknown, and states that cannot be counted. */
const listProblems = (source: string) => {
  const { findings, corrected, remaining } = parse(source);
  const known = findings.map(({ id }) => id);
  const listed = [...corrected, ...remaining].map(({ id }) => id);
  const repeated = (ids: string[]) => [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  return [
    ...repeated(known).map((id) => `${id} : en double dans la section 3`),
    ...known.filter((id) => !listed.includes(id)).map((id) => `${id} : absent des listes de la section 7`),
    ...repeated(listed).map((id) => `${id} : en double dans les listes de la section 7`),
    ...listed.filter((id) => !known.includes(id)).map((id) => `${id} : inconnu de la section 3`),
    ...remaining.filter(({ state }) => !REMAINING_STATES.includes(state)).map(({ id, state }) => `${id} : état « ${state} » inattendu dans « Ce qui reste »`),
  ];
};

/** Counters that differ from the lists, with the value written and the value counted. */
const counterProblems = (source: string) => {
  const { text, findings, followUp, corrected, remaining } = parse(source);
  const stateOf = new Map([...corrected, ...remaining].map(({ id, state }) => [id, state]));
  const count = (state: State, severity?: string) => findings.filter((f) => stateOf.get(f.id) === state && (severity === undefined || f.severity === severity)).length;

  const banner = text.split("\n").find((line) => /^>.*Mise à jour du/.test(line)) ?? "";
  const [, bannerCorrected, bannerTotal] = /(\d+) problèmes? sur (\d+)/.exec(banner) ?? [];
  const bannerHigh = /dont (?:les )?(\d+) élevés?/.exec(banner)?.[1];
  const bannerAccepted = /(\d+) (?:est|sont) acceptés?/.exec(banner)?.[1];

  const pie = /```mermaid\s+pie[^`]*```/.exec(followUp)?.[0] ?? "";
  const slice = (label: string) => new RegExp(`"${label}"\\s*:\\s*(\\d+)`).exec(pie)?.[1];
  // The pie has no slice "En partie" when nothing is in that state. Such a finding is not corrected:
  // without a slice of its own it counts as "Non traité", so that the slices still add up to the total.
  const partly = slice("En partie");
  const untreated = count("Non traité") + (partly === undefined ? count("En partie") : 0);
  // The banner and the pie may leave out "Accepté" only when nothing is in that state.
  const accepted = count("Accepté");
  const omitted = accepted === 0 ? "0" : undefined;

  const rows = table(followUp, "Gravité");
  const counters: [name: string, written: string | undefined, counted: number][] = [
    ["bandeau, corrigés", bannerCorrected, count("Corrigé")],
    ["bandeau, total", bannerTotal, findings.length],
    ["bandeau, élevés corrigés", bannerHigh, count("Corrigé", "Élevée")],
    ["bandeau, acceptés", bannerAccepted ?? omitted, accepted],
    ["camembert section 7, Corrigé", slice("Corrigé"), count("Corrigé")],
    ...(partly === undefined ? [] : [["camembert section 7, En partie", partly, count("En partie")] satisfies [string, string, number]]),
    ["camembert section 7, Accepté", slice("Accepté") ?? omitted, accepted],
    ["camembert section 7, Non traité", slice("Non traité"), untreated],
    ...SEVERITIES.flatMap((severity) =>
      STATES.map((state): [string, string | undefined, number] => [
        `tableau par gravité, ${severity}, ${state}`,
        rows.find((row) => row["Gravité"] === severity)?.[state],
        count(state, severity),
      ]),
    ),
  ];
  return counters
    .filter(([, written, counted]) => written !== String(counted))
    .map(([name, written, counted]) => `${name} : ${written || "introuvable"} dans AUDIT.md, ${counted} d'après les listes`);
};

describe("counters of AUDIT.md", () => {
  const audit = fs.readFileSync("AUDIT.md", "utf8");

  it("lists every finding of section 3 exactly once in section 7", () => {
    expect(listProblems(audit)).toEqual([]);
  });

  it("gives the same totals in the banner, the pie chart and the table by severity as the lists", () => {
    expect(counterProblems(audit)).toEqual([]);
  });
});

describe("check of the counters", () => {
  // A small audit, so that these cases do not depend on the progress of the real one.
  const sample = `> **Mise à jour du 31/12/2026.** Depuis, 4 problèmes sur 7 sont corrigés, dont les 2 élevés, et 1 est accepté. Voir plus bas.

## 3. Tableau des problèmes

### Gravité élevée

| ID | Gravité |
|---|---|
| B1 | Élevée |
| U1 | Élevée |

### Gravité moyenne

| ID | Gravité |
|---|---|
| U2 | Moyenne |
| U3 | Moyenne |

### Gravité faible

| ID | Gravité |
|---|---|
| D1 | Faible |
| D2 | Faible |
| D3 | Faible |

## 7. Suivi des correctifs

\`\`\`mermaid
pie showData
    title Où en sont les problèmes
    "Corrigé" : 4
    "Accepté" : 1
    "Non traité" : 2
\`\`\`

| Gravité | Corrigé | En partie | Accepté | Non traité |
|---|:---:|:---:|:---:|:---:|
| Élevée | 2 | 0 | 0 | 0 |
| Moyenne | 2 | 0 | 0 | 0 |
| Faible | 0 | 1 | 1 | 1 |

### Ce qui est corrigé

| ID | Ce qui change | Commit |
|---|---|---|
| B1 | Date | \`abc\` |
| U1 à U3 | Écrans | \`def\` |

### Ce qui reste

| ID | État | Pourquoi |
|---|---|---|
| D1 | En partie | Raison |
| D2 | Non traité | Raison |
| D3 | Accepté | Raison |
`;
  const edit = (from: string, to: string) => {
    expect(sample).toContain(from);
    return sample.replace(from, to);
  };

  it.each([["LF", sample], ["CRLF", sample.replace(/\n/g, "\r\n")]])("accepts a consistent audit with %s line endings", (_, text) => {
    expect([...listProblems(text), ...counterProblems(text)]).toEqual([]);
  });

  it.each([
    ["missing", "| D2 | Non traité | Raison |\n", "", "D2 : absent des listes de la section 7"],
    ["twice in one list", "| B1 | Date", "| B1, B1 | Date", "B1 : en double dans les listes de la section 7"],
    ["in both lists", "| B1 | Date", "| B1, D2 | Date", "D2 : en double dans les listes de la section 7"],
    ["unknown", "| B1 | Date", "| B1, X9 | Date", "X9 : inconnu de la section 3"],
    ["in an unexpected state", "| D1 | En partie", "| D1 | Bientôt", "D1 : état « Bientôt » inattendu dans « Ce qui reste »"],
    ["corrected but still in the remaining list", "| D3 | Accepté", "| D3 | Corrigé", "D3 : état « Corrigé » inattendu dans « Ce qui reste »"],
  ])("reports an ID that is %s", (_, from, to, message) => {
    expect(listProblems(edit(from, to))).toEqual([message]);
  });

  it.each([
    ["4 problèmes sur 7", "3 problèmes sur 7", "bandeau, corrigés : 3 dans AUDIT.md, 4 d'après les listes"],
    ["4 problèmes sur 7", "4 problèmes sur 8", "bandeau, total : 8 dans AUDIT.md, 7 d'après les listes"],
    ["dont les 2 élevés", "dont les 1 élevés", "bandeau, élevés corrigés : 1 dans AUDIT.md, 2 d'après les listes"],
    [", dont les 2 élevés", "", "bandeau, élevés corrigés : introuvable dans AUDIT.md, 2 d'après les listes"],
    ["1 est accepté", "2 sont acceptés", "bandeau, acceptés : 2 dans AUDIT.md, 1 d'après les listes"],
    [", et 1 est accepté", "", "bandeau, acceptés : introuvable dans AUDIT.md, 1 d'après les listes"],
    ['"Corrigé" : 4', '"Corrigé" : 5', "camembert section 7, Corrigé : 5 dans AUDIT.md, 4 d'après les listes"],
    ['"Accepté" : 1', '"Accepté" : 2', "camembert section 7, Accepté : 2 dans AUDIT.md, 1 d'après les listes"],
    ['    "Accepté" : 1\n', "", "camembert section 7, Accepté : introuvable dans AUDIT.md, 1 d'après les listes"],
    ['"Non traité" : 2', '"Non traité" : 1', "camembert section 7, Non traité : 1 dans AUDIT.md, 2 d'après les listes"],
    ['"Non traité" : 2', '"En partie" : 2\n    "Non traité" : 1', "camembert section 7, En partie : 2 dans AUDIT.md, 1 d'après les listes"],
    ["| Moyenne | 2 | 0 | 0 | 0 |", "| Moyenne | 1 | 0 | 0 | 0 |", "tableau par gravité, Moyenne, Corrigé : 1 dans AUDIT.md, 2 d'après les listes"],
    ["| Faible | 0 | 1 | 1 | 1 |", "| Faible | 0 | 0 | 1 | 1 |", "tableau par gravité, Faible, En partie : 0 dans AUDIT.md, 1 d'après les listes"],
    ["| Faible | 0 | 1 | 1 | 1 |", "| Faible | 0 | 1 | 0 | 1 |", "tableau par gravité, Faible, Accepté : 0 dans AUDIT.md, 1 d'après les listes"],
    ["| Faible | 0 | 1 | 1 | 1 |", "| Faible | 0 | 1 | 1 | 2 |", "tableau par gravité, Faible, Non traité : 2 dans AUDIT.md, 1 d'après les listes"],
  ])("reports a wrong counter: %s → %s", (from, to, message) => {
    expect(counterProblems(edit(from, to))).toEqual([message]);
  });
});
