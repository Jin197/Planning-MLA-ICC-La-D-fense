# Mise en production, pas a pas

Cette procedure part de rien et arrive a une application en ligne. Elle est
ecrite pour etre suivie dans l'ordre : chaque etape suppose la precedente.

Comptez une heure la premiere fois. Le plus long n'est pas technique, c'est
l'etape 0.

> **A lire avant de commencer.** L'etape 7 n'est pas optionnelle. Tant
> qu'elle n'est pas faite, ne faites entrer que des comptes de test : des
> noms, des emails et des motifs d'indisponibilite de personnes reelles ne
> doivent pas entrer dans un systeme qui n'a encore ni information des
> personnes ni duree de conservation.

---

## Etape 0 - Les deux decisions qui ne sont pas techniques

**a. Qui est responsable des donnees ?** L'eglise, nommement. C'est cette
personne ou cette instance qui repond si quelqu'un demande la suppression de
ses donnees. Ce n'est pas une formalite : sans reponse, l'etape 7 n'a pas
d'auteur.

**b. Le plan Vercel.** Il change une chose concrete, et une seule :

| | Hobby (gratuit) | Pro |
| --- | --- | --- |
| Tache planifiee | **une fois par jour** | jusqu'a la minute |
| Consequence | les rappels partent avec du retard | les rappels partent a l'heure |

Le plan Hobby suffit pour demarrer : `.github/workflows/outbox.yml` appelle
la meme route toutes les 15 minutes, gratuitement, ce qui comble l'essentiel
de l'ecart. Voir [planification-outbox.md](planification-outbox.md).

---

## Etape 1 - Creer le projet Supabase

