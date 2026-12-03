import "server-only";
import { cookies } from "next/headers";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { err, ok, type Result } from "@/lib/result";
import type { Id } from "@/domain/types";
import { passwordIssues } from "./password";
import { messageFrancais } from "./supabase-messages";
import type {
  AuthIdentity,
  AuthProvider,
  SignUpInput,
  SignUpOutcome,
} from "./port";

/**
 * Authentification par Supabase Auth.
 *
 * Supabase detient les mots de passe, envoie les emails de confirmation et
 * de reinitialisation, et emet le jeton que PostgREST lit pour renseigner
 * `auth.uid()`. C'est ce jeton qui fait appliquer les politiques RLS : sans
 * lui, la base ne voit personne et refuse tout.
 *
 * La ligne `profiles` n'est pas ecrite ici. Elle est creee en base par le
 * declencheur `diapason_handle_new_user` a partir des metadonnees passees a
 * l'inscription : au moment du `signUp`, aucune session n'existe encore, et
 * une ecriture depuis l'application serait refusee par RLS.
 */

export interface SupabaseAuthOptions {
  url: string;
  publishableKey: string;
  /** Origine publique, pour les liens de confirmation et de recuperation. */
  siteUrl: string;
}

/**
 * Client lie aux cookies de la requete. Supabase y ecrit la session ; dans
 * un composant serveur de rendu l'ecriture est interdite, et c'est sans
 * consequence : seules les actions serveur ouvrent ou ferment une session.
 */
async function clientDeRequete(
  options: SupabaseAuthOptions,
): Promise<SupabaseClient> {
  const store = await cookies();
  return createServerClient(options.url, options.publishableKey, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (aPoser) => {
        try {
          for (const { name, value, options: opts } of aPoser) {
            store.set(name, value, opts as CookieOptions);
          }
        } catch {
          // Rendu d'un composant serveur : la session reste celle du cookie
          // deja present, et sera rafraichie a la prochaine action.
        }
      },
    },
  });
}

export function createSupabaseAuthProvider(
  options: SupabaseAuthOptions,
): AuthProvider {
  return {
    kind: "supabase",
    // Supabase envoie un lien qui ouvre une session de recuperation : il n'y
    // a pas de jeton a recopier dans un formulaire.
    resetStyle: "lien",
    sendsAccountEmails: true,

    async currentIdentity(): Promise<AuthIdentity | null> {
      const client = await clientDeRequete(options);
      // `getUser` revalide le jeton aupres du serveur d'authentification.
      // `getSession` seul se contenterait de faire confiance au cookie.
      const { data: utilisateur, error } = await client.auth.getUser();
      if (error || !utilisateur.user) return null;

      const { data: session } = await client.auth.getSession();
      return {
        userId: utilisateur.user.id,
        accessToken: session.session?.access_token ?? null,
        emailVerified: utilisateur.user.email_confirmed_at !== null,
      };
    },

    async signUp(input: SignUpInput): Promise<Result<SignUpOutcome>> {
      const issues = passwordIssues(input.password);
      if (issues.length > 0) {
        return err("mot_de_passe_faible", issues.join(" "));
      }

      const client = await clientDeRequete(options);
      const { data, error } = await client.auth.signUp({
        email: input.email.trim().toLowerCase(),
        password: input.password,
        options: {
          emailRedirectTo: `${options.siteUrl}/verification-email`,
          // Le declencheur en base lit ces metadonnees pour creer le profil.
          data: {
            first_name: input.firstName.trim(),
            last_name: input.lastName.trim(),
            declared_ministry: input.declaredMinistry.trim(),
            description: input.description?.trim() || null,
            onboarding_choice: input.onboardingChoice,
          },
        },
      });

      if (error) {
        // Supabase repond en anglais. Traduit ici : sans cela l'interface
        // affichait « Email address "..." is invalid » ou « email rate limit
        // exceeded » a une responsable de ministere.
        return err(
          "inscription_refusee",
          messageFrancais(error, "Le compte n'a pas pu etre cree."),
        );
      }
      if (!data.user) {
        return err("inscription_refusee", "Le compte n'a pas pu etre cree.");
      }

      return ok({
        userId: data.user.id,
        // Le lien part par email : aucun jeton ne transite par l'interface.
        verificationToken: null,
        needsEmailConfirmation: data.user.email_confirmed_at === null,
      });
    },

    async signIn(
      email: string,
      password: string,
    ): Promise<Result<{ userId: Id; emailVerified: boolean }>> {
      const client = await clientDeRequete(options);
      const { data, error } = await client.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      });

      if (error || !data.user) {
        // Message identique quel que soit le motif : ni l'existence du
        // compte ni l'etat de sa confirmation ne doivent se deduire d'ici.
        return err("identifiants_invalides", "Email ou mot de passe incorrect.");
      }

      return ok({
        userId: data.user.id,
        emailVerified: data.user.email_confirmed_at !== null,
      });
    },

    async signOut(): Promise<void> {
      const client = await clientDeRequete(options);
      await client.auth.signOut();
    },

    async requestPasswordReset(email: string): Promise<{ token: string | null }> {
      const client = await clientDeRequete(options);
      await client.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
        redirectTo: `${options.siteUrl}/reinitialiser`,
      });
      // Aucun jeton ne revient a l'application : Supabase envoie le lien, et
      // la reponse est la meme que le compte existe ou non.
      return { token: null };
    },

    async resetPassword(
      _token: string,
      newPassword: string,
    ): Promise<Result<{ userId: Id }>> {
      const issues = passwordIssues(newPassword);
      if (issues.length > 0) {
        return err("mot_de_passe_faible", issues.join(" "));
      }

      const client = await clientDeRequete(options);
      // Le lien de recuperation a ouvert une session : c'est elle qui
      // designe le compte, pas un jeton recopie a la main.
      const { data: utilisateur } = await client.auth.getUser();
      if (!utilisateur.user) {
        return err(
          "lien_expire",
          "Ce lien de reinitialisation a expire. Demandez-en un nouveau.",
        );
      }

      const { data, error } = await client.auth.updateUser({
        password: newPassword,
      });
      if (error || !data.user) {
        return err(
          "reinitialisation_refusee",
          messageFrancais(error, "Le mot de passe n'a pas pu etre change."),
        );
      }
      return ok({ userId: data.user.id });
    },

    async confirmEmail(): Promise<Result<{ userId: Id }>> {
      // Supabase confirme par son propre lien ; l'application n'a pas de
      // jeton a traiter.
      return err(
        "confirmation_par_lien",
        "La confirmation se fait par le lien recu par email.",
      );
    },
  };
}
