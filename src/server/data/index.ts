import "server-only";
import type { DataAdapter } from "./port";
import { demoAdapter } from "./demo/adapter";
import { createSupabaseAdapter } from "./supabase/adapter";
import { connexionDepuisEnvironnement } from "./supabase/client";

/**
 * Selection de l'adaptateur. Les donnees fictives et les comptes reels ne se
 * melangent jamais : un seul adaptateur est actif par deploiement.
 */
export type AdapterKind = "demo" | "supabase";

export function configuredAdapterKind(): AdapterKind {
  return process.env.DIAPASON_DATA_ADAPTER === "supabase" ? "supabase" : "demo";
}

export function isDemoMode(): boolean {
  return configuredAdapterKind() === "demo";
}

export interface AdapterOptions {
  /**
   * Contourne RLS avec la cle secrete. Reserve aux taches hors requete, ou
   * il n'y a aucun utilisateur dont la session pourrait parler : le worker
   * d'emails. Jamais sur un chemin atteignable depuis le navigateur.
   */
  service?: boolean;
}

export function getDataAdapter(options: AdapterOptions = {}): DataAdapter {
  if (configuredAdapterKind() === "demo") return demoAdapter;
  return createSupabaseAdapter(
    connexionDepuisEnvironnement(options.service ? "service" : "requete"),
  );
}

export type { DataAdapter, Tx } from "./port";
