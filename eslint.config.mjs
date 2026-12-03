import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypeScript from "eslint-config-next/typescript";

/**
 * `next lint` n'existe plus dans cette version de Next : la verification
 * passe desormais par l'executable ESLint et une configuration a plat.
 *
 * Deux choses que les types ne voient pas et qu'ESLint attrape ici : les
 * dependances manquantes d'un hook React, et les regles Core Web Vitals.
 */
export default defineConfig([
  ...nextVitals,
  ...nextTypeScript,
  {
    name: "diapason/texte-francais",
    rules: {
      /*
       * `react/no-unescaped-entities` existe parce que `>` et `}` dans du
       * texte JSX trahissent souvent une balise mal fermee. L'apostrophe,
       * elle, est sans ambiguite -- et une interface en francais en est
       * pleine. Echapper chacune rendrait les textes illisibles a la
       * relecture, pour un gain nul. On garde donc la regle sur les deux
       * caracteres qui signalent vraiment une erreur.
       */
      "react/no-unescaped-entities": ["error", { forbid: [">", "}"] }],
    },
  },
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Donnees de la demonstration et resultats de tests : jamais du code a
    // relire.
    ".data/**",
    "playwright-report/**",
    "test-results/**",
  ]),
]);
