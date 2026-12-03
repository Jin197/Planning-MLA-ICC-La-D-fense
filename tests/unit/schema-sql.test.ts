import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Controles d'ordre sur le schema SQL.
 *
 * Ces defauts ne se voient ni a la relecture, ni au type-check, ni dans les
 * tests qui tournent sur l'adaptateur de demonstration : seulement a
 * l'execution sur un vrai PostgreSQL, et seulement sur la premiere erreur
 * rencontree. Un passage echoue, on corrige, le suivant echoue ailleurs.
 *
 * Celui-ci est arrive pour de vrai le 3 decembre 2026 : `membership_skills`
 * referencait `community_memberships (id, community_id)` alors que la
 * contrainte correspondante etait ajoutee par un `alter table` dix lignes
 * plus bas. PostgreSQL repond 42830, et rien avant l'execution ne le disait.
 */

const SCHEMA = readFileSync(
  join("supabase", "migrations", "0001_schema.sql"),
  "utf8",
);

const ligneDe = (position: number): number =>
  SCHEMA.slice(0, position).split("\n").length;

/** Position de chaque `create table`, dans l'ordre du fichier. */
function creations(): Map<string, number> {
  const trouvees = new Map<string, number>();
  for (const m of SCHEMA.matchAll(/create table (\w+) \(/g)) {
    if (m.index !== undefined) trouvees.set(m[1] as string, m.index);
  }
  return trouvees;
}

const cleDe = (table: string, colonnes: string): string =>
  `${table}(${colonnes
    .split(",")
    .map((c) => c.trim().replaceAll('"', ""))
    .join(",")})`;

/**
 * Position de la premiere declaration de chaque contrainte d'unicite, qu'elle
 * soit en ligne dans le `create table`, une cle primaire, ou un `alter table`.
 */
function uniques(tables: Map<string, number>): Map<string, number> {
  const trouvees = new Map<string, number>();
  const noter = (cle: string, position: number): void => {
    const connue = trouvees.get(cle);
    if (connue === undefined || position < connue) trouvees.set(cle, position);
  };

  for (const [table, debut] of tables) {
    const fin = SCHEMA.indexOf("\n);", debut);
    const corps = SCHEMA.slice(debut, fin === -1 ? undefined : fin);

    for (const m of corps.matchAll(/\bunique \(([^)]+)\)/g)) {
      if (m.index !== undefined) {
        noter(cleDe(table, m[1] as string), debut + m.index);
      }
    }
    for (const m of corps.matchAll(/\bprimary key \(([^)]+)\)/g)) {
      // Une cle primaire composite vaut contrainte d'unicite.
      if (m.index !== undefined) {
        noter(cleDe(table, m[1] as string), debut + m.index);
      }
    }
    // `id uuid primary key` : unicite sur cette seule colonne.
    const colonne = /^\s+(\w+)[^,\n]*\bprimary key\b/m.exec(corps);
    if (colonne) noter(cleDe(table, colonne[1] as string), debut + 1);
  }

  for (const m of SCHEMA.matchAll(/alter table (\w+) add unique \(([^)]+)\)/g)) {
    if (m.index !== undefined) {
      noter(cleDe(m[1] as string, m[2] as string), m.index);
    }
  }
  return trouvees;
}

