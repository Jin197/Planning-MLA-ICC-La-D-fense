import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { messageFrancais } from "../../src/server/auth/supabase-messages";

const DEFAUT = "Le compte n'a pas pu etre cree.";

describe("traduction des erreurs de Supabase Auth", () => {
  /*
   * Messages releves tels quels sur le projet hksrxjtxxawfdxfrhbsc le
   * 3 decembre 2026. Ce sont ceux qui s'affichaient en anglais.
   */
  it("traduit les erreurs constatees en vrai", () => {
    expect(
      messageFrancais(
        { code: "over_email_send_rate_limit", message: "email rate limit exceeded", status: 429 },
        DEFAUT,
      ),
    ).toContain("Trop d'emails");

    expect(
      messageFrancais(
        { code: "email_address_invalid", message: 'Email address "a@b.fr" is invalid', status: 400 },
        DEFAUT,
      ),
    ).toContain("refusee par le service");
  });

  it("se rabat sur le texte quand le serveur n'envoie pas de code", () => {
    // Un serveur GoTrue anterieur a 2024 ne renvoie pas `code`.
    expect(
      messageFrancais({ message: "email rate limit exceeded" }, DEFAUT),
    ).toContain("Trop d'emails");
    expect(
      messageFrancais({ message: "User already registered" }, DEFAUT),
    ).toContain("existe deja");
    expect(
      messageFrancais({ message: "Password should be at least 6 characters" }, DEFAUT),
    ).toContain("trop faible");
  });

  it("deduit une limitation de debit du seul statut 429", () => {
    expect(messageFrancais({ message: "", status: 429 }, DEFAUT)).toContain(
      "Trop de tentatives",
    );
  });

  it("garde le code inconnu, mais jamais la phrase anglaise", () => {
    const anglais = "MFA IP address mismatch";
    const rendu = messageFrancais(
      { code: "mfa_ip_address_mismatch", message: anglais },
      DEFAUT,
    );
    expect(rendu).toContain(DEFAUT);
    // Le code est un identifiant : il peut etre montre, il aide a depanner.
    expect(rendu).toContain("mfa_ip_address_mismatch");
    // La phrase anglaise, elle, ne doit nulle part apparaitre.
    expect(rendu).not.toContain(anglais);
  });

  it("rend le defaut quand il n'y a rien a traduire", () => {
    expect(messageFrancais(null, DEFAUT)).toBe(DEFAUT);
    expect(messageFrancais(undefined, DEFAUT)).toBe(DEFAUT);
    expect(messageFrancais({ message: "" }, DEFAUT)).toBe(DEFAUT);
  });

  /*
   * La vraie garantie n'est pas qu'une table soit juste, c'est que personne
   * ne recopie a nouveau `error.message` dans un message d'interface. Le
   * defaut etait exactement celui-la, et il a tenu jusqu'au premier essai
   * contre la vraie base.
   */
  it("le fournisseur ne recopie plus aucun message de Supabase", () => {
    const source = readFileSync(
      join("src", "server", "auth", "supabase-provider.ts"),
      "utf8",
    ).replaceAll(/\/\/[^\n]*/g, "");

    for (const fuite of [/error\??\.message/, /erreur\??\.message/]) {
      expect(
        fuite.test(source),
        "supabase-provider.ts affiche un message anglais de Supabase : passez-le par messageFrancais()",
      ).toBe(false);
    }
    expect(source).toContain("messageFrancais(");
  });
});
