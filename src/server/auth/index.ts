import "server-only";
import { configuredAdapterKind } from "../data";
import { demoAuthProvider } from "./demo-provider";
import { createSupabaseAuthProvider } from "./supabase-provider";
import type { AuthProvider } from "./port";

/**
 * Selection du fournisseur d'authentification. Elle suit celle de
 * l'adaptateur de donnees : les deux doivent designer le meme monde, sinon
 * une session signee localement vaudrait acces a une base reelle.
 */
export function getAuthProvider(): AuthProvider {
  if (configuredAdapterKind() === "demo") return demoAuthProvider;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error(
      "DIAPASON_DATA_ADAPTER=supabase requiert NEXT_PUBLIC_SUPABASE_URL et NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.",
    );
  }

  const siteUrl = process.env.DIAPASON_SITE_URL;
  if (!siteUrl) {
    // Sans origine publique, les liens de confirmation et de recuperation
    // renverraient vers une adresse fausse : mieux vaut refuser de demarrer.
    throw new Error(
      "DIAPASON_SITE_URL est requis avec Supabase Auth : il construit les liens de confirmation et de reinitialisation.",
    );
  }

  return createSupabaseAuthProvider({
    url,
    publishableKey: key,
    siteUrl: siteUrl.replace(/\/$/, ""),
  });
}

export type { AuthIdentity, AuthProvider, ResetStyle } from "./port";
