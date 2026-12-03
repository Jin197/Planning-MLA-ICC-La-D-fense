import "server-only";
import { configuredAdapterKind } from "../data";
import { localStorage } from "./local";
import { supabaseStorage } from "./supabase";
import type { StoragePort } from "./port";

/**
 * Selection du stockage. Elle suit celle de l'adaptateur de donnees, pour la
 * meme raison que l'authentification : une ligne `event_assets` en base
 * Supabase qui pointerait vers un fichier reste sur un disque local serait
 * une reference morte.
 */
export function getStorage(): StoragePort {
  return configuredAdapterKind() === "supabase"
    ? supabaseStorage
    : localStorage;
}

export type { StoragePort } from "./port";
