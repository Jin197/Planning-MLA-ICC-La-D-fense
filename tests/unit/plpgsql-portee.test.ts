import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Controles de portee sur les fonctions plpgsql.
 *
 * PostgreSQL ne verifie pas le contenu d'une fonction plpgsql a sa creation :
 * `create function` reussit, et chaque instruction n'est analysee qu'a sa
 * premiere execution. Une faute de portee passe donc le type-check, passe les
 * tests qui tournent sur l'adaptateur de demonstration -- lequel reimplemente
 * ces regles en TypeScript -- et ne se voit qu'en production, sur le premier
 * utilisateur.
 *
 * Les deux defauts ci-dessous sont arrives pour de vrai le 3 decembre 2026,
 * au premier essai de l'application contre une vraie base. Le premier
 * rendait toute creation de communaute impossible, c'est-a-dire
 * l'application entiere inutilisable.
 */

const lire = (fichier: string): string =>
  readFileSync(join("supabase", "migrations", fichier), "utf8");

const SOURCES = [
  { fichier: "0002_rls.sql", sql: lire("0002_rls.sql") },
  { fichier: "0003_operations.sql", sql: lire("0003_operations.sql") },
] as const;

/** Les commentaires contiennent des noms de colonnes : ils fausseraient tout. */
const sansCommentaires = (texte: string): string =>
  texte.replaceAll(/--[^\n]*/g, "");

const ligneDe = (sql: string, position: number): number =>
  sql.slice(0, position).split("\n").length;

interface Fonction {
  fichier: string;
  nom: string;
  signature: string;
  corps: string;
  /** Decalage du corps dans le fichier, pour situer les lignes. */
  base: number;
  sql: string;
}

function fonctions(): Fonction[] {
  const trouvees: Fonction[] = [];
  for (const { fichier, sql } of SOURCES) {
    const motif =
      /create or replace function (\w+)\s*\(([\s\S]*?)\)\s*returns[\s\S]*?\$\$([\s\S]*?)\$\$;/g;
    for (const m of sql.matchAll(motif)) {
      if (m.index === undefined) continue;
      const corps = m[3] as string;
      trouvees.push({
        fichier,
        nom: m[1] as string,
        signature: m[2] as string,
        corps,
        base: m.index + (m[0] as string).indexOf(corps),
        sql,
      });
    }
  }
  return trouvees;
}

/** Colonnes de chaque table, lues dans le schema. */
function colonnesParTable(): Map<string, Set<string>> {
  const schema = lire("0001_schema.sql");
  const tables = new Map<string, Set<string>>();
  const motClesStructure = new Set([
    "unique",
    "primary",
    "foreign",
    "constraint",
    "check",
  ]);

  for (const m of schema.matchAll(/create table (\w+) \(([\s\S]*?)\n\);/g)) {
    const colonnes = new Set<string>();
    for (const ligne of (m[2] as string).split("\n")) {
      const nette = ligne.trim();
      if (nette === "" || nette.startsWith("--")) continue;
      const colonne = /^"?(\w+)"?\s+[a-z]/.exec(nette);
      if (colonne && !motClesStructure.has(colonne[1] as string)) {
        colonnes.add(colonne[1] as string);
      }
    }
    tables.set(m[1] as string, colonnes);
  }
  return tables;
}

