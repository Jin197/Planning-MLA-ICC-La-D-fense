# Audit avant deploiement

Etabli le 3 decembre 2026, sur le commit `a802bf9`. Chaque constat est
verifiable : le fichier et la ligne sont cites.

---

## Verdict

**L'application est complete et verifiee en mode demonstration. Elle n'est
pas deployable en l'etat**, parce que le chemin vers une vraie base de
donnees — Supabase — est ecrit mais inacheve : il manque l'authentification
et la transmission du jeton utilisateur, sans quoi aucune donnee ne circule.

Ce n'est pas un detail de configuration. C'est le dernier tiers du travail
technique, et il n'a jamais pu etre exerce faute de projet Supabase.

| | |
| --- | --- |
| Code source | 139 fichiers, 27 800 lignes |
| Tests unitaires et d'integration | 278, tous au vert |
| Tests de navigateur | 72, ordinateur et mobile |
| Build de production | passe |
| Deploiement effectue | **aucun** |
| Migrations executees sur une base | **aucune** |
| Email reel envoye | **aucun** |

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

### 1. Le chemin Supabase n'est pas un chemin fonctionnel — *bloquant*

Quatre manques distincts, du plus grave au moins grave.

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

**b. Aucun jeton utilisateur n'atteint la base.** `getDataAdapter()` accepte
un `accessToken` (`src/server/data/index.ts:20`), mais les ~83 appels des
services l'appellent **sans argument**. Le client Supabase tourne donc avec
la cle publique anonyme, `auth.uid()` vaut `NULL` en base, et les
**29 politiques RLS** de `0002_rls.sql` refusent tout.

Le risque n'est pas seulement que l'application ne marche pas. C'est que
quelqu'un, voyant que rien ne s'affiche, « regle » le probleme en desactivant
RLS — et expose alors toutes les donnees a la cle anonyme, qui est publique
par construction.

**c. Les ecritures ne sont pas atomiques.** `transaction()` est un
passe-plat :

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

**d. Les migrations n'ont jamais ete executees.** Le schema, les politiques
et les fonctions sont ecrits et relus, mais aucune base ne les a jamais
acceptes. Une erreur de syntaxe ou une dependance d'ordre ne se verra qu'au
premier `psql`.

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

1. **Trancher l'authentification.** Deux voies, et c'est la seule vraie
   decision d'architecture qui reste :
   - *adopter Supabase Auth* — c'est ce que le schema et les politiques RLS
     supposent deja, mais il faut reecrire inscription, connexion,
     verification d'email et reinitialisation par-dessus ;
   - *garder l'authentification maison* — ajouter `account_secrets` au schema
     et remplacer les 29 usages de `auth.uid()` par un identifiant transmis
     autrement. Moins de code a jeter, mais on renonce a ce que Supabase
     fait bien.

   Ma recommandation : **Supabase Auth**. Les politiques RLS sont le filet de
   securite de cette application, elles sont ecrites autour de `auth.uid()`,
   et s'en eloigner fragilise ce qui protege les motifs prives.

2. **Transmettre le jeton**, c'est-a-dire passer la session a
   `getDataAdapter()` partout. Mecanique, mais a faire integralement : un
   seul appel oublie, et c'est une lecture anonyme.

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
