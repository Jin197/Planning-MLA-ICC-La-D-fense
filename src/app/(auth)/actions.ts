"use server";

import { redirect } from "next/navigation";
import {
  login,
  logout,
  registerAccount,
  requestPasswordReset,
  resetPassword,
  verifyEmail,
} from "@/server/services/accounts";
import { getAuthProvider } from "@/server/auth";
import {
  echec,
  succes,
  texte,
  texteOuNull,
  valeursDe,
  type FormState,
} from "@/lib/form";
import type { OnboardingChoice } from "@/domain/types";

const CHAMPS_INSCRIPTION = [
  "prenom",
  "nom",
  "email",
  "ministere",
  "description",
  "choix",
] as const;

export async function actionInscription(
  _etat: FormState,
  data: FormData,
): Promise<FormState> {
  const valeurs = valeursDe(data, CHAMPS_INSCRIPTION);
  const prenom = texte(data, "prenom");
  const nom = texte(data, "nom");
  const email = texte(data, "email");
  const motDePasse = texte(data, "motDePasse");
  const confirmation = texte(data, "confirmation");
  const choix = texte(data, "choix") as OnboardingChoice;

  const champs: Record<string, string> = {};
  if (prenom === "") champs.prenom = "Indiquez votre prenom.";
  if (nom === "") champs.nom = "Indiquez votre nom.";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) champs.email = "Email invalide.";
  if (motDePasse !== confirmation) {
    champs.confirmation = "Les deux mots de passe ne correspondent pas.";
  }
  if (choix !== "responsable" && choix !== "membre") {
    champs.choix = "Choisissez une reponse.";
  }
  if (Object.keys(champs).length > 0) {
    return echec("Quelques champs doivent etre corriges.", { champs, valeurs });
  }

  const result = await registerAccount({
    firstName: prenom,
    lastName: nom,
    email,
    password: motDePasse,
    declaredMinistry: texte(data, "ministere"),
    description: texteOuNull(data, "description"),
    onboardingChoice: choix,
  });

  if (!result.ok) {
    return echec(result.message, { valeurs });
  }

  /*
   * Le message depend de ce que le fournisseur sait faire, pas de son nom :
   * s'il envoie lui-meme les emails, il n'y a aucun jeton a montrer, et en
   * montrer un serait une fuite.
   */
  const jeton = result.value.verificationToken;
  return succes(
    getAuthProvider().sendsAccountEmails
      ? "Compte cree. Un email de confirmation vient de vous etre envoye : ouvrez le lien qu'il contient."
      : "Compte cree. Aucun fournisseur d'email n'est configure : utilisez le lien de verification ci-dessous.",
    jeton ? { jeton } : undefined,
  );
}

export async function actionConnexion(
  _etat: FormState,
  data: FormData,
): Promise<FormState> {
  const email = texte(data, "email");
  const motDePasse = texte(data, "motDePasse");
  if (email === "" || motDePasse === "") {
    return echec("Renseignez votre email et votre mot de passe.", {
      valeurs: { email },
    });
  }
  const result = await login(email, motDePasse);
  if (!result.ok) {
    return echec(result.message, { valeurs: { email } });
  }
  redirect(result.value.emailVerified ? "/accueil" : "/verification-email");
}

export async function actionDeconnexion(): Promise<void> {
  await logout();
  redirect("/connexion");
}

export async function actionVerification(
  _etat: FormState,
  data: FormData,
): Promise<FormState> {
  const jeton = texte(data, "jeton");
  if (jeton === "") return echec("Collez le jeton recu.");
  const result = await verifyEmail(jeton);
  if (!result.ok) return echec(result.message);
  redirect("/accueil");
}

/** Ce que l'interface doit savoir du fournisseur, sans le nommer. */
export async function traitsAuthentification(): Promise<{
  envoieLesEmails: boolean;
  reinitialisationParLien: boolean;
}> {
  const provider = getAuthProvider();
  return {
    envoieLesEmails: provider.sendsAccountEmails,
    reinitialisationParLien: provider.resetStyle === "lien",
  };
}

export async function actionDemandeReinitialisation(
  _etat: FormState,
  data: FormData,
): Promise<FormState> {
  const email = texte(data, "email");
  if (email === "") return echec("Indiquez votre email.", { valeurs: { email } });
  const { token } = await requestPasswordReset(email);
  // Reponse identique que le compte existe ou non.
  return succes(
    getAuthProvider().sendsAccountEmails
      ? "Si un compte existe pour cet email, un lien de reinitialisation vient d'etre envoye."
      : "Si un compte existe pour cet email, un jeton a ete genere. En demonstration, il est visible dans la boite de developpement.",
    token ? { jeton: token } : undefined,
  );
}

export async function actionReinitialisation(
  _etat: FormState,
  data: FormData,
): Promise<FormState> {
  // Avec un fournisseur qui envoie un lien, c'est la session de
  // recuperation ouverte par ce lien qui designe le compte : il n'y a pas
  // de jeton a saisir.
  const jeton = texte(data, "jeton");
  const motDePasse = texte(data, "motDePasse");
  const confirmation = texte(data, "confirmation");
  if (motDePasse !== confirmation) {
    return echec("Les deux mots de passe ne correspondent pas.", {
      valeurs: { jeton },
    });
  }
  const result = await resetPassword(jeton, motDePasse);
  if (!result.ok) return echec(result.message, { valeurs: { jeton } });
  redirect("/connexion?reinitialise=1");
}
