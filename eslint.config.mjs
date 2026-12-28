import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // 変換ワーカーは別プロセスで動くCommonJSスクリプト（web-ifcのnode版読み込みにrequireが必須）。
    "scripts/**/*.cjs",
  ]),
]);

export default eslintConfig;
