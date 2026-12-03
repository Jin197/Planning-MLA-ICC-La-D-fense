/**
 * Traduction des erreurs de Supabase Auth.
 *
 * Supabase repond en anglais. Recopier `error.message` dans l'interface,
 * comme le faisait ce fichier avant, affichait a une responsable de
 * ministere des phrases comme « Email address "x@y.fr" is invalid » ou
 * « email rate limit exceeded » : incomprehensibles, et sans indication de
 * ce qu'il faut faire.
 *
 * La correspondance porte sur `error.code`, que le serveur renvoie depuis
 * 2024 et qui ne change pas d'une version a l'autre. Le texte du message,
 * lui, bouge : il ne sert que de repli pour un serveur plus ancien.
 *
 * Regle : aucun message anglais ne doit pouvoir atteindre l'ecran. Un code
 * inconnu donne une phrase francaise generique, suivie du code entre
 * parentheses -- un identifiant, pas de la prose -- pour qu'un signalement
 * reste diagnosticable.
 */

/** Ce que l'application sait d'une erreur d'authentification. */
export interface ErreurAuth {
  code?: string | undefined;
  message: string;
  status?: number | undefined;
}

/**
 * Codes de Supabase Auth, traduits.
 *
 * `email_exists` et `user_already_exists` sont traduits franchement. Quand
 * la confirmation par email est active -- notre cas -- Supabase ne les
 * renvoie pas : il repond un faux succes, pour ne pas reveler l'existence
 * du compte. S'il les renvoie quand meme, c'est qu'il a deja divulgue le
 * fait ; le taire dans notre interface n'ajouterait aucune protection et
 * laisserait la personne sans rien a faire.
 */
const PAR_CODE: Record<string, string> = {
  email_exists:
    "Un compte existe deja avec cette adresse. Connectez-vous, ou demandez un nouveau mot de passe.",
  user_already_exists:
    "Un compte existe deja avec cette adresse. Connectez-vous, ou demandez un nouveau mot de passe.",

  email_address_invalid:
    "Cette adresse email est refusee par le service d'authentification. Verifiez-la, et utilisez de preference une adresse courante (Gmail, Outlook, ou le domaine de l'eglise).",
  validation_failed:
    "Une des informations saisies n'est pas acceptee. Verifiez l'adresse email et le mot de passe.",
  email_address_not_authorized:
    "Cette adresse n'est pas autorisee a recevoir nos emails. Contactez la personne qui administre Diapason.",

  weak_password:
    "Ce mot de passe est trop faible. Choisissez-en un plus long, avec des majuscules, des minuscules et des chiffres.",
  same_password:
    "Ce mot de passe est identique a l'ancien. Choisissez-en un autre.",

  // Le blocage le plus probable en production : le service d'email inclus
  // de Supabase n'envoie que deux ou trois messages par heure. Voir
  // docs/mise-en-production.md, section SMTP.
  over_email_send_rate_limit:
    "Trop d'emails ont ete envoyes depuis Diapason dans la derniere heure. Attendez une heure, puis reessayez. Si cela se reproduit, signalez-le a la personne qui administre Diapason.",
  over_request_rate_limit:
    "Trop de tentatives en peu de temps. Attendez quelques minutes avant de reessayer.",
  over_sms_send_rate_limit:
    "Trop de messages envoyes en peu de temps. Attendez quelques minutes avant de reessayer.",

  signup_disabled:
    "Les inscriptions sont fermees pour le moment. Contactez la personne qui administre Diapason.",
  email_provider_disabled:
    "L'inscription par email est desactivee. Contactez la personne qui administre Diapason.",
  provider_disabled:
    "Ce mode de connexion est desactive. Contactez la personne qui administre Diapason.",

  user_banned: "Ce compte est suspendu. Contactez la personne qui administre Diapason.",
  user_not_found: "Aucun compte ne correspond.",
  invalid_credentials: "Email ou mot de passe incorrect.",
  email_not_confirmed:
    "Cette adresse n'est pas encore confirmee. Ouvrez le lien recu par email.",

  otp_expired: "Ce lien a expire. Demandez-en un nouveau.",
  flow_state_expired: "Ce lien a expire. Demandez-en un nouveau.",
  flow_state_not_found: "Ce lien n'est plus valable. Demandez-en un nouveau.",
  session_expired: "Votre session a expire. Reconnectez-vous.",
  session_not_found: "Votre session a expire. Reconnectez-vous.",
  bad_jwt: "Votre session n'est plus valable. Reconnectez-vous.",
  reauthentication_needed:
    "Pour cette operation, reconnectez-vous d'abord.",

  captcha_failed: "La verification anti-robot a echoue. Rechargez la page et reessayez.",
  request_timeout:
    "Le service d'authentification n'a pas repondu a temps. Reessayez dans un instant.",
  unexpected_failure:
    "Le service d'authentification a rencontre une erreur. Reessayez dans un instant.",
};

/**
 * Repli pour un serveur qui ne renvoie pas de code. Les fragments sont
 * cherches dans le message en minuscules ; l'ordre compte, du plus precis
 * au plus general.
 */
const PAR_MESSAGE: ReadonlyArray<readonly [string, string]> = [
  ["email rate limit exceeded", PAR_CODE.over_email_send_rate_limit as string],
  ["rate limit exceeded", PAR_CODE.over_request_rate_limit as string],
  ["too many requests", PAR_CODE.over_request_rate_limit as string],
  ["is invalid", PAR_CODE.email_address_invalid as string],
  ["already registered", PAR_CODE.email_exists as string],
  ["already been registered", PAR_CODE.email_exists as string],
  ["user already exists", PAR_CODE.email_exists as string],
  ["password should", PAR_CODE.weak_password as string],
  ["password is too weak", PAR_CODE.weak_password as string],
  ["signups not allowed", PAR_CODE.signup_disabled as string],
  ["signup is disabled", PAR_CODE.signup_disabled as string],
  ["email not confirmed", PAR_CODE.email_not_confirmed as string],
  ["invalid login credentials", PAR_CODE.invalid_credentials as string],
  ["expired", PAR_CODE.otp_expired as string],
];

/**
 * Message francais pour une erreur de Supabase Auth.
 *
 * @param erreur ce que Supabase a renvoye
 * @param defaut phrase a utiliser si rien ne correspond
 */
export function messageFrancais(
  erreur: ErreurAuth | null | undefined,
  defaut: string,
): string {
  if (!erreur) return defaut;

  const parCode = erreur.code ? PAR_CODE[erreur.code] : undefined;
  if (parCode) return parCode;

  const brut = (erreur.message ?? "").toLowerCase();
  for (const [fragment, traduction] of PAR_MESSAGE) {
    if (brut.includes(fragment)) return traduction;
  }

  // 429 sans code ni message reconnu : c'est une limitation de debit.
  if (erreur.status === 429) return PAR_CODE.over_request_rate_limit as string;

  // Rien de reconnu. Le code est un identifiant, pas une phrase anglaise :
  // il peut etre montre, et il fait gagner du temps a qui depanne.
  return erreur.code ? `${defaut} (code ${erreur.code})` : defaut;
}
