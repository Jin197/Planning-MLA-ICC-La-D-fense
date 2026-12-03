import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CHEMIN_SORTIE,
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
