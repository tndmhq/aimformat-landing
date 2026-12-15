import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Nothing under src/ draws an image: the Worker runs on Workers Free (10 ms
  // of CPU per request) and a share card takes 0.3 to 1.5 s. Cards are static
  // PNGs drawn by `npm run og` (scripts/og/, scripts/check-og-cards.mjs).
  {
    files: ["src/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "next/og",
              message: "Share cards are static files: add the card to scripts/og/cards.ts and run `npm run og`.",
            },
          ],
          patterns: [
            {
              group: ["**/scripts/og/*"],
              message: "The card renderer runs at development time only, never in the Worker.",
            },
          ],
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Generated OpenNext/Cloudflare output:
    ".open-next/**",
  ]),
]);

export default eslintConfig;
