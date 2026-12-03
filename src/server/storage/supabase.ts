import "server-only";
import {
  connexionDepuisEnvironnement,
  obtenirClient,
} from "../data/supabase/client";
import type { StoragePort } from "./port";

/**
 * Stockage dans un bucket prive Supabase.
 *
 * Le bucket s'appelle `visuels` et n'est jamais public : aucune URL ne peut
 * etre devinee ni partagee. Les lectures passent par la route applicative,
 * qui verifie l'adhesion, et le bucket porte en plus ses propres politiques
 * (`supabase/migrations/0004_storage.sql`) pour que la base refuse aussi
 * d'elle-meme si l'application se trompait.
 *
 * Le client est construit a partir des cookies de la requete, comme pour les
 * donnees : c'est la session de l'utilisateur qui agit, pas une cle de
 * service.
 */

export const BUCKET_VISUELS = "visuels";

/**
 * Le premier segment du chemin est l'identifiant de communaute, et les
 * politiques du bucket s'appuient dessus. Un chemin qui remonte d'un cran
 * casserait ce cloisonnement : on refuse avant d'ecrire.
 */
function cheminSur(path: string): boolean {
  if (path.startsWith("/") || path.includes("..")) return false;
  return path.split("/").every((segment) => segment.length > 0);
}

export const supabaseStorage: StoragePort = {
  kind: "supabase",

  async write(path, contenu, mimeType) {
    if (!cheminSur(path)) throw new Error("Chemin de stockage refuse.");
    const client = await obtenirClient(connexionDepuisEnvironnement("requete"));
    const { error } = await client.storage
      .from(BUCKET_VISUELS)
      .upload(path, contenu, {
        // Sans type explicite, un televersement binaire serait enregistre en
        // `text/plain`. La route de lecture renvoie de toute facon le type
        // garde en base, mais autant que le bucket dise vrai.
        contentType: mimeType ?? "application/octet-stream",
        // Le chemin porte un identifiant neuf : une collision signalerait un
        // defaut, pas un remplacement. Elle doit echouer, pas ecraser. Le
        // bucket n'a d'ailleurs aucune politique `update`.
        upsert: false,
      });
    if (error) throw new Error(`Televersement refuse : ${error.message}`);
    return path;
  },

  async read(path) {
    if (!cheminSur(path)) return null;
    const client = await obtenirClient(connexionDepuisEnvironnement("requete"));
    const { data, error } = await client.storage
      .from(BUCKET_VISUELS)
      .download(path);
    // Fichier absent ou refuse par les politiques : meme reponse, la route
    // appelante ne distingue pas les deux cas pour l'utilisateur.
    if (error || !data) return null;
    return new Uint8Array(await data.arrayBuffer());
  },

  async remove(path) {
    if (!cheminSur(path)) return;
    const client = await obtenirClient(connexionDepuisEnvironnement("requete"));
    const { error } = await client.storage
      .from(BUCKET_VISUELS)
      .remove([path]);
    if (error) throw new Error(`Suppression refusee : ${error.message}`);
  },
};
