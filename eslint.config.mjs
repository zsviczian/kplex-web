import tseslint from "typescript-eslint";

export default [
  {ignores: ["dist-web/**", ".build-input/**", ".shared-source/**"]},
  tseslint.configs.base,
  {
    files: ["src/web/**/*.{ts,tsx}"],
    rules: {
      "no-eval": "error",
      "no-implied-eval": "error",
      "@typescript-eslint/no-explicit-any": "error",
      "no-restricted-imports": ["error", {patterns: ["obsidian", "node:*", "**/adapters/obsidian/**"]}],
    },
  },
];
