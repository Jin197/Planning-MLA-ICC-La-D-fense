import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Autant de valeurs que de colonnes, dans chaque `insert`.
 *
 * Troisieme faute de la meme famille que celles de plpgsql-portee.test.ts :
 * PostgreSQL ne verifie pas le corps d'une fonction plpgsql a sa creation, et
 * s'arrete a la premiere instruction fautive. Celle-ci -- dix colonnes et
 * neuf valeurs -- se cachait donc DERRIERE la faute de portee de la boucle
 * des postes : elle n'est apparue que le 3 decembre 2026, apres correction de
 * la premiere, au deuxieme essai de creation d'une communaute.
 *
 * C'est la lecon de la journee : corriger une faute de ce type en revele la
 * suivante. Les compter toutes d'un coup, par lecture du texte, est le seul
 * moyen de ne pas les decouvrir une par une en production.
 */

const MIGRATIONS = [
  "0001_schema.sql",
  "0002_rls.sql",
  "0003_operations.sql",
  "0004_storage.sql",
] as const;

const lire = (fichier: string): string =>
  readFileSync(join("supabase", "migrations", fichier), "utf8");

/** Les commentaires contiennent des virgules et des parentheses. */
const sansCommentaires = (sql: string): string =>
  sql.replaceAll(/--[^\n]*/g, "");

/**
 * Decoupe une liste SQL sur ses virgules de premier niveau.
 *
 * Les parentheses, les crochets -- `array['a', 'b']` compte pour UNE valeur,
 * c'est ce qui faisait echouer la premiere version de ce controle -- et les
 * chaines entre apostrophes, avec `''` pour une apostrophe litterale, sont
 * traverses sans etre decoupes.
 */
function elements(liste: string): string[] {
  const out: string[] = [];
  let courant = "";
  let profondeur = 0;
  let i = 0;

  while (i < liste.length) {
    const c = liste[i] as string;

    if (c === "'") {
      courant += c;
      i += 1;
      while (i < liste.length) {
        if (liste[i] === "'") {
          if (liste[i + 1] === "'") {
            courant += "''";
            i += 2;
            continue;
          }
          courant += "'";
          i += 1;
          break;
        }
        courant += liste[i];
        i += 1;
      }
      continue;
    }

    if (c === "(" || c === "[") profondeur += 1;
    else if (c === ")" || c === "]") profondeur -= 1;

    if (c === "," && profondeur === 0) {
      out.push(courant.trim());
      courant = "";
    } else {
      courant += c;
    }
    i += 1;
  }

  if (courant.trim() !== "") out.push(courant.trim());
  return out;
}

/** Fin de la liste ouverte en `depart`, parenthese correspondante exclue. */
function finDeListe(sql: string, depart: number): number {
  let profondeur = 1;
  let i = depart;
  while (i < sql.length && profondeur > 0) {
    const c = sql[i] as string;
    if (c === "'") {
      i += 1;
      while (i < sql.length) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          break;
        }
        i += 1;
      }
    } else if (c === "(" || c === "[") profondeur += 1;
    else if (c === ")" || c === "]") profondeur -= 1;
    i += 1;
  }
  return i - 1;
}

interface Insertion {
  fichier: string;
  ligne: number;
  table: string;
  colonnes: string[];
  valeurs: string[];
}

function insertions(): Insertion[] {
  const trouvees: Insertion[] = [];

  for (const fichier of MIGRATIONS) {
    const sql = sansCommentaires(lire(fichier));
    const motif = /insert into ([\w.]+)\s*\(([^()]*?)\)\s*values\s*\(/gi;

    for (const m of sql.matchAll(motif)) {
      if (m.index === undefined) continue;
      const fin = finDeListe(sql, m.index + (m[0] as string).length);
      trouvees.push({
        fichier,
        ligne: sql.slice(0, m.index).split("\n").length,
        table: m[1] as string,
        colonnes: elements(m[2] as string),
        valeurs: elements(sql.slice(m.index + (m[0] as string).length, fin)),
      });
    }
  }
  return trouvees;
}

describe("arite des insertions SQL", () => {
  it("analyse bien les insertions des migrations", () => {
    // Garde-fou : sans lui, le test suivant passerait en n'analysant rien.
    const toutes = insertions();
    expect(toutes.length).toBeGreaterThanOrEqual(10);
    expect(toutes.some((i) => i.fichier === "0003_operations.sql")).toBe(true);
  });

  it("donne autant de valeurs que de colonnes", () => {
    const problemes = insertions()
      .filter((i) => i.colonnes.length !== i.valeurs.length)
      .map(
        (i) =>
          `${i.fichier}:${i.ligne} insert into ${i.table} : ` +
          `${i.colonnes.length} colonnes pour ${i.valeurs.length} valeurs\n` +
          `      colonnes : ${i.colonnes.join(", ")}\n` +
          `      valeurs  : ${i.valeurs.join(", ")}`,
      );

    expect(
      problemes,
      `PostgreSQL repondrait « INSERT has more target columns than expressions » :\n  ${problemes.join("\n  ")}`,
    ).toEqual([]);
  });

  /*
   * Le decoupage est la seule partie qui puisse se tromper, et il s'est
   * trompe : `array['image/jpeg', 'image/png']` comptait pour trois valeurs.
   */
  it("compte une liste et une chaine comme une seule valeur", () => {
    expect(elements("a, b, c")).toEqual(["a", "b", "c"]);
    expect(elements("a, array['x', 'y', 'z'], b")).toEqual([
      "a",
      "array['x', 'y', 'z']",
      "b",
    ]);
    expect(elements("a, coalesce(b, c), d")).toEqual([
      "a",
      "coalesce(b, c)",
      "d",
    ]);
    // Une apostrophe litterale s'ecrit `''` et ne ferme pas la chaine.
    expect(elements("'Nom de l''evenement', x")).toEqual([
      "'Nom de l''evenement'",
      "x",
    ]);
    expect(elements("'a, b', c")).toEqual(["'a, b'", "c"]);
  });
});
