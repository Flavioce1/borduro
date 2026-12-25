import fs from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { FR } from "../app/shared/i18n/fr";

/**
 * A rider who chose French reads no English: every text goes through t() or tn(), every number and date through the
 * format of the language. Read from the syntax tree of the app, so that a text added without them fails here. The
 * screens themselves are read in tests/screens/french.test.tsx.
 */

/** Written the same in both languages: units, keys, names and addresses. */
const SAME_IN_BOTH = [
  "km/h", "km", "kg", "kJ", "W/kg", "Watts", "W", "FTP", "RS", "bpm", "min", "h", "s", "OK",
  "Ctrl", "Win",
  "Borduro", "Markdown", "PNG", "Archivo Variable", "Archivo", "Estelle", "Alba", "Zwift/Activities", "strava.com/settings/api",
];

/** For the code or for a log, never shown to the rider. */
const NEVER_SHOWN = new Set([
  // Why the model did not phrase an answer: the computed one is shown (race/questions.ts).
  "The model's sentence did not match the facts", "The model was too slow a moment ago", "No response from the server",
  // What happened to the clock and to the distance (race/engine.ts, race/raceDistance.ts).
  "Resumed after a restart.", "Remaining distance set to … km.", "The game started another ride: distance anchored again.",
  "Start aligned with the distance on the game's screen.", "Start aligned with the Zwift odometer.",
  // Nothing was asked, the sentence was dropped, and a menu without a bar (index.ts, neuralVoice.ts, platform.ts).
  "No AI", "Cancelled", "Zoom",
]);
/** The errors of a model, which coachCheck.ts tells in its own words. */
const MODEL_ERRORS = ["app/main/coachClient.ts", "app/main/directLlm.ts"];
/** Coordinates in an SVG path take a point in every language. */
const DRAWINGS = /\/(?:PacePlan|ProgressPanel|RaceCurves|ReliefStrip|Profile)\.tsx$/;

const parse = (file: string, code: string) => ({ file, tree: ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true) });
type Source = ReturnType<typeof parse>;
const sources = (dir: string): Source[] =>
  fs.readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((file) => `${dir}/${file.replaceAll("\\", "/")}`)
    .filter((file) => /\.tsx?$/.test(file) && !file.includes("/i18n/"))
    .map((file) => parse(file, fs.readFileSync(file, "utf8")));

const SCREENS = sources("app/renderer/src");
const APP = [...SCREENS, ...["app/main", "app/preload", "app/shared"].flatMap(sources)];

