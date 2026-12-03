import "server-only";
import { ConstraintError, VersionConflictError } from "../port";

/**
 * Traduction des erreurs de PostgreSQL vers le contrat de l'adaptateur.
 *
 * L'adaptateur de demonstration leve `ConstraintError(code, message)` ou le
 * code est un nom de contrainte et le message une phrase francaise montrable.
 * Les services s'appuient sur les deux : certains comparent le code, et tous
 * renvoient le message a l'ecran.
 *
 * PostgreSQL, lui, repond autrement, et rien ne le remettait en forme :
 *
 *  - Les fonctions de `0003_operations.sql` levent
 *    `raise exception 'code: message francais'`. PostgREST renvoie cela sous
 *    le code `P0001`, le code metier reste collote devant le message, et
 *    l'ecran affichait « not_authorized: creation reservee a la session
 *    courante ». Un identifiant machine, montre a une responsable de
 *    ministere.
 *
 *  - Une violation d'unicite arrive sous le code `23505`, avec le nom de
 *    l'index PostgreSQL et une phrase anglaise. Les noms ne sont pas ceux de
 *    la demonstration -- `join_requests_single_pending` en base contre
 *    `join_request_single_pending` dans le code -- donc le seul service qui
 *    compare un nom de contrainte ne reconnaissait jamais rien sur Supabase,
 *    et l'ecran affichait « duplicate key value violates unique
 *    constraint ... ».
 *
 * CONTRAINTES ci-dessous est le seul endroit ou les deux nommages se
 * rejoignent. Un test verifie qu'aucune contrainte du schema n'y manque.
 */

interface Correspondance {
  /** Nom cote demonstration : c'est lui que les services comparent. */
  code: string;
  /** Phrase francaise, identique a celle de la demonstration. */
  message: string;
}

/** Clef : le nom que PostgreSQL met dans le message de l'erreur 23505. */
export const CONTRAINTES: Record<string, Correspondance> = {
  profiles_email_key: {
    code: "profiles_email_unique",
    message: "Un compte existe deja avec cet email.",
  },
  community_memberships_community_id_user_id_key: {
    code: "membership_unique",
    message: "Cette personne a deja une adhesion dans cette communaute.",
  },
  join_requests_single_pending: {
    code: "join_request_single_pending",
    message: "Une demande est deja en attente pour cette communaute.",
  },
  availabilities_one_per_session: {
    code: "availability_unique_par_sous_evenement",
    message: "Une reponse existe deja pour ce membre et ce sous-evenement.",
  },
  availabilities_one_per_event: {
    code: "availability_unique_par_evenement",
    message: "Une reponse existe deja pour ce membre sur cet evenement.",
  },
  rehearsal_availabilities_rehearsal_id_membership_id_key: {
    code: "rehearsal_availability_unique",
    message: "Une reponse existe deja pour ce membre et cette repetition.",
  },
  event_plans_one_per_team_session: {
    code: "plan_unique_par_equipe_et_sous_evenement",
    message: "Cette equipe est deja rattachee a ce sous-evenement.",
  },
  event_plans_one_per_team_event: {
    code: "plan_unique_par_equipe_sur_evenement",
    message: "Cette equipe est deja rattachee a tout l'evenement.",
  },
  event_teams_event_id_name_key: {
    code: "event_team_name_unique",
    message: "Une equipe porte deja ce nom dans cet evenement.",
  },
  event_team_members_team_id_membership_id_key: {
    code: "event_team_member_unique",
    message: "Cette personne est deja dans cette equipe.",
  },
  assignments_no_active_duplicate: {
    code: "assignment_no_active_duplicate",
    message: "Cette personne est deja affectee a ce poste.",
  },
  notification_outbox_idempotency_key_key: {
    code: "outbox_idempotency_unique",
    message: "Cette notification logique est deja enregistree.",
  },
  message_read_cursors_event_id_user_id_key: {
    code: "read_cursor_unique",
    message: "Un curseur de lecture existe deja.",
  },
  membership_skills_membership_id_skill_id_key: {
    code: "membership_skill_unique",
    message: "Cette competence est deja associee.",
  },

  // Contraintes qui n'existent qu'en base : la demonstration les fait
  // respecter autrement, mais PostgreSQL peut les refuser, et il faut alors
  // une phrase francaise a montrer.
  communities_slug_key: {
    code: "community_slug_unique",
    message:
      "Une communaute porte deja cette adresse. Changez legerement le nom.",
  },
  skills_community_id_label_key: {
    code: "skill_label_unique",
    message: "Cette competence existe deja dans la communaute.",
  },
  planning_templates_one_per_community: {
    code: "template_unique_par_communaute",
    message: "Cette communaute a deja un modele de planning.",
  },
  dress_codes_one_per_team: {
    code: "dress_code_unique_par_equipe",
    message: "Cette equipe a deja une tenue definie.",
  },
  dress_codes_one_common_per_event: {
    code: "dress_code_unique_commun",
    message: "Cet evenement a deja une tenue commune.",
  },
  event_messages_single_pinned: {
    code: "message_epingle_unique",
    message: "Un message est deja epingle dans cet evenement.",
  },
  availability_reasons_availability_id_key: {
    code: "availability_reason_unique",
    message: "Un motif est deja enregistre pour cette reponse.",
  },
  rehearsal_availability_reasons_rehearsal_availability_id_key: {
    code: "rehearsal_availability_reason_unique",
    message: "Un motif est deja enregistre pour cette reponse.",
  },
  rehearsal_teams_rehearsal_id_team_id_key: {
    code: "rehearsal_team_unique",
    message: "Cette equipe est deja rattachee a cette repetition.",
  },
};

