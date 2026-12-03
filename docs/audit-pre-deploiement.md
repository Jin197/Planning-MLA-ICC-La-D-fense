# Audit avant deploiement

Etabli le 3 decembre 2026, sur le commit `a802bf9`. Chaque constat est
verifiable : le fichier et la ligne sont cites.

> **Mis a jour le 3 decembre 2026.** Supabase Auth a depuis ete adopte. Les
> deux manques les plus graves du point 1 — l'absence d'authentification et
> l'absence de jeton — sont leves. Les constats correspondants sont
> conserves, barres, pour garder la trace de ce qui a ete corrige. Ce qui
> reste ouvert est signale **Toujours ouvert**.

---

## Verdict

**L'application est complete et verifiee en mode demonstration. Elle reste
non deployable**, mais pour moins de raisons qu'au moment de l'audit
initial.

Le chemin Supabase etait inacheve sur deux points structurels :
l'authentification et la transmission du jeton utilisateur. **Les deux sont
desormais ecrits** : Supabase Auth est adopte derriere un contrat a deux
implementations, et le client de donnees est construit a partir des cookies
de la requete, ce qui renseigne `auth.uid()` et fait appliquer RLS.

Ce qui demeure n'est plus un trou d'architecture mais une liste
d'operations : executer les migrations, eprouver le tout contre un vrai
projet, brancher l'envoi d'emails, heberger, et encadrer les donnees
personnelles.

| | |
| --- | --- |
| Code source | 139 fichiers, 27 800 lignes |
| Tests unitaires et d'integration | 278, tous au vert |
| Tests de navigateur | 72, ordinateur et mobile |
| Build de production | passe |
| Deploiement effectue | **aucun** |
| Migrations executees sur une base | **aucune** |
| Email reel envoye | **aucun** |

*Chiffres de l'audit initial. Apres l'adoption de Supabase Auth : 281 tests
unitaires et d'integration, 72 tests de navigateur, build de production
toujours au vert.*

---

## Ce qui est fait

Le detail par lot est dans [implementation-plan.md](implementation-plan.md).
En resume, les quatre blocs fonctionnels attendus sont la :

- **Comptes et communautes** — inscription, verification d'email,
  reinitialisation, adhesions, roles, protection du dernier admin.
- **Planning** — evenements librement nommes, sous-evenements facultatifs,
  equipes creees dans l'evenement, postes retenus equipe par equipe,
  disponibilites par occurrence, affectations avec exceptions tracees,
  positionnement par le membre, publication sous controles.
- **Collaboration** — discussion persistante, notifications, outbox
  transactionnelle, rappels.
- **Contenus** — chants, dress-code, moodboards, import du classeur reel,
  exports imprimable / CSV / ICS, duplication.

Deux points de qualite meritent d'etre signales, parce qu'ils tiennent
rarement jusqu'au bout d'un projet :

- les **contrastes** ne sont pas declares mais recalcules depuis la feuille
  de style par 27 controles automatiques ;
- l'**import** a ete exerce contre le classeur reel : 5 feuilles,
  57 personnes, 1 154 affectations, 298 anomalies signalees plutot que
  silencieusement corrigees.

---

## Ce qui bloque

### 1. Le chemin Supabase n'est pas un chemin fonctionnel — *partiellement leve*

Quatre manques distincts, du plus grave au moins grave. Les deux premiers
sont corriges.

**a. ~~Il n'y a pas d'authentification.~~ — corrige.**

Supabase Auth est adopte. L'authentification passe par un contrat,
`AuthProvider` (`src/server/auth/port.ts`), implemente deux fois : le
magasin local pour la demonstration, Supabase Auth pour le reste. La
selection suit celle de l'adaptateur de donnees, pour qu'une session signee
localement ne puisse jamais ouvrir une base reelle.

Le profil est cree en base par le declencheur
`diapason_handle_new_user` a partir des metadonnees passees a l'inscription :
au moment du `signUp` aucune session n'existe, et une ecriture depuis
l'application serait refusee par RLS.

*Constat initial, conserve :*

