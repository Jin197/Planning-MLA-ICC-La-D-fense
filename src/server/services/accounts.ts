import "server-only";
import type { Result } from "@/lib/result";
import type { OnboardingChoice, Profile } from "@/domain/types";
import { getDataAdapter } from "../data";
import { getAuthProvider } from "../auth";

/**
 * Comptes.
 *
 * Les identifiants ne sont plus traites ici : ils appartiennent au
 * fournisseur d'authentification (`src/server/auth`), qui est soit le
 * magasin local de demonstration, soit Supabase Auth. Ce service se limite
 * a ce qui releve de l'application : le profil, et le relais des operations
 * de compte vers le fournisseur actif.
 */

export interface RegisterInput {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  declaredMinistry: string;
  description: string | null;
  onboardingChoice: OnboardingChoice;
}

export interface RegisterOutcome {
  userId: string;
  /**
   * Jeton de verification lisible, uniquement quand l'application gere
   * elle-meme la verification. `null` avec Supabase Auth, qui envoie un
   * lien : rien de secret ne transite alors par l'interface.
   */
  verificationToken: string | null;
  needsEmailConfirmation: boolean;
}

export async function registerAccount(
  input: RegisterInput,
): Promise<Result<RegisterOutcome>> {
  return getAuthProvider().signUp(input);
}

export async function verifyEmail(
  token: string,
): Promise<Result<{ userId: string }>> {
  return getAuthProvider().confirmEmail(token);
}

export async function login(
  email: string,
  password: string,
): Promise<Result<{ userId: string; emailVerified: boolean }>> {
  return getAuthProvider().signIn(email, password);
}

export async function logout(): Promise<void> {
  await getAuthProvider().signOut();
}

export async function requestPasswordReset(
  email: string,
): Promise<{ token: string | null }> {
  return getAuthProvider().requestPasswordReset(email);
}

export async function resetPassword(
  token: string,
  newPassword: string,
): Promise<Result<{ userId: string }>> {
  return getAuthProvider().resetPassword(token, newPassword);
}

export interface ProfileUpdate {
  firstName?: string;
  lastName?: string;
  declaredMinistry?: string;
  description?: string | null;
  /**
   * Modifier le choix d'accueil ne touche pas aux roles deja attribues dans
   * les communautes.
   */
  onboardingChoice?: OnboardingChoice;
}

export async function updateProfile(
  userId: string,
  patch: ProfileUpdate,
): Promise<Profile> {
  const adapter = getDataAdapter();
  return adapter.transaction((tx) => tx.update("profiles", userId, patch));
}
