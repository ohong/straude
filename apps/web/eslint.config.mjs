import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import { uiRules } from "./components/ui/lint.mjs";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["app/**/*.tsx", "components/**/*.tsx", "components/ui/**/*.ts"],
    // ImageResponse renders without the browser's theme and CSS variables.
    ignores: ["app/**/{opengraph-image,twitter-image,icon,apple-icon,route}.tsx"],
    plugins: { "straude-ui": { rules: uiRules } },
    rules: {
      "straude-ui/use-tokens": "error",
      "straude-ui/no-style-overrides": "error",
      "straude-ui/no-copied-controls": "error",
    },
  },
  {
    files: ["__tests__/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
  {
    // Enforce server-only import boundary: client/UI components must never import privileged server modules
    // via either `@/` alias or relative paths.
    files: ["components/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@/lib/supabase/service",
                "@/lib/supabase/server",
                "@/lib/supabase/auth",
                "@/lib/api/cli-auth",
                "@/lib/admin",
                "@/lib/email/*",
                "**/lib/supabase/service",
                "**/lib/supabase/service.*",
                "**/lib/supabase/server",
                "**/lib/supabase/server.*",
                "**/lib/supabase/auth",
                "**/lib/supabase/auth.*",
                "**/lib/api/cli-auth",
                "**/lib/api/cli-auth.*",
                "**/lib/admin",
                "**/lib/admin.*",
                "**/lib/email/*",
              ],
              message: "Client/UI components must not import server-only modules.",
            },
          ],
        },
      ],
    },
  },
  {
    // Ban legacy Supabase env var names across dot access, bracket access, and destructuring
    // (use publishable + secret keys instead).
    files: ["**/*.{ts,tsx,js,mjs}"],
    ignores: ["scripts/local-supabase-status.mjs"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "MemberExpression[object.object.name='process'][object.property.name='env'][computed=false][property.name=/^(?:NEXT_PUBLIC_)?SUPABASE_ANON_KEY$|^SUPABASE_SERVICE_ROLE_KEY$/]",
          message:
            "Use NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY / SUPABASE_SECRET_KEY instead of legacy Supabase env keys.",
        },
        {
          selector:
            "MemberExpression[object.object.name='process'][object.property.name='env'][computed=true][property.value=/^(?:NEXT_PUBLIC_)?SUPABASE_ANON_KEY$|^SUPABASE_SERVICE_ROLE_KEY$/]",
          message:
            "Use NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY / SUPABASE_SECRET_KEY instead of legacy Supabase env keys.",
        },
        {
          selector:
            "VariableDeclarator[init.object.name='process'][init.property.name='env'] > ObjectPattern > Property[key.name=/^(?:NEXT_PUBLIC_)?SUPABASE_ANON_KEY$|^SUPABASE_SERVICE_ROLE_KEY$/]",
          message:
            "Use NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY / SUPABASE_SECRET_KEY instead of legacy Supabase env keys.",
        },
      ],
    },
  },
  {
    files: [
      "app/og-image/**/*.{ts,tsx}",
      "lib/share-assets/**/*.{ts,tsx}",
    ],
    rules: {
      "@next/next/no-img-element": "off",
      "jsx-a11y/alt-text": "off",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "playwright-report/**",
    "test-results/**",
  ]),
]);

export default eslintConfig;