**a. Il n'y a pas d'authentification.** La table `account_secrets`, qui
porte les mots de passe en mode demonstration, n'existe pas dans le schema
Supabase — c'est assume et ecrit noir sur blanc :

> « Les identifiants d'authentification ne sont pas stockes ici : avec cet
> adaptateur, Supabase Auth detient les mots de passe. »
> — `supabase/migrations/0001_schema.sql:7`

Sauf que Supabase Auth n'est pas branche. `@supabase/ssr` est bien installe
en dependance, mais **jamais importe** nulle part dans `src/`. Le commentaire
de `src/server/auth/session.ts:7` annonce un chemin qui n'existe pas. En
l'etat, en mode Supabase, personne ne peut creer de compte ni se connecter.

**b. ~~Aucun jeton utilisateur n'atteint la base.~~ — corrige.**

Le client Supabase est desormais construit au moment de l'appel, a partir
des cookies de la requete (`src/server/data/supabase/adapter.ts`). La
session voyage donc jusqu'a PostgREST, `auth.uid()` est renseigne, et les
29 politiques RLS s'appliquent. Les ~83 appels de `getDataAdapter()` n'ont
pas eu a changer : la fonction reste synchrone et sans argument.

Un second mode, `service`, contourne RLS avec la cle secrete pour le worker
d'emails, qui tourne hors requete. Un test de structure verifie qu'aucun
autre fichier ne le demande.

*Constat initial, conserve :*

**b. Aucun jeton utilisateur n'atteint la base.** `getDataAdapter()` acceptait
un `accessToken` (`src/server/data/index.ts:20`), mais les ~83 appels des
services l'appellent **sans argument**. Le client Supabase tourne donc avec
la cle publique anonyme, `auth.uid()` vaut `NULL` en base, et les
**29 politiques RLS** de `0002_rls.sql` refusent tout.

Le risque n'est pas seulement que l'application ne marche pas. C'est que
quelqu'un, voyant que rien ne s'affiche, « regle » le probleme en desactivant
RLS — et expose alors toutes les donnees a la cle anonyme, qui est publique
par construction.

**c. Les ecritures ne sont pas atomiques. — Toujours ouvert.**
`transaction()` reste un passe-plat :

```ts
async transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  // Voir la note d'en-tete : l'atomicite reelle passe par `rpc`.
  return fn(tx);
}
```
— `src/server/data/supabase/adapter.ts:225`

**58 ecritures multi-instructions** des services passent par la. En mode
demonstration elles sont reellement transactionnelles ; sur Supabase, une
erreur au milieu laisse la moitie du travail en base. Creer un evenement
ecrit l'evenement, ses sous-evenements, ses equipes, leurs effectifs, leurs
plans et leurs postes : une coupure au milieu laisse un evenement a moitie
forme. Seules **5 operations** sont reellement atomiques, celles qui passent
par les fonctions SQL de `0003_operations.sql`.

**d. Les migrations n'ont jamais ete executees. — Toujours ouvert.** Le
schema, les politiques, les fonctions et desormais les deux declencheurs
d'authentification sont ecrits et relus, mais aucune base ne les a jamais
acceptes. Une erreur de syntaxe ou une dependance d'ordre ne se verra qu'au
premier `psql`. C'est maintenant la premiere chose a faire.

### 2. Aucun email ne part — *bloquant pour l'usage reel*

L'outbox transactionnelle fonctionne et est testee : la notification et la
tache d'envoi sont ecrites avec la modification metier. Mais :

- le fournisseur (Resend) est ecrit derriere une interface et **jamais
  exerce** — aucune cle, aucun envoi, aucun rebond observe ;
- **rien ne declenche le worker** : `npm run outbox` est manuel. En
  production il faut une tache planifiee, qui n'existe pas.

Concretement : un admin ouvre la collecte, les membres ne recoivent rien.
C'est le mecanisme central de l'application.

### 3. Aucun hebergement, aucune integration continue — *bloquant*