describe("portee dans les fonctions plpgsql", () => {
  it("analyse bien toutes les fonctions et toutes les tables", () => {
    // Garde-fou : si les expressions ci-dessus cessaient de reconnaitre les
    // fonctions, les deux tests suivants passeraient en n'analysant rien.
    expect(fonctions().length).toBeGreaterThanOrEqual(12);
    expect(colonnesParTable().size).toBe(34);
  });

  /*
   * `for seed in select ... from (values ...) as poste(label) loop` : dans le
   * corps de la boucle, seul `seed` existe. `poste` ne nomme que les colonnes
   * de la sous-requete, et y faire reference donne
   *   ERROR: missing FROM-clause entry for table "poste"
   * -- a l'execution uniquement.
   */
  it("ne cite jamais l'alias d'une sous-requete dans le corps d'une boucle", () => {
    const problemes: string[] = [];

    for (const f of fonctions()) {
      const boucles = /for\s+(\w+)\s+in\b([\s\S]*?)\bloop\b([\s\S]*?)\bend loop;/g;
      for (const m of f.corps.matchAll(boucles)) {
        if (m.index === undefined) continue;
        const variable = m[1] as string;
        const entete = m[2] as string;
        const interieur = sansCommentaires(m[3] as string);
        const depart = f.base + m.index + (m[0] as string).indexOf(m[3] as string);

        for (const a of entete.matchAll(/\)\s*as\s+(\w+)\s*\(/g)) {
          const alias = a[1] as string;
          if (alias === variable) continue;
          for (const usage of interieur.matchAll(
            new RegExp(`\\b${alias}\\.(\\w+)\\b`, "g"),
          )) {
            if (usage.index === undefined) continue;
            problemes.push(
              `${f.fichier}:${ligneDe(f.sql, depart + usage.index)} ` +
                `${f.nom}() cite ${alias}.${usage[1]} ` +
                `alors que la boucle n'expose que ${variable}`,
            );
          }
        }
      }
    }

    expect(
      problemes,
      `PostgreSQL repondrait « missing FROM-clause entry » :\n  ${problemes.join("\n  ")}`,
    ).toEqual([]);
  });

  /*
   * Un parametre qui porte le nom d'une colonne d'une table citee dans la
   * meme requete, ecrit sans qualification, donne
   *   ERROR: column reference "..." is ambiguous
   * parce que PostgreSQL refuse de choisir entre la colonne et la variable.
   */
  it("ne laisse aucune variable homonyme d'une colonne sans qualification", () => {
    const tables = colonnesParTable();
    const problemes: string[] = [];

    for (const f of fonctions()) {
      const noms = new Set<string>();
      for (const part of f.signature.split(/,(?![^()]*\))/)) {
        const m = /^\s*(\w+)\s+/.exec(part);
        if (m && !["in", "out", "inout"].includes(m[1] as string)) {
          noms.add(m[1] as string);
        }
      }
      const bloc = /\bdeclare\b([\s\S]*?)\bbegin\b/i.exec(f.corps);
      for (const ligne of bloc?.[1]?.split(";") ?? []) {
        const m = /^\s*(\w+)\s+/.exec(ligne);
        if (m) noms.add(m[1] as string);
      }

      const instructions = /\b(?:select|insert|update|delete|with)\b[\s\S]*?;/g;
      for (const inst of f.corps.matchAll(instructions)) {
        if (inst.index === undefined) continue;
        let texte = sansCommentaires(inst[0] as string);

        const citees = new Set<string>();
        for (const t of texte.matchAll(/\b(?:from|join|update|into)\s+(\w+)/gi)) {
          if (tables.has(t[1] as string)) citees.add(t[1] as string);
        }
        if (citees.size === 0) continue;

        // Ces trois positions nomment toujours une colonne, jamais une
        // variable : les y voir n'est pas une ambiguite.
        texte = texte
          .replaceAll(/insert into \w+ \([^)]*\)/gi, "")
          .replaceAll(/\bset\s+\w+\s*=/gi, "set =")
          .replaceAll(/on conflict \([^)]*\)/gi, "")
          // `values (...)` n'ouvre aucune portee de colonne.
          .replace(/\bvalues\s*\([\s\S]*/i, "");

        for (const nom of noms) {
          const porteuses = [...citees].filter((t) => tables.get(t)?.has(nom));
          if (porteuses.length === 0) continue;
          if (new RegExp(`(?<![\\w.])${nom}\\b`).test(texte)) {
            problemes.push(
              `${f.fichier}:${ligneDe(f.sql, f.base + inst.index)} ` +
                `${f.nom}() : « ${nom} » est a la fois une variable et une ` +
                `colonne de ${porteuses.join(", ")}`,
            );
          }
        }
      }
    }

    expect(
      problemes,
      `PostgreSQL repondrait « column reference is ambiguous » :\n  ${problemes.join("\n  ")}`,
    ).toEqual([]);
  });

  /*
   * Une fonction peut etre corrigee et repassee : `create or replace` s'en
   * charge. Un declencheur, non -- `create trigger` echoue s'il existe deja.
   * Sans le `drop ... if exists`, corriger une fonction sur une base en
   * service obligerait a decouper le fichier a la main.
   */
  it("peut etre repasse sur une base deja installee", () => {
    const sql = lire("0003_operations.sql");
    for (const m of sql.matchAll(/create trigger (\w+)/g)) {
      expect(
        sql,
        `le declencheur ${m[1]} doit etre precede de son drop if exists`,
      ).toContain(`drop trigger if exists ${m[1]} on`);
    }
    // Et aucune fonction ne doit etre creee sans `or replace`.
    expect(sql).not.toMatch(/create function /);
  });
});
