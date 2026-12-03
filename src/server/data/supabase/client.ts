import "server-only";
import { cookies } from "next/headers";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Fabrique des clients Supabase, partagee par l'adaptateur de donnees et le
 * stockage des visuels. Les deux ont besoin du meme arbitrage, et il ne doit
 * exister qu'une seule fois.
 *
 *  - `requete` construit le client a partir des cookies de la requete. La
 *    session de l'utilisateur part avec chaque appel, `auth.uid()` est
 *    renseigne, et les politiques RLS s'appliquent. C'est le mode normal.
 *  - `service` utilise la cle secrete et **contourne RLS**. Reserve aux
 *    taches hors requete, ou il n'y a aucun utilisateur dont la session
 *    pourrait parler. Jamais sur un chemin atteignable depuis le navigateur.
 */

export type SupabaseAccessMode = "requete" | "service";

export interface SupabaseConnexion {
  url: string;
  /** Cle publishable, utilisee avec la session de l'utilisateur. */
  publishableKey: string;
  /** Cle secrete. Requise par le mode `service`, jamais exposee autrement. */
  secretKey?: string | undefined;
  mode: SupabaseAccessMode;
}

/**
 * Client lie aux cookies de la requete : la session de l'utilisateur voyage
 * avec chaque appel, et c'est elle qui renseigne `auth.uid()` en base.
 */
export async function clientDeRequete(
  connexion: SupabaseConnexion,
): Promise<SupabaseClient> {
  const store = await cookies();
  return createServerClient(connexion.url, connexion.publishableKey, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (aPoser) => {
        try {
          for (const { name, value, options } of aPoser) {
            store.set(name, value, options as CookieOptions);
          }
        } catch {
          // Rendu d'un composant serveur : les cookies sont en lecture
          // seule. Le rafraichissement aura lieu a la prochaine action.
        }
      },
    },
  });
}

export function clientDeService(
  connexion: SupabaseConnexion,
): SupabaseClient {
  if (!connexion.secretKey) {
    throw new Error(
      "Le mode service requiert SUPABASE_SECRET_KEY. Cette cle contourne RLS : elle ne doit jamais etre exposee au navigateur.",
    );
  }
  return createClient(connexion.url, connexion.secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function obtenirClient(
  connexion: SupabaseConnexion,
): Promise<SupabaseClient> {
  return connexion.mode === "service"
    ? clientDeService(connexion)
    : clientDeRequete(connexion);
}

/**
 * Lit la configuration dans l'environnement. Le message d'erreur nomme les
 * deux variables : c'est la panne la plus probable d'un premier deploiement.
 */
export function connexionDepuisEnvironnement(
  mode: SupabaseAccessMode,
): SupabaseConnexion {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publishableKey) {
    throw new Error(
      "DIAPASON_DATA_ADAPTER=supabase requiert NEXT_PUBLIC_SUPABASE_URL et NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.",
    );
  }
  return {
    url,
    publishableKey,
    secretKey: process.env.SUPABASE_SECRET_KEY,
    mode,
  };
}
