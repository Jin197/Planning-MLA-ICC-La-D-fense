import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONTRAINTES, mapError } from "../../src/server/data/supabase/erreurs";
import { ConstraintError, VersionConflictError } from "../../src/server/data/port";

const schema = (): string =>
  readFileSync(join("supabase", "migrations", "0001_schema.sql"), "utf8");

/** PostgreSQL nomme une contrainte de table `<table>_<col1>_<col2>_key`. */
const nomParDefaut = (table: string, colonnes: string[]): string =>
  `${table}_${colonnes.join("_")}_key`.slice(0, 63);

/**
 * Toutes les contraintes d'unicite du schema, sous le nom que PostgreSQL
 * cite dans le message d'une erreur 23505.
 */
function contraintesDuSchema(): string[] {
  const sql = schema();
  const noms: string[] = [];

  for (const m of sql.matchAll(/create unique index (\w+)/g)) {
    noms.push(m[1] as string);
  }

  for (const t of sql.matchAll(/create table (\w+) \(([\s\S]*?)\n\);/g)) {
    const table = t[1] as string;
    const corps = t[2] as string;
    for (const ligne of corps.split("\n")) {
      const nette = ligne.trim();
      if (nette.startsWith("--")) continue;

      // `unique (a, b)` en contrainte de table.
      const groupe = /^unique \(([^)]+)\)/.exec(nette);
      if (groupe) {
        const colonnes = (groupe[1] as string).split(",").map((c) => c.trim());
        // `unique (id, community_id)` n'existe que pour porter une cle
        // etrangere composite : un doublon violerait d'abord la cle
        // primaire, donc cette contrainte-la est injoignable.
        if (colonnes.join(",") === "id,community_id") continue;
        noms.push(nomParDefaut(table, colonnes));
        continue;
      }

      // `colonne type not null unique,` en contrainte de colonne.
      const colonne = /^(\w+)\s+[a-z]/.exec(nette);
      if (colonne && /\bunique\b/.test(nette)) {
        noms.push(nomParDefaut(table, [colonne[1] as string]));
      }
    }
  }
  return noms;
}

/** Noms de contraintes que l'adaptateur de demonstration produit. */
function contraintesDeLaDemonstration(): string[] {
  const source = readFileSync(
    join("src", "server", "data", "demo", "store.ts"),
    "utf8",
  );
  return [...source.matchAll(/unique\(\s*\n\s*"([a-z_0-9]+)"/g)].map(
    (m) => m[1] as string,
  );
}

describe("erreurs de PostgreSQL mises en forme", () => {
  beforeEach(() => {
    // mapError trace sur la sortie d'erreur : c'est voulu, mais pas ici.
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("analyse bien le schema", () => {
    // Garde-fou : sans lui, les deux tests suivants passeraient en
    // n'analysant rien.
    expect(contraintesDuSchema().length).toBeGreaterThanOrEqual(20);
    expect(contraintesDeLaDemonstration().length).toBeGreaterThanOrEqual(14);
  });

  it("couvre toutes les contraintes d'unicite du schema", () => {
    const manquantes = contraintesDuSchema().filter((n) => !CONTRAINTES[n]);
    expect(
      manquantes,
      `Ces contraintes existent en base mais pas dans CONTRAINTES : une violation afficherait la phrase anglaise de PostgreSQL.\n  ${manquantes.join("\n  ")}`,
    ).toEqual([]);
  });

  it("garde les noms sur lesquels les services comparent", () => {
    const codes = new Set(Object.values(CONTRAINTES).map((c) => c.code));
    const perdus = contraintesDeLaDemonstration().filter((n) => !codes.has(n));
    expect(
      perdus,
      `Ces noms viennent de l'adaptateur de demonstration et n'ont pas d'equivalent cote Supabase : un service qui les compare se comporterait differemment selon l'adaptateur.\n  ${perdus.join("\n  ")}`,
    ).toEqual([]);
  });

  /*
   * Le cas qui s'affichait a l'ecran : les fonctions de 0003 levent
   * `raise exception 'code: message'`, et le prefixe restait collote devant
   * la phrase montree a l'utilisatrice.
   */
  it("separe le code metier du message, sur une levee P0001", () => {
    expect(() =>
      mapError({
        code: "P0001",
        message: "not_authorized: creation reservee a la session courante",
      }),
    ).toThrowError(
      expect.objectContaining({
        code: "not_authorized",
        message: "creation reservee a la session courante",
      }),
    );
  });

  it("reconnait un conflit de version leve par une fonction SQL", () => {
    let attrape: unknown;
    try {
      mapError({
        code: "P0001",
        message: "version_conflict: cet evenement a ete modifie entre-temps (version 3)",
      });
    } catch (e) {
      attrape = e;
    }
    expect(attrape).toBeInstanceOf(VersionConflictError);
  });

  it("ne confond plus « conversion » avec un conflit de version", () => {
    // L'ancien code concluait a un conflit de version des que le message
    // contenait « version » : l'utilisatrice lisait « rechargez la page »
    // devant une erreur de conversion de type.
    let attrape: unknown;
    try {
      mapError({
        code: "22P02",
        message: 'invalid input syntax for type uuid: "pas-un-uuid" (conversion)',
      });
    } catch (e) {
      attrape = e;
    }
    expect(attrape).not.toBeInstanceOf(VersionConflictError);
    expect(attrape).toBeInstanceOf(ConstraintError);
  });

  it("traduit une violation d'unicite connue", () => {
    expect(() =>
      mapError({
        code: "23505",
        message:
          'duplicate key value violates unique constraint "join_requests_single_pending"',
      }),
    ).toThrowError(
      expect.objectContaining({
        code: "join_request_single_pending",
        message: "Une demande est deja en attente pour cette communaute.",
      }),
    );
  });

  it("ne laisse aucune phrase anglaise de PostgreSQL atteindre l'ecran", () => {
    const anglais: Array<{ code?: string; message: string }> = [
      { code: "42P01", message: 'relation "communities" does not exist' },
      {
        code: "23505",
        message: 'duplicate key value violates unique constraint "contrainte_inventee"',
      },
      { code: "23503", message: "insert or update violates foreign key constraint" },
      { code: "42501", message: "permission denied for table profiles" },
      { code: "P0001", message: "missing FROM-clause entry for table poste" },
      { code: "40001", message: "could not serialize access due to concurrent update" },
    ];

    for (const brut of anglais) {
      let attrape: unknown;
      try {
        mapError(brut);
      } catch (e) {
        attrape = e;
      }
      const message = (attrape as Error).message;
      // Aucun mot anglais revelateur, et surtout pas le message d'origine.
      expect(message).not.toBe(brut.message);
      for (const mot of [
        "does not exist",
        "duplicate key",
        "violates",
        "permission denied",
        "FROM-clause",
        "serialize",
      ]) {
        expect(message, `« ${mot} » atteint l'ecran pour ${brut.code}`).not.toContain(mot);
      }
    }
  });

  it("trace tout refus de la base sur la sortie d'erreur", () => {
    // Le defaut qui a coute le plus de temps : une fonction SQL refusait, et
    // le journal du serveur ne montrait qu'une action terminee en 351 ms.
    const espion = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      mapError({ code: "P0001", message: "not_authorized: refus" });
    } catch {
      // attendu
    }
    expect(espion).toHaveBeenCalledOnce();
    expect(JSON.stringify(espion.mock.calls[0])).toContain("not_authorized");
  });
});
