import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["__tests__/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
  {
    // Enforce server-only import boundary: client/UI components must never import privileged server modules.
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
              ],
              message: "Client/UI components must not import server-only modules.",
            },
          ],
        },
      ],
    },
  },
  {
    // Ban legacy Supabase env var names (use publishable + secret keys instead).
    files: ["**/*.{ts,tsx,js,mjs}"],
    ignores: ["scripts/local-supabase-status.mjs"],
    rules: {
      "no-restricted-properties": [
        "error",
        {
          object: "process",
          property: "SUPABASE_ANON_KEY",
          message: "Use NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY instead of legacy SUPABASE_ANON_KEY.",
        },
        {
          object: "process",
          property: "SUPABASE_SERVICE_ROLE_KEY",
          message: "Use SUPABASE_SECRET_KEY instead of legacy SUPABASE_SERVICE_ROLE_KEY.",
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "MemberExpression[object.object.name='process'][object.property.name='env'][property.name='SUPABASE_ANON_KEY']",
          message: "Use NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY instead of legacy SUPABASE_ANON_KEY.",
        },
        {
          selector: "MemberExpression[object.object.name='process'][object.property.name='env'][property.name='NEXT_PUBLIC_SUPABASE_ANON_KEY']",
          message: "Use NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY instead of legacy NEXT_PUBLIC_SUPABASE_ANON_KEY.",
        },
        {
          selector: "MemberExpression[object.object.name='process'][object.property.name='env'][property.name='SUPABASE_SERVICE_ROLE_KEY']",
          message: "Use SUPABASE_SECRET_KEY instead of legacy SUPABASE_SERVICE_ROLE_KEY.",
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
  ]),
]);

export default eslintConfig;
