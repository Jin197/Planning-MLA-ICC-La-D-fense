import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Garde-fous du chemin de deploiement.
 *
 * Trois choses qui ne cassent rien en developpement et qui coutent cher en
 * production : un declencheur ouvert, un stockage qui ne suit pas la base, et
 * une tache planifiee que le plan d'hebergement refuse.
 */

const SECRET = "secret-de-test-assez-long-pour-etre-compare";

describe("route de declenchement du worker", () => {
  const ancien = process.env.CRON_SECRET;

  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    if (ancien === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = ancien;
    vi.restoreAllMocks();
  });

  function appel(entete?: string): Request {
    return new Request("https://exemple.test/api/cron/outbox", {
      headers: entete ? { authorization: entete } : {},
    });
  }

  /*
   * Le worker contourne RLS. Une route qui le declenche sans secret
   * configure serait ouverte a tout le monde : elle doit refuser de
   * travailler, et non travailler sans protection.
   */
  it("refuse de travailler quand aucun secret n'est configure", async () => {
    delete process.env.CRON_SECRET;
    const { GET } = await import("@/app/api/cron/outbox/route");
    const reponse = await GET(appel(`Bearer ${SECRET}`));
    expect(reponse.status).toBe(503);
  });

  it("refuse un secret absent, vide ou faux", async () => {
    process.env.CRON_SECRET = SECRET;
    const { GET } = await import("@/app/api/cron/outbox/route");

    for (const entete of [
      undefined,
      "Bearer ",
      "Bearer mauvais",
      // Meme longueur que le vrai secret : la comparaison ne doit pas se
      // contenter d'un test de taille.
      `Bearer ${"x".repeat(SECRET.length)}`,
      SECRET, // sans le prefixe « Bearer »
    ]) {
      const reponse = await GET(appel(entete));
      expect(reponse.status, `entete : ${String(entete)}`).toBe(401);
    }
  });

  it("ne dit pas, en refusant, si un secret existe", async () => {
    process.env.CRON_SECRET = SECRET;
    const { GET } = await import("@/app/api/cron/outbox/route");
    const corps = (await (await GET(appel("Bearer mauvais"))).json()) as {
      erreur: string;
    };
    expect(corps.erreur).not.toContain(SECRET);
    expect(corps.erreur.toLowerCase()).not.toContain("cron_secret");
  });

  it("appelle le worker et renvoie son rapport avec le bon secret", async () => {
    process.env.CRON_SECRET = SECRET;
    const processOutbox = vi.fn().mockResolvedValue({
      provider: "aucun",
      configured: false,
      considered: 0,
    });
    vi.doMock("@/server/notifications/mailer", () => ({ processOutbox }));

    const { GET } = await import("@/app/api/cron/outbox/route");
    const reponse = await GET(appel(`Bearer ${SECRET}`));

    expect(reponse.status).toBe(200);
    expect(processOutbox).toHaveBeenCalledOnce();
    // Le rapport est renvoye tel quel : les journaux de la tache planifiee
    // sont le seul endroit ou l'on voit si les emails partent vraiment.
    expect(await reponse.json()).toMatchObject({ configured: false });
  });
});

describe("coherence entre stockage et donnees", () => {
  /*
   * Une ligne `event_assets` en base Supabase qui pointerait vers un fichier
   * reste sur un disque local serait une reference morte. Les deux
   * selections lisent donc la meme variable.
   */
  it("la selection du stockage suit celle de l'adaptateur", () => {
    const source = readFileSync(
      join("src", "server", "storage", "index.ts"),
      "utf8",
    );
    expect(source).toContain("configuredAdapterKind()");
    expect(source).not.toContain("DIAPASON_STORAGE");
  });

  /*
   * Le mode `service` contourne RLS. Il ne s'obtient que par
   * `getDataAdapter({ service: true })`, un seul chemin, deja garde par
   * `authentification.test.ts`. Personne ne doit le demander directement.
   */
  it("personne ne demande une connexion de service directement", () => {
    const coupables: string[] = [];
    for (const chemin of [
      join("src", "server", "storage", "supabase.ts"),
      join("src", "server", "data", "index.ts"),
    ]) {
      if (readFileSync(chemin, "utf8").includes('connexionDepuisEnvironnement("service")')) {
        coupables.push(chemin);
      }
    }
    expect(coupables).toEqual([]);
  });
});

describe("tache planifiee de l'hebergeur", () => {
  /*
   * Sur le plan Hobby de Vercel, une expression plus frequente qu'une fois
   * par jour ne tourne pas « un peu moins souvent » : elle fait echouer le
   * deploiement. Le defaut doit donc se deployer partout, et la mise au pas
   * de dix minutes reste une modification volontaire.
   */
  it("la frequence declaree se deploie sur tous les plans", () => {
    const config = JSON.parse(readFileSync("vercel.json", "utf8")) as {
      crons: { path: string; schedule: string }[];
    };
    expect(config.crons).toHaveLength(1);
    const [tache] = config.crons;
    expect(tache?.path).toBe("/api/cron/outbox");
    // « minute heure ... » : les deux premiers champs doivent etre fixes.
    const [minute, heure] = (tache?.schedule ?? "").split(" ");
    expect(minute, "la minute doit etre fixe").toMatch(/^\d+$/);
    expect(heure, "l'heure doit etre fixe").toMatch(/^\d+$/);
  });
});