/** Le nom de l'index, qu'une erreur 23505 cite entre guillemets. */
function nomDeContrainte(message: string): string | null {
  const parts = message.split('"');
  return parts.length >= 2 ? (parts[1] as string) : null;
}

/**
 * `raise exception 'code: message'` : le prefixe est un identifiant machine,
 * tout en minuscules et sans espace. Une phrase anglaise de PostgreSQL peut
 * aussi contenir un deux-points -- « invalid input syntax for type uuid: "x" »
 * -- d'ou la verification de la forme.
 */
function decouperCodeEtMessage(
  brut: string,
): { code: string; message: string } | null {
  const i = brut.indexOf(":");
  if (i <= 0) return null;
  const code = brut.slice(0, i);
  if (!/^[a-z][a-z0-9_]*$/.test(code)) return null;
  const message = brut.slice(i + 1).trim();
  return message === "" ? null : { code, message };
}

export interface ErreurPostgres {
  code?: string | undefined;
  message: string;
  details?: string | null | undefined;
  hint?: string | null | undefined;
}

/**
 * Trace serveur. Sans elle, une fonction SQL qui refuse ne laissait aucune
 * trace : le 3 decembre 2026, une erreur de portee plpgsql rendait toute
 * creation de communaute impossible, et le journal du serveur ne montrait
 * qu'une action terminee en 351 ms.
 */
function tracer(error: ErreurPostgres): void {
  console.error(
    "[supabase] refus de la base",
    JSON.stringify({
      code: error.code ?? null,
      message: error.message,
      details: error.details ?? null,
      hint: error.hint ?? null,
    }),
  );
}

export function mapError(error: ErreurPostgres): never {
  tracer(error);

  // Levee explicite par une fonction de 0003_operations.sql.
  if (error.code === "P0001") {
    const decoupe = decouperCodeEtMessage(error.message);
    if (decoupe) {
      if (decoupe.code === "version_conflict") {
        throw new VersionConflictError(decoupe.message);
      }
      throw new ConstraintError(decoupe.code, decoupe.message);
    }
    // Une levee qui ne suit pas la convention, ou une erreur d'execution de
    // plpgsql remontee sous ce code. Le texte brut est deja dans la trace
    // serveur : l'ecran n'a pas besoin de l'anglais de PostgreSQL.
    throw new ConstraintError(
      "db_error",
      "La base de donnees a refuse l'operation.",
    );
  }

  // Violation d'unicite.
  if (error.code === "23505") {
    const nom = nomDeContrainte(error.message);
    const connue = nom ? CONTRAINTES[nom] : undefined;
    if (connue) throw new ConstraintError(connue.code, connue.message);
    // Contrainte inconnue : le nom est un identifiant, il peut etre montre ;
    // la phrase anglaise de PostgreSQL, non.
    throw new ConstraintError(
      nom ?? "unique_violation",
      "Cette valeur existe deja." + (nom ? ` (contrainte ${nom})` : ""),
    );
  }

  // Violation d'une contrainte `check` du schema.
  if (error.code === "23514") {
    const nom = nomDeContrainte(error.message);
    throw new ConstraintError(
      nom ?? "check_violation",
      "Cette valeur n'est pas acceptee par la base." +
        (nom ? ` (contrainte ${nom})` : ""),
    );
  }

  if (error.code === "23503") {
    throw new ConstraintError(
      "foreign_key_violation",
      "Un element reference n'existe pas, ou plus.",
    );
  }

  if (error.code === "23502") {
    throw new ConstraintError(
      "not_null_violation",
      "Une information obligatoire manque.",
    );
  }

  // Echec de serialisation : deux ecritures concurrentes. L'ancien code
  // concluait aussi a un conflit de version des que le message contenait
  // « version » -- ce que contient « conversion », entre autres.
  if (error.code === "40001" || error.code === "40P01") {
    throw new VersionConflictError(
      "Une autre modification a eu lieu en meme temps. Rechargez la page.",
    );
  }

  if (error.code === "42501") {
    throw new ConstraintError(
      "permission_denied",
      "Vous n'avez pas le droit d'effectuer cette operation.",
    );
  }

  throw new ConstraintError(
    error.code ?? "db_error",
    "La base de donnees a refuse l'operation." +
      (error.code ? ` (code ${error.code})` : ""),
  );
}