Pas de `vercel.json`, pas de `Dockerfile`, **pas de `.github/workflows`**.
Les 350 tests ne tournent que sur cette machine, a la main. Rien ne garantit
qu'une modification future ne casse pas ce qui marche aujourd'hui.

### 4. Donnees personnelles : rien n'est cadre — *bloquant juridiquement*

L'application va contenir les noms, emails et **motifs d'indisponibilite** de
personnes reelles. Les motifs sont techniquement bien proteges — table
separee, politique RLS dediee, verifie par les tests. Mais il manque tout le
cadre :

- aucune information des personnes, aucune politique de confidentialite ;
- aucune duree de conservation definie, aucune procedure de suppression de
  compte ;
- aucune base legale ecrite pour le traitement.

Ce n'est pas du code, et je ne peux pas le trancher a votre place : cela
releve d'une decision de l'eglise. Mais cela doit exister **avant** que de
vraies personnes y entrent leurs donnees.

---

## Ce qui ne bloque pas, mais qui compte

| Point | Etat | Consequence |
| --- | --- | --- |
| Visuels de moodboard | Disque local `.data/assets` | Perdus a chaque redeploiement ; le bucket Supabase prive n'est pas branche |
| `SUPABASE_SECRET_KEY` | Declaree dans `.env.example`, **jamais lue** | Le worker d'emails en aura besoin pour contourner RLS |
| `npm run lint` | **Cassé** — `next lint` n'existe plus, aucune config ESLint | `npm run verify` ne verifie donc que les types et les tests |
| Discussion en temps reel | Non branchee | Il faut recharger pour voir un nouveau message |
| Accessibilite | Contrastes testes, **pas d'audit outille** | Ni axe ni Lighthouse n'ont tourne |
| Sauvegarde / restauration | Procedure ecrite, **jamais eprouvee** | On ne sait pas combien de temps prend une restauration |
| Lot 4 | Non commence | Recurrence, suggestions de repartition, PWA, abonnement ICS |

---

## Ordre de marche propose

Les quatre premieres etapes sont sequentielles : chacune conditionne la
suivante.

1. ~~**Trancher l'authentification.**~~ **Fait** : Supabase Auth, derriere un
   contrat a deux implementations.

2. ~~**Transmettre le jeton.**~~ **Fait** : le client est construit a partir
   des cookies de la requete.

3. **Rendre les ecritures atomiques.** Soit en portant les ecritures
   composites en fonctions SQL comme les cinq existantes, soit en acceptant
   explicitement le risque, ecrit quelque part, pour les ecritures ou il est
   tolerable. Ne pas laisser la question sans reponse.

4. **Executer les migrations** sur un projet de test et **rejouer les
   scenarios de `scenarios-utilisation.md` avec deux comptes**. C'est la que
   se verra si RLS protege vraiment : un membre ne doit lire ni le motif d'un
   autre, ni une affectation non publiee.

Ensuite, en parallele :

5. Brancher Resend, envoyer un premier email reel, planifier le worker.
6. Mettre en place l'integration continue, puis deployer.
7. Ecrire l'information des personnes et la politique de conservation.
8. Eprouver une restauration de sauvegarde, chronometre en main.

---

## Ce que je n'ai pas pu verifier

Par honnetete, voici ce sur quoi cet audit ne dit rien :

- **Le comportement reel sur Supabase.** Tout ce qui precede est une lecture
  du code, pas une observation. Les migrations peuvent contenir des erreurs
  que seul un `psql` revelera.
- **La tenue en charge.** Aucune mesure, aucun jeu de donnees volumineux.
  Le classeur reel represente 57 personnes ; rien ne dit comment l'interface
  se comporte a 500.
- **L'accessibilite au-dela des contrastes.** Les parcours ont ete verifies
  au clavier dans les tests de navigateur, mais aucun lecteur d'ecran reel
  n'a ete utilise.
- **La securite applicative.** Le verrouillage de compte apres echecs existe
  (`src/server/services/accounts.ts:126`), les actions serveur de Next
  protegent du CSRF, mais aucune revue de securite dediee n'a eu lieu.
