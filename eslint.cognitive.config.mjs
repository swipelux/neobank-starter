// Single-purpose ESLint flat config for the cognitive-complexity gate.
// Not the day-to-day linter (eslint.config.js does that) — only the CI
// quality gate. Threshold 15 is Sonar's default.

import sonarjs from "eslint-plugin-sonarjs";
import reactHooks from "eslint-plugin-react-hooks";
import tsParser from "@typescript-eslint/parser";

export default [
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: { parser: tsParser },
    // react-hooks is registered, not enabled: source files carry
    // `eslint-disable-line react-hooks/...` comments, and ESLint fails on a
    // directive that names a rule from a plugin it does not know. This config
    // runs one rule, so those directives always look unused here.
    plugins: { sonarjs, "react-hooks": reactHooks },
    linterOptions: { reportUnusedDisableDirectives: "off" },
    rules: {
      "sonarjs/cognitive-complexity": ["error", 15],
    },
  },
];
