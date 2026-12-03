import "server-only";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname, join, normalize, sep } from "node:path";
import { existsSync } from "node:fs";
import type { StoragePort } from "./port";

/**
 * Stockage sur le disque, pour la demonstration locale.
 *
 * Les fichiers vivent sous `.data/assets/`, en dehors de `public/`, donc
 * aucun n'est servi directement par le serveur de fichiers statiques.
 *
 * Ce stockage ne convient pas a un hebergement sans disque persistant : sur
 * Vercel le systeme de fichiers est recree a chaque deploiement, et les
 * visuels seraient perdus. C'est pourquoi le mode Supabase existe.
 */

/**
 * Dossier de stockage. `DIAPASON_ASSETS_DIR` permet aux tests d'ecrire
 * ailleurs que dans le dossier de travail.
 */
function racine(): string {
  return (
    process.env.DIAPASON_ASSETS_DIR ?? join(process.cwd(), ".data", "assets")
  );
}

/**
 * Empeche toute sortie du dossier de stockage : un chemin venant d'une
 * requete ne doit jamais permettre de lire ailleurs sur le disque.
 */
function cheminSur(path: string): string | null {
  const base = racine();
  // `turbopackIgnore` : le chemin est calcule a l'execution, et l'analyse
  // statique tracerait sinon tout le projet comme dependance du build. La
  // verification ci-dessous garantit qu'il reste sous `base`.
  const complet = normalize(join(/* turbopackIgnore: true */ base, path));
  if (complet !== base && !complet.startsWith(base + sep)) return null;
  return complet;
}

/*
 * Les chemins sont calcules a l'execution et confines a `.data/assets/` par
 * `cheminSur`. Les commentaires `turbopackIgnore` evitent que l'analyse
 * statique trace tout le projet comme dependance du build.
 */
export const localStorage: StoragePort = {
  kind: "local",
  async write(path, contenu) {
    const complet = cheminSur(path);
    if (!complet) throw new Error("Chemin de stockage refuse.");
    await mkdir(dirname(complet), { recursive: true });
    await writeFile(/* turbopackIgnore: true */ complet, contenu);
    return path;
  },
  async read(path) {
    const complet = cheminSur(path);
    if (!complet || !existsSync(/* turbopackIgnore: true */ complet)) return null;
    return new Uint8Array(await readFile(/* turbopackIgnore: true */ complet));
  },
  async remove(path) {
    const complet = cheminSur(path);
    if (!complet || !existsSync(/* turbopackIgnore: true */ complet)) return;
    await unlink(/* turbopackIgnore: true */ complet);
  },
};
