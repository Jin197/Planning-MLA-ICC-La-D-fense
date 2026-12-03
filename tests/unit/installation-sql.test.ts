import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CHEMIN_CORRECTIF,
  CHEMIN_SORTIE,
  construireCorrectif,
  construireSql,
} from "../../scripts/build-installation-sql";

/**
 * `supabase/installation-complete.sql` est genere depuis les quatre
 * migrations. Un fichier genere qui derive de sa source est pire que pas de
 * fichier du tout : il installe un schema perime en ayant l'air de
 * fonctionner, et l'ecart ne se voit qu'au premier utilisateur.
 */
describe("fichier d'installation en un passage", () => {
  it("est synchrone avec supabase/migrations", () => {
    const actuel = readFileSync(CHEMIN_SORTIE, "utf8");
    expect(
      actuel,
      "Les migrations ont change sans que le fichier soit regenere. Lancez `npm run build:sql`.",
    ).toBe(construireSql());
  });

  /*
   * Le script vide le schema public. Le garde-fou qui refuse de le faire sur
   * une base peuplee doit s'executer AVANT le `drop`, sinon il ne garde rien.
   * L'ordre est la seule chose qui rende ce fichier sans danger.
   */
  it("verifie l'absence de donnees avant de vider le schema", () => {
    const sql = readFileSync(CHEMIN_SORTIE, "utf8");
    const garde = sql.indexOf("$garde$");
    const drop = sql.indexOf("drop schema public cascade");
    expect(garde).toBeGreaterThan(-1);
    expect(drop).toBeGreaterThan(-1);
    expect(garde, "Le garde-fou doit preceder le drop.").toBeLessThan(drop);
    // Et il doit vraiment interrompre, pas seulement avertir.
    expect(sql.slice(garde, drop)).toContain("raise exception");
  });

  it("contient les quatre migrations, dans l'ordre", () => {
    const sql = readFileSync(CHEMIN_SORTIE, "utf8");
    const positions = [
      "0001_schema.sql",
      "0002_rls.sql",
      "0003_operations.sql",
      "0004_storage.sql",
    ].map((f) => sql.indexOf(`source : supabase/migrations/${f}`));

    expect(positions.every((p) => p > -1), "une migration manque").toBe(true);
    expect(
      positions.every((p, i) => i === 0 || p > (positions[i - 1] ?? -1)),
      "les migrations ne sont pas dans l'ordre",
    ).toBe(true);
  });

  it("installe les deux declencheurs d'authentification", () => {
    const sql = readFileSync(CHEMIN_SORTIE, "utf8");
    // Sans eux, une inscription ne cree aucun profil : rien ne marche.
    expect(sql).toContain("create trigger diapason_on_auth_user_created");
    expect(sql).toContain("create trigger diapason_on_auth_user_updated");
  });

  it("cree le bucket des visuels en prive", () => {
    const sql = readFileSync(CHEMIN_SORTIE, "utf8");
    const insert = sql.indexOf("insert into storage.buckets");
    expect(insert).toBeGreaterThan(-1);
    // `public` doit etre false a la creation comme a la mise a jour : un
    // bucket public rendrait les visuels lisibles par une URL devinee.
    expect(sql.slice(insert, insert + 600)).toContain("false");
    expect(sql).toContain("set public = false");
  });
});

/**
 * Le correctif, lui, est colle sur une base EN SERVICE, qui contient de
 * vraies donnees. Il n'a donc droit qu'a ce qui se rejoue sans rien
 * detruire.
 */
describe("fichier de correctif", () => {
  it("est synchrone avec supabase/migrations", () => {
    expect(
      readFileSync(CHEMIN_CORRECTIF, "utf8"),
      "0003_operations.sql a change sans que le correctif soit regenere. Lancez `npm run build:sql`.",
    ).toBe(construireCorrectif());
  });

  /*
   * Ce test est la vraie raison d'etre du fichier. Le jour ou quelqu'un
   * ajoutera un `drop table` ou un `delete` dans 0003_operations.sql, le
   * correctif le recopierait sans rien dire -- et il est colle, par
   * construction, sur la base qui porte les donnees.
   */
  it("ne contient rien qui puisse detruire des donnees", () => {
    // Les commentaires parlent de ces mots-la : ils ne s'executent pas.
    const sql = readFileSync(CHEMIN_CORRECTIF, "utf8").replaceAll(
      /--[^\n]*/g,
      "",
    );

    for (const interdit of [
      /\bdrop schema\b/i,
      /\bdrop table\b/i,
      /\btruncate\b/i,
      /\bdelete from\b/i,
      /\bdrop column\b/i,
      /\bdrop type\b/i,
    ]) {
      expect(
        interdit.test(sql),
        `le correctif contient ${interdit} : il est colle sur une base en service`,
      ).toBe(false);
    }
  });

  it("ne cree que des objets remplacables", () => {
    const sql = readFileSync(CHEMIN_CORRECTIF, "utf8");
    // Une fonction sans `or replace`, ou un declencheur sans `drop if
    // exists`, echouerait des le second passage.
    expect(sql).not.toMatch(/create function /);
    for (const m of sql.matchAll(/create trigger (\w+)/g)) {
      expect(sql).toContain(`drop trigger if exists ${m[1]} on`);
    }
  });

  it("verifie lui-meme son effet", () => {
    const sql = readFileSync(CHEMIN_CORRECTIF, "utf8");
    // Sans resultat affiche, rien ne distingue un correctif applique d'un
    // correctif qu'on croit applique. C'est arrive le 3 decembre 2026.
    expect(sql).toContain("tables_lisibles");
    expect(sql).toContain("declencheurs");
  });
});
