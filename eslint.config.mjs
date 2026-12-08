import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __dirname = dirname(fileURLToPath(import.meta.url));
const compat = new FlatCompat({ baseDirectory: __dirname });

const config = [
  { ignores: [".next/**", ".vercel/**", "node_modules/**", "scripts/**", "next-env.d.ts", "docs/**"] },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
];

export default config;