/** What `find` returns for each node of the files, with its place. */
function search(files: Source[], find: (node: ts.Node, file: string) => string | undefined): string[] {
  return files.flatMap(({ file, tree }) => {
    const found: string[] = [];
    const visit = (node: ts.Node) => {
      const text = find(node, file);
      if (text !== undefined) found.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1} ${text}`);
      ts.forEachChild(node, visit);
    };
    visit(tree);
    return found;
  });
}

/** The text of a literal, with "…" in place of what a template computes. */
function literalText(node: ts.Node): string | undefined {
  if (ts.isJsxText(node) || ts.isStringLiteralLike(node)) return node.text.trim();
  if (ts.isTemplateExpression(node)) return [node.head, ...node.templateSpans.map((span) => span.literal)].map((part) => part.text).join("…").trim();
  return undefined;
}

const KNOWN = new RegExp(String.raw`(?<!\p{L})(?:${SAME_IN_BOTH.join("|").replaceAll(".", String.raw`\.`)})(?!\p{L})`, "gu");
const hasWords = (text: string) => /\p{L}/u.test(text.replace(KNOWN, ""));
/** A capital then a small letter, two words in a row, or a text that has its French already ("rpm"): the names in the code are none of these. */
const readsAsText = (text: string) => /^\P{L}*\p{Lu}\p{Ll}|\p{L}{2,} \p{L}{2,}/u.test(text.replace(KNOWN, "")) || (FR[text] ?? text) !== text;

const CODE_CALLS = /^(?:tn?|cn|cva|Error|DOMException|(?:console|document)\..+|.+\.(?:includes|startsWith|has|get|set))$/;
const CODE_ATTRIBUTES = /^(?:className|d|transform|preserveAspectRatio|aria-(?:labelledby|describedby|controls)|data-.+)$/;
const TEXT_ATTRIBUTES = /^(?:aria-(?:label|description|valuetext|roledescription)|title|placeholder|alt|label|unit)$/;
const COMPARISONS = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken]);

/** What the code around a literal does with it: shows it as it is, may show it, or keeps it for itself. */
function useOf(literal: ts.Node): "shown" | "maybe" | "code" {
  // A directive ("use client") and a style sheet.
  if (ts.isExpressionStatement(literal.parent) || literal.parent.getText().startsWith("css = ")) return "code";
  let direct = true;
  for (let child = literal, parent = literal.parent; parent; child = parent, parent = parent.parent) {
    if (ts.isTypeNode(parent) || ts.isImportDeclaration(parent) || ts.isElementAccessExpression(parent)) return "code";
    if (ts.isBinaryExpression(parent) && COMPARISONS.has(parent.operatorToken.kind)) return "code";
    if (ts.isCallExpression(parent) || ts.isNewExpression(parent)) {
      const called = child === parent.expression;
      if (!called && CODE_CALLS.test(parent.expression.getText())) return "code";
      // A list joined into one text is still shown as it is.
      direct &&= called && /\.(?:filter|join)$/.test(child.getText());
    }
    if (ts.isObjectLiteralExpression(parent) || ts.isFunctionLike(parent)) direct = false;
    if (ts.isJsxAttribute(parent)) {
      const name = parent.name.getText();
      return CODE_ATTRIBUTES.test(name) ? "code" : direct && TEXT_ATTRIBUTES.test(name) ? "shown" : "maybe";
    }
    if (ts.isJsxExpression(parent) && !ts.isJsxAttribute(parent.parent)) return direct ? "shown" : "maybe";
  }
  return "maybe";
}

const onScreens = (files: Source[]) => search(files, (node) => {
  const text = literalText(node);
  if (text === undefined || NEVER_SHOWN.has(text)) return undefined;
  const use = ts.isJsxText(node) ? "shown" : useOf(node);
  return (use === "shown" && hasWords(text)) || (use === "maybe" && readsAsText(text)) ? text : undefined;
});

/** The words a window, a menu, a dialog or an answer of the main process is made of. */
const inMain = (files: Source[]) => search(files, (node, file) => {
  if (!ts.isPropertyAssignment(node) || !/^(?:title|message|detail|label|buttonLabel|name|error)$/.test(node.name.getText())) return undefined;
  const text = literalText(node.initializer);
  return text === undefined || !readsAsText(text) || NEVER_SHOWN.has(text) || MODEL_ERRORS.includes(file) ? undefined : text;
});

/** Keys that tests/i18n.test.ts cannot read, so that their French could be missing. */
const computedKeys = (files: Source[]) => search(files, (node) => {
  if (!ts.isCallExpression(node) || !/^tn?$/.test(node.expression.getText())) return undefined;
  const keys = node.expression.getText() === "t" ? node.arguments.slice(0, 1) : node.arguments.slice(1, 3);
  return keys.every(ts.isStringLiteral) ? undefined : node.getText();
});

/** Numbers and dates written in the format of the system or of the code, whatever the language of the app. */
const withoutLanguage = (files: Source[]) => search(files, (node, file) => {
  if (!ts.isCallExpression(node) && !ts.isNewExpression(node)) return undefined;
  const callee = node.expression.getText();
  const [first, second] = node.arguments ?? [];
  const given = (locale: ts.Node | undefined) => locale !== undefined && /^(?:locale\(\w*\)|language|l)$/.test(locale.getText());
  const formats = /\.toLocale(?:Date|Time)?String$|^Intl\.\w+$/.test(callee) && !given(first);
  // The main process only sorts file names.
  const sorts = /\.localeCompare$/.test(callee) && !given(second) && file.startsWith("app/renderer");
  return formats || sorts || (/\.toFixed$/.test(callee) && !DRAWINGS.test(file)) ? node.getText() : undefined;
});

describe("no English is left for a rider who chose French", () => {
  it("in the texts of the screens", () => {
    expect(onScreens(SCREENS)).toEqual([]);
  });

  it("in the windows, menus and messages of the main process", () => {
    expect(inMain(APP)).toEqual([]);
  });

  it("in a key that is computed", () => {
    expect(computedKeys(APP)).toEqual([]);
  });

  it("in the format of numbers and dates", () => {
    expect(withoutLanguage(APP)).toEqual([]);
  });

  const code = (text: string) => [parse("app/renderer/src/Screen.tsx", text)];

  it.each([
    "<p>{n} watts</p>",
    "<p>{live ? `${watts} now` : null}</p>",
    "<p>{[watts, \"avg\"].filter(Boolean).join(\" · \")}</p>",
    "<button aria-label={open ? \"hide\" : t(\"Show\")} />",
    "<Field hint=\"Not saved\" />",
    "const REASONS = { full: \"the disk is full\" };",
    "save().catch(() => setError(\"Failed\"));",
    "const unit = metric === \"cadence\" ? \"rpm\" : \"W\";",
  ])("finds the text of %s", (text) => {
    expect(onScreens(code(text))).toHaveLength(1);
  });

  it("finds an English message, a computed key, and a number or a date without a language", () => {
    expect(inMain(code("dialog.showMessageBox({ message: \"Erase everything?\" });"))).toHaveLength(1);
    expect(computedKeys(code("t(ride ? \"Ride\" : \"Race\"); tn(n, one, other);"))).toHaveLength(2);
    expect(withoutLanguage(code("km.toFixed(1); km.toLocaleString(); time.toLocaleTimeString([], { hour: \"2-digit\" }); new Intl.NumberFormat();"))).toHaveLength(4);
  });

  it("leaves alone what is translated, and what is only code", () => {
    expect(onScreens(code(`
      const state = kind === "Power meter" ? "live" : t("Ride");
      const view = <p className="text-sm font-bold" data-kind="Not text" title={t("Power")}>{watts} W · {fmtInt(watts)}</p>;
    `))).toEqual([]);
  });
});
