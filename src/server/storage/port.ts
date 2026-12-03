import "server-only";

/**
 * Espace de stockage prive des visuels.
 *
 * Deux implementations derriere un meme contrat, comme pour les donnees :
 *  - `local` ecrit sous `.data/assets/`, en dehors de `public/`, donc aucun
 *    fichier n'est servi directement par le serveur de fichiers statiques ;
 *  - `supabase` ecrit dans un bucket prive.
 *
 * Dans les deux cas, un visuel ne s'obtient que par une route qui verifie
 * l'adhesion du demandeur. Le bucket Supabase porte en plus ses propres
 * politiques, pour que la base refuse aussi d'elle-meme.
 */
export interface StoragePort {
  readonly kind: "local" | "supabase";
  /**
   * Ecrit le contenu et renvoie le chemin de stockage. `mimeType` est le type
   * reel detecte par l'appelant, pas celui annonce par le navigateur.
   */
  write(
    path: string,
    contenu: Uint8Array,
    mimeType?: string,
  ): Promise<string>;
  read(path: string): Promise<Uint8Array | null>;
  remove(path: string): Promise<void>;
}
