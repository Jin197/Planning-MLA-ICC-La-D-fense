import { timingSafeEqual } from "node:crypto";
import { processOutbox } from "@/server/notifications/mailer";

/**
 * Declencheur du worker de notifications.
 *
 * L'outbox est transactionnelle : la notification et sa tache d'envoi sont
 * ecrites avec la modification metier. Mais rien ne les traite tant que
 * personne n'appelle le worker. En local c'est `npm run outbox` ; en
 * production c'est cette route, appelee par la tache planifiee declaree dans
 * `vercel.json`.
 *
 * Cette route tourne hors session : le worker contourne RLS avec la cle de
 * service. Elle doit donc etre fermee autrement, par un secret partage.
 * Sans secret configure, elle refuse de travailler — un deploiement ou la
 * variable manque ne doit pas exposer un declencheur ouvert.
 */

export const dynamic = "force-dynamic";
// Le traitement de 50 emails peut depasser les 10 s par defaut.
export const maxDuration = 60;

/** Comparaison a temps constant : un secret ne se compare pas avec `===`. */
function secretValide(fourni: string, attendu: string): boolean {
  const a = Buffer.from(fourni);
  const b = Buffer.from(attendu);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function refus(message: string, status: number): Response {
  return Response.json({ erreur: message }, { status });
}

export async function GET(request: Request): Promise<Response> {
  const attendu = process.env.CRON_SECRET;
  if (!attendu) {
    return refus(
      "CRON_SECRET n'est pas configure : le declencheur reste ferme.",
      503,
    );
  }

  const entete = request.headers.get("authorization") ?? "";
  const fourni = entete.startsWith("Bearer ") ? entete.slice(7) : "";
  if (!fourni || !secretValide(fourni, attendu)) {
    // Message volontairement muet : il ne dit pas si le secret existe.
    return refus("Acces refuse.", 401);
  }

  const rapport = await processOutbox({ limit: 50 });
  // Le rapport est renvoye tel quel : les journaux de la tache planifiee
  // deviennent le seul endroit ou l'on voit si les emails partent vraiment.
  return Response.json(rapport);
}
