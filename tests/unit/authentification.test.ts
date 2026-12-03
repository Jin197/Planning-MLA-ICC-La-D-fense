import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { glob } from "node:fs/promises";

/**
 * Deux garanties de structure que seule une relecture attentive protegeait.
 *
 * Elles ne verifient pas un comportement mais une forme du code : c'est
 * volontaire. Les deux fautes qu'elles attrapent sont silencieuses — rien ne
 * planterait, et la faille ne se verrait qu'en production.
 */

async function fichiersSource(): Promise<string[]> {
  const trouves: string[] = [];
  for await (const chemin of glob("src/**/*.{ts,tsx}")) {
    trouves.push(chemin as string);
  }
  return trouves;
}

describe("acces a la base en mode service", () => {
  /*
   * `getDataAdapter({ service: true })` utilise la cle secrete et contourne
   * RLS. C'est legitime pour une tache hors requete, qui n'a aucune session
   * dont se reclamer. Ce serait une faille sur un chemin atteignable depuis
   * le navigateur : la requete d'un membre lirait alors toute la base.
   */
  it("n'est demande que par le worker de notifications", async () => {
    const coupables: string[] = [];
    for (const chemin of await fichiersSource()) {
      const contenu = readFileSync(chemin, "utf8");
      if (!contenu.includes("service: true")) continue;
      const normalise = chemin.replace(/\\/g, "/");
      if (normalise !== "src/server/notifications/mailer.ts") {
        coupables.push(normalise);
      }
    }
    expect(
      coupables,
      "Le mode service contourne RLS : il ne doit exister que hors requete.",
    ).toEqual([]);
  });
});

describe("coherence entre authentification et donnees", () => {
  /*
   * Une session signee localement ne doit jamais ouvrir une base reelle, et
   * inversement. Les deux selections lisent donc la meme variable.
   */
  it("les deux selections suivent la meme variable", () => {
    const auth = readFileSync(join("src", "server", "auth", "index.ts"), "utf8");
    const donnees = readFileSync(join("src", "server", "data", "index.ts"), "utf8");

    expect(
      auth.includes("configuredAdapterKind()"),
      "Le fournisseur d'authentification doit suivre l'adaptateur de donnees.",
    ).toBe(true);
    expect(donnees).toContain("DIAPASON_DATA_ADAPTER");
    // Une seule variable decide : aucune seconde variable ne doit pouvoir
    // desynchroniser les deux moities.
    expect(auth).not.toContain("DIAPASON_AUTH_PROVIDER");
  });

  it("le service de comptes ne manipule plus de mot de passe", () => {
    const comptes = readFileSync(
      join("src", "server", "services", "accounts.ts"),
      "utf8",
    );
    for (const interdit of ["hashPassword", "verifyPassword", "account_secrets"]) {
      expect(
        comptes.includes(interdit),
        `Les identifiants appartiennent au fournisseur : « ${interdit} » n'a rien a faire ici.`,
      ).toBe(false);
    }
  });
});