1. Sur [supabase.com](https://supabase.com), creer un projet.
2. **Region : Europe** (Francfort ou Paris). Les donnees sont celles de
   personnes en France ; les heberger en Europe simplifie l'etape 7 au lieu
   de la compliquer.
3. Noter le **mot de passe de la base** au moment ou il s'affiche : il ne
   sera plus montre.

Puis, dans *Project Settings > API keys*, relever trois valeurs :

| Dans Supabase | Variable |
| --- | --- |
| Project URL | `NEXT_PUBLIC_SUPABASE_URL` |
| Cle `publishable` (ou `anon`) | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` |
| Cle `secret` (ou `service_role`) | `SUPABASE_SECRET_KEY` |

**La cle secrete contourne toutes les politiques de securite.** Elle ne va
jamais dans le navigateur, jamais dans un fichier commite, jamais dans un
message. Si elle fuite, il faut la regenerer immediatement.

## Etape 2 - Appliquer les migrations

Dans *SQL Editor*, coller et executer **dans cet ordre**, un fichier a la
fois, en verifiant que chacun finit sans erreur :

| Ordre | Fichier | Ce qu'il installe |
| --- | --- | --- |
| 1 | `supabase/migrations/0001_schema.sql` | Tables, contraintes, index |
| 2 | `supabase/migrations/0002_rls.sql` | Politiques de securite et privileges |
| 3 | `supabase/migrations/0003_operations.sql` | Operations atomiques, declencheurs de creation de profil |
| 4 | `supabase/migrations/0004_storage.sql` | Bucket prive des visuels et ses politiques |

**C'est le premier moment ou ce code rencontre une vraie base.** Tout a ete
relu, rien n'a ete execute. Si une erreur apparait, elle est ici et pas dans
votre installation : notez le message complet, il suffit a corriger.

Verification immediate, dans le SQL Editor :

```sql
-- Doit renvoyer true pour chaque table : aucune table exposee sans RLS.
select tablename, rowsecurity
from pg_tables
where schemaname = 'public'
order by tablename;

-- Les deux declencheurs d'authentification doivent exister.
select tgname from pg_trigger
where tgname like 'diapason_on_auth_user%';
```

Si une seule table affiche `rowsecurity = false`, **arretez-vous** : cette
table serait lisible par n'importe quel visiteur muni de la cle publique,
qui est publique par construction.

## Etape 3 - Configurer l'authentification

Dans *Authentication > URL Configuration* :

- **Site URL** : l'URL de production. Vous ne l'aurez qu'a l'etape 4 : mettez
  d'abord `http://localhost:3000` et revenez la corriger.
- **Redirect URLs** : ajouter les deux, exactement :
  - `<site>/verification-email`
  - `<site>/reinitialiser`

**Sans ces deux URL, les liens recus par email ne menent nulle part.** C'est
la panne la plus frequente d'un premier deploiement, et elle ne se voit qu'au
moment ou quelqu'un clique.

Dans *Authentication > Providers > Email* : laisser **Confirm email** actif.
L'application suppose que l'email est confirme avant la premiere connexion.

### Le SMTP n'est pas optionnel : sans lui, personne ne peut s'inscrire

Constate sur le projet le 3 decembre 2026, et c'est le seul point qui
empeche encore d'ouvrir l'application a de vraies personnes.

Le service d'email **inclus** de Supabase n'envoie que **deux ou trois
messages par heure**, pour tout le projet. Ce n'est pas une gene, c'est un
arret :

- Une fois la limite atteinte, **toute** inscription echoue, et pour
  **toutes** les adresses, pas seulement pour celle qui a declenche la
  limite. Supabase repond `over_email_send_rate_limit` /
  `email rate limit exceeded`, avec un statut 429.
- Il faut attendre une heure. Trois responsables qui s'inscrivent a la suite
  pendant une reunion de preparation suffisent a bloquer la quatrieme.
- Supabase refuse aussi certaines adresses d'emblee, avec
  `email_address_invalid` / `Email address "..." is invalid` : des domaines
  qu'il ne sait pas joindre, ou qu'il juge jetables. Un domaine d'eglise peu
  connu peut en faire partie.

L'application traduit ces deux erreurs en francais
(`src/server/auth/supabase-messages.ts`), donc la personne lit une phrase
comprehensible au lieu de l'anglais de Supabase -- mais elle reste bloquee.
**Aucun code ne peut contourner cela** : c'est un reglage de projet.

Faites donc l'**etape 6 avant d'inviter qui que ce soit**, et verifiez-la en
inscrivant quatre comptes d'affilee. Si le quatrieme passe, le SMTP est bien
branche. S'il echoue avec le message sur les emails, c'est que Supabase
utilise encore son service inclus.

## Etape 4 - Deployer sur Vercel

1. Sur [vercel.com](https://vercel.com), *Add New > Project*, importer
   `Jin197/Planning-MLA-ICC-La-D-fense`.
2. Ne rien changer aux reglages de build : Next.js est detecte.
3. Avant de cliquer *Deploy*, declarer les variables d'environnement :

| Variable | Valeur |
| --- | --- |
| `DIAPASON_DATA_ADAPTER` | `supabase` |
| `NEXT_PUBLIC_SUPABASE_URL` | Etape 1 |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Etape 1 |
| `SUPABASE_SECRET_KEY` | Etape 1 |
| `DIAPASON_SITE_URL` | L'URL de production, **sans barre finale** |
| `DIAPASON_SESSION_SECRET` | Un secret aleatoire |
| `CRON_SECRET` | Un autre secret aleatoire |
| `DIAPASON_DEFAULT_TIMEZONE` | `Europe/Paris` |

Pour generer les deux secrets :

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

`DIAPASON_DATA_ADAPTER=supabase` commande tout le reste : l'adaptateur de
donnees, le fournisseur d'authentification **et** le stockage des visuels
suivent cette seule variable. Elle ne peut pas etre a moitie mise, et trois
tests le verrouillent.

Apres le premier deploiement, revenir a l'**etape 3** corriger la Site URL et
les Redirect URLs avec la vraie adresse, puis **redeployer** pour que
`DIAPASON_SITE_URL` soit prise en compte.

## Etape 5 - Le test qui compte vraiment

Ne testez pas avec un seul compte : un seul compte ne prouve rien sur le
cloisonnement. Il faut **deux comptes**, et ce sont les politiques de
securite que l'on verifie, pas l'interface.

1. **S'inscrire** avec une premiere adresse. Dans Supabase, *Table Editor >
   profiles* : **la ligne doit exister sans que l'application l'ait ecrite.**
   C'est le declencheur de l'etape 2 qui l'a creee. Si elle manque, le
   declencheur n'est pas installe et rien d'autre ne marchera.
2. Confirmer l'email par le lien recu. S'il ne mene nulle part : etape 3.
3. Creer une communaute, un evenement, une equipe, ouvrir la collecte.
4. **S'inscrire avec une seconde adresse**, dans un navigateur prive, et la
   faire adherer comme simple membre.
5. Saisir avec ce second compte une indisponibilite **avec un motif prive**.
6. Revenir au premier compte. Il doit voir l'indisponibilite. **Il ne doit
   pas voir le motif.** Si le motif apparait, arretez tout : la separation
   des motifs prives est la promesse la plus sensible de l'application.
7. Pendant la collecte, le second compte ne doit voir **aucune affectation
   en preparation** des autres.
8. Televerser un visuel de moodboard, puis le relire. Dans Supabase,
   *Storage* : le fichier est dans `visuels`, et le bucket est **prive**.

Puis rejouer les parcours de
[scenarios-utilisation.md](scenarios-utilisation.md).

## Etape 6 - Les emails

1. Creer un compte [Resend](https://resend.com) et **verifier le domaine**
   d'envoi. Sans domaine verifie, les messages partent en indesirables.
2. Dans Vercel, ajouter :

| Variable | Valeur |
| --- | --- |
| `DIAPASON_EMAIL_PROVIDER` | `resend` |
| `RESEND_API_KEY` | La cle Resend |
| `DIAPASON_EMAIL_FROM` | `Diapason <planning@votre-domaine.fr>` |

3. Dans Supabase, *Authentication > SMTP Settings*, brancher le meme
   fournisseur. **C'est le reglage qui debloque les inscriptions**, pour la
   raison detaillee a l'etape 3 ; Resend cote Vercel ne sert qu'aux emails
   que Diapason envoie lui-meme (convocations, rappels), pas a ceux de la
   confirmation de compte. Les deux sont a faire.

   Pour Resend : hote `smtp.resend.com`, port `465`, utilisateur `resend`,
   mot de passe la cle API, et une adresse d'expedition du domaine verifie.
   Puis inscrivez quatre comptes d'affilee : si le quatrieme passe, c'est
   fait.
4. Declencher le worker a la main et lire son rapport :

```bash
curl -H "Authorization: Bearer <CRON_SECRET>" https://<site>/api/cron/outbox
```

`"configured": true` avec un `"accepted"` superieur a zero : les emails
partent. `"configured": false` : la variable `DIAPASON_EMAIL_PROVIDER` n'est
pas lue.

5. Declarer les deux secrets GitHub de
   [planification-outbox.md](planification-outbox.md).

## Etape 7 - Les personnes avant les donnees

A faire **avant** que de vraies personnes entrent leurs donnees. Le brouillon
est pret dans [donnees-personnelles.md](donnees-personnelles.md) : il reste a
trancher ce qui n'appartient qu'a l'eglise, et a publier.

## Etape 8 - Verifier qu'une restauration fonctionne

Une sauvegarde qu'on n'a jamais restauree n'est pas une sauvegarde. Dans
Supabase, les sauvegardes quotidiennes existent sur les plans payants ; sur
le plan gratuit, il faut les faire soi-meme.

Restaurez-en une sur un projet de test, chronometre en main, et notez le
temps. Le jour ou cela servira, c'est cette duree qu'il faudra annoncer.

---

## Ce qui reste su et non resolu

**Les ecritures composees ne sont pas atomiques sur Supabase.** Creer un
evenement ecrit l'evenement, ses sous-evenements, ses equipes, leurs
effectifs, leurs plans et leurs postes. En mode demonstration, tout cela est
une vraie transaction. Sur Supabase, l'API REST n'en offre pas : une coupure
reseau au milieu laisse un evenement a moitie forme, qu'il faut supprimer et
recreer.

Cinq operations seulement sont reellement atomiques, celles qui passent par
les fonctions SQL de `0003_operations.sql` -- et ce sont les plus sensibles :
publication, affectation, reponse de disponibilite.

Ce n'est pas corrige, et ce n'est pas corrige **volontairement** : la
reparation consiste a ecrire du SQL, et aucun SQL ne peut etre eprouve avant
que l'etape 2 ait tourne. Le faire a l'aveugle ajouterait un risque au lieu
d'en retirer un. C'est donc la premiere chose a reprendre **apres** l'etape
5, avec une base sous la main.
