import "server-only";
import type { Result } from "@/lib/result";
import type { Id } from "@/domain/types";

/**
 * Contrat d'authentification, sur le modele du contrat de donnees.
 *
 * Deux implementations, une seule active par deploiement :
 *
 *  - `demo` detient les mots de passe dans `account_secrets` et signe un
 *    cookie de session. Elle n'existe que pour la demonstration locale.
 *  - `supabase` delegue a Supabase Auth, qui detient les mots de passe,
 *    envoie les emails de confirmation et de reinitialisation, et emet le
 *    jeton que PostgREST lit pour appliquer les politiques RLS.
 *
 * Le code metier ne connait que ce contrat : il ne sait pas ou vivent les
 * mots de passe, et ne manipule jamais de hachage.
 */

export interface AuthIdentity {
  userId: Id;
  /**
   * Jeton a transmettre a la base pour que `auth.uid()` soit renseigne.
   * `null` en demonstration, ou le magasin local n'applique pas RLS.
   */
  accessToken: string | null;
  emailVerified: boolean;
}

export interface SignUpInput {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  declaredMinistry: string;
  description: string | null;
  onboardingChoice: "responsable" | "membre";
}

export interface SignUpOutcome {
  userId: Id;
  /**
   * Jeton de verification lisible, uniquement quand l'application gere
   * elle-meme la verification. Avec Supabase Auth, le lien part par email et
   * ce champ vaut `null` : rien de secret ne transite par l'interface.
   */
  verificationToken: string | null;
  /** L'email doit etre confirme avant que la connexion soit possible. */
  needsEmailConfirmation: boolean;
}

/**
 * Ce que le fournisseur sait faire de la reinitialisation.
 *
 *  - `jeton` : l'application remet un jeton a coller dans un formulaire.
 *  - `lien`  : le fournisseur envoie un lien qui ouvre une session de
 *    recuperation ; le formulaire ne demande alors que le nouveau mot de
 *    passe.
 *
 * L'interface s'appuie sur cette valeur plutot que sur le nom du
 * fournisseur, pour n'avoir pas a le connaitre.
 */
export type ResetStyle = "jeton" | "lien";

export interface AuthProvider {
  readonly kind: "demo" | "supabase";
  /** Façon dont se fait une reinitialisation de mot de passe. */
  readonly resetStyle: ResetStyle;
  /**
   * `true` quand le fournisseur envoie lui-meme les emails de compte :
   * l'application n'a alors ni jeton a afficher, ni email a mettre en file.
   */
  readonly sendsAccountEmails: boolean;

  /** Identite de la requete courante, ou `null` si personne n'est connecte. */
  currentIdentity(): Promise<AuthIdentity | null>;

  signUp(input: SignUpInput): Promise<Result<SignUpOutcome>>;
  signIn(
    email: string,
    password: string,
  ): Promise<Result<{ userId: Id; emailVerified: boolean }>>;
  signOut(): Promise<void>;

  /**
   * Rend un jeton seulement si `resetStyle` vaut `jeton`. La reponse est
   * volontairement identique que le compte existe ou non.
   */
  requestPasswordReset(email: string): Promise<{ token: string | null }>;

  /**
   * `token` est ignore quand `resetStyle` vaut `lien` : c'est la session de
   * recuperation ouverte par le lien qui designe le compte.
   */
  resetPassword(
    token: string,
    newPassword: string,
  ): Promise<Result<{ userId: Id }>>;

  /** Confirmation par jeton. Sans objet quand le fournisseur gere le lien. */
  confirmEmail(token: string): Promise<Result<{ userId: Id }>>;
}