describe("ordre des contraintes dans le schema", () => {
  /*
   * PostgreSQL exige que la contrainte d'unicite referencee par une cle
   * etrangere existe **au moment** ou la cle est creee. Un `alter table ...
   * add unique` place apres la table qui le reference fait donc echouer la
   * migration, et l'ordre est la seule chose qui distingue les deux cas.
   */
  it("chaque cle etrangere trouve une contrainte deja declaree", () => {
    const tables = creations();
    const contraintes = uniques(tables);
    const problemes: string[] = [];

    for (const m of SCHEMA.matchAll(/references (\w+) \(([^)]+)\)/g)) {
      if (m.index === undefined) continue;
      const cle = cleDe(m[1] as string, m[2] as string);
      const declaree = contraintes.get(cle);

      if (declaree === undefined) {
        problemes.push(
          `ligne ${ligneDe(m.index)} : references ${cle} — aucune contrainte unique correspondante`,
        );
      } else if (declaree > m.index) {
        problemes.push(
          `ligne ${ligneDe(m.index)} : references ${cle} — contrainte declaree ligne ${ligneDe(declaree)}, donc trop tard`,
        );
      }
    }

    expect(
      problemes,
      `PostgreSQL repondrait 42830 :\n  ${problemes.join("\n  ")}`,
    ).toEqual([]);
  });

  /*
   * Une table creee apres avoir ete referencee echoue aussi, pour la meme
   * raison : la cible doit exister. Le schema s'auto-reference par endroits
   * (`events` est cite par `event_sessions`), donc seule la reference a une
   * table creee *plus bas* est un probleme.
   */
  it("chaque table referencee est creee avant de l'etre", () => {
    const tables = creations();
    const problemes: string[] = [];

    for (const m of SCHEMA.matchAll(/references (\w+) /g)) {
      if (m.index === undefined) continue;
      const cible = m[1] as string;
      // `auth.users` vit dans un autre schema, cree par Supabase.
      if (cible === "users") continue;
      const creee = tables.get(cible);
      if (creee === undefined) {
        problemes.push(
          `ligne ${ligneDe(m.index)} : references ${cible}, table jamais creee ici`,
        );
      } else if (creee > m.index) {
        problemes.push(
          `ligne ${ligneDe(m.index)} : references ${cible}, creee seulement ligne ${ligneDe(creee)}`,
        );
      }
    }

    expect(problemes).toEqual([]);
  });

  /*
   * Un index partiel sur une colonne nullable est ce qui permet « au plus un
   * rattachement tout-l'evenement par equipe » : en SQL deux null ne sont pas
   * egaux, donc une contrainte ordinaire ne l'imposerait pas. Si ces index
   * disparaissaient, rien ne planterait -- on pourrait simplement creer deux
   * fois la meme chose.
   */
  /*
   * `service_role` contourne RLS par conception : c'est le role du worker
   * d'emails. Un projet Supabase neuf lui donne ces droits par ses `default
   * privileges` -- mais `drop schema public cascade` les efface, et les
   * tables creees ensuite n'en heritent plus.
   *
   * Constate pour de vrai le 3 decembre 2026 : apres installation, toute
   * lecture avec la cle secrete repondait 42501. Rien ne l'aurait signale
   * avant le premier email qui ne part pas.
   */
  it("rend ses privileges au role de service", () => {
    const rls = readFileSync(
      join("supabase", "migrations", "0002_rls.sql"),
      "utf8",
    );
    expect(rls).toContain("grant all on all tables in schema public to service_role");
    expect(rls).toContain("grant all on all routines in schema public to service_role");

    // Et apres les `revoke`, sinon ils l'annuleraient.
    const dernierRevoke = rls.lastIndexOf("revoke ");
    const grantService = rls.indexOf("to service_role");
    expect(
      grantService,
      "les privileges du role de service doivent etre donnes apres les revoke",
    ).toBeGreaterThan(dernierRevoke);
  });

  it("conserve les index partiels qui portent les regles sur null", () => {
    for (const index of [
      "event_plans_one_per_team_event",
      "event_plans_one_per_team_session",
      "availabilities_one_per_event",
      "availabilities_one_per_session",
      "join_requests_single_pending",
      "assignments_no_active_duplicate",
      "dress_codes_one_common_per_event",
    ]) {
      expect(SCHEMA, `index partiel manquant : ${index}`).toContain(index);
    }
    // Chacun doit porter un `where` : sans lui, ce n'est plus le meme index.
    const partiels = SCHEMA.match(/create unique index \w+\s+on[^;]+where[^;]+;/g);
    expect(partiels?.length ?? 0).toBeGreaterThanOrEqual(7);
  });
});
