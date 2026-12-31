import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

// A short list on purpose: each rule catches a kind of bug that the type checker accepts. Style is left to review.
export default tseslint.config(
  { ignores: ["out/", "dist/", "build/", "resources/", "plugins/grok/server/"] },
  {
    files: ["**/*.ts", "**/*.tsx"],
    plugins: { "@typescript-eslint": tseslint.plugin, "react-hooks": reactHooks },
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { project: "./tsconfig.json", tsconfigRootDir: import.meta.dirname },
    },
    linterOptions: { reportUnusedDisableDirectives: "error" },
    rules: {
      // A promise nobody waits for loses its error: await it, handle it, or write `void` to say it is meant.
      "@typescript-eslint/no-floating-promises": "error",
      // `if (promise)` is always true. Async event handlers are accepted: they handle their own errors.
      "@typescript-eslint/no-misused-promises": ["error", { checksVoidReturn: false }],
      // A new kind of question, alert or game must be handled everywhere it is switched on.
      "@typescript-eslint/switch-exhaustiveness-check": ["error", { considerDefaultExhaustiveForUnions: true }],
      // Dead code. A leading underscore marks a value left out on purpose.
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", ignoreRestSiblings: true }],
      // `any` turns the type checker off: use `unknown`, then check.
      "@typescript-eslint/no-explicit-any": "error",
      "react-hooks/rules-of-hooks": "error",
    },
  },
);
