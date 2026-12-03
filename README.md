# Diapason

Planning des ministeres ICC. Premier cas d'usage : le **MLA** (ministere de
louange et d'adoration) de **La Defense**. L'application accueille aussi les
communautes Accueil, Sonorisation, Integration et Autre.

« Diapason » est un **nom provisoire** : l'objet qui met tout le monde au meme
ton. Il est centralise dans `src/lib/brand.ts` et se change en une ligne.

---

## Demarrage rapide

Prerequis : **Node.js 20.9 ou plus** (teste sur 24.16).

```bash
npm install
npm run seed      # installe un jeu de donnees fictif
npm run dev
```

Puis <http://localhost:3000>.

### Comptes de demonstration

Mot de passe commun : `diapason2026`. Ces comptes et ces plannings sont
**fictifs** : aucune identite ni aucun motif du classeur source n'y figure.
Les dates sont calculees a l'installation, autour du dernier dimanche
d'octobre encore a venir : le jeu ne devient jamais perime.

| Email | Role | Ce qu'il permet de voir |
| --- | --- | --- |
| `noa.bertrand@exemple.test` | Admin du MLA | Tout : affectations, publication, demandes, modele, import |
| `ines.valadier@exemple.test` | Second admin du MLA | Protection du dernier admin |
| `elias.marchand@exemple.test` | Membre du MLA | Parcours membre : repondre, confirmer |
| `gaspard.nguema@exemple.test` | Membre de deux ministeres | Conflit inter-ministere, masque |
| `anaelle.rakoto@exemple.test` | Aucune adhesion | Catalogue et demande en attente |

### Parcours conseille

Pour une visite guidee complete, suivez
[docs/scenarios-utilisation.md](docs/scenarios-utilisation.md). En resume :

1. **Admin** : selecteur de communaute → *MLA La Defense (demonstration)* →
   Planning. Trois vues : Agenda, Calendrier, Tableau — calculees sur les
   memes donnees.
2. Ouvrir le **dimanche publie**, onglet **Equipes et postes** →
   « Affecter sur « Guitare » » → cocher **Tous les membres**. Disponibilite,
   competences, conflits et exigence de motif administratif apparaissent.
   L'effectif de l'equipe apparait en tete des candidats.
3. *Soiree speciale anniversaire* (brouillon) : un evenement **sans
   sous-evenement**. Il porte lui-meme son horaire, son equipe couvre toute sa
   duree, et les membres y repondent une seule fois.
4. Onglet **Repetitions** du **dimanche en collecte** : une repetition de
   22 h a 00 h 30 (2 h 30, « se termine le lendemain ») et une sur la nuit du
   changement d'heure.
5. Sur ce meme dimanche : panneau **Avant publication**, avec les
   postes a completer, les reponses manquantes et les affectations non
   confirmees.
6. **Membre** (`elias.marchand`) : l'accueil liste les disponibilites a
   renseigner ; deux interactions suffisent pour repondre.
7. **Import** (admin, menu lateral) : charger
   `PLANNING MLA LA DEFENSE (1).xlsx`. L'analyse lit les cinq feuilles **sans
   rien ecrire**.
8. `/dev/boite-mail` : la file de notifications reste a l'etat
   « enregistre » — aucun fournisseur d'email n'est configure, donc rien n'est
   envoye.

---

## Commandes

| Commande | Effet |
| --- | --- |
| `npm run dev` | Serveur de developpement |
| `npm run build` | Build de production |
| `npm start` | Sert le build |
| `npm run typecheck` | TypeScript strict, sans emission |
| `npm run lint` | ESLint, configuration a plat |
| `npm test` | Tests de domaine et d'integration (Vitest) |
| `npm run test:e2e` | Parcours au navigateur (Playwright) |
| `npm run verify` | `typecheck`, `lint` puis `test` |
| `npm run seed` | Installe les donnees fictives |
| `npm run reset:demo` | Vide la demonstration |
| `npm run outbox` | Traite la file d'emails et imprime un rapport honnete |
| `npm run migrate` | Applique les migrations Supabase, verifie RLS. `-- --plan` n'ecrit rien |
| `npm run build:sql` | Regenere `supabase/installation-complete.sql`, a coller dans le SQL Editor |
| `npm run analyse:classeur` | Analyse un classeur et imprime un resume, sans rien ecrire |

### Etat de la verification

```
npm run verify     288 tests, 16 fichiers         OK
npm run build      compile et type-check          OK
npm run test:e2e   72 parcours, 2 profils         OK
```

Ces trois commandes tournent aussi en integration continue, sur chaque
poussee et chaque demande de fusion : `.github/workflows/verify.yml`.

Les parcours au navigateur utilisent **Microsoft Edge deja installe**
(`channel: "msedge"`), car le CDN de Playwright est inaccessible depuis ce
poste. Sur une machine qui l'atteint :

```bash
npx playwright install chromium
DIAPASON_E2E_CHANNEL="" npm run test:e2e
```

---

## Configuration

Copier `.env.example` vers `.env.local`. Sans aucune variable, l'application
fonctionne en mode demonstration.

| Variable | Defaut | Role |
| --- | --- | --- |
| `DIAPASON_DATA_ADAPTER` | `demo` | `demo` ou `supabase` |
| `DIAPASON_SESSION_SECRET` | — | Signature du cookie de session de la demonstration. **Requis en production** |
| `DIAPASON_SITE_URL` | — | Origine publique. **Requise avec Supabase Auth** : construit les liens de confirmation et de reinitialisation |
| `DIAPASON_DEFAULT_TIMEZONE` | `Europe/Paris` | Fuseau des communautes creees |
| `NEXT_PUBLIC_SUPABASE_URL` | — | Requis si `supabase` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | — | Cle **publishable**, cote navigateur |
| `SUPABASE_SECRET_KEY` | — | Cle **secrete**, strictement cote serveur |
| `DIAPASON_EMAIL_PROVIDER` | `none` | `none` ou `resend` |
| `RESEND_API_KEY`, `DIAPASON_EMAIL_FROM` | — | Requis si `resend` |
| `CRON_SECRET` | — | Protege `/api/cron/outbox`. **Sans lui la route refuse de travailler** |

Deux variables servent aux tests et ne doivent jamais etre positionnees
ailleurs : `DIAPASON_DEMO_FILE` (chemin de l'instantane) et
`DIAPASON_ALLOW_TEST_RESET` (ouvre la route de remise a zero).

Generer un secret de session :

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Note sur le registre npm

`registry.npmjs.org` renvoie 403 depuis ce poste. `.npmrc` pointe donc vers
`registry.yarnpkg.com`, le miroir officiel qui sert les memes paquets.
Supprimez cette ligne si votre reseau atteint npmjs.org directement.

---

## Passer sur Supabase

> **Non verifie.** Les migrations et l'adaptateur sont ecrits mais n'ont
> jamais ete executes : aucun projet Supabase n'etait disponible. Traitez
> cette section comme un resume ; la procedure complete, avec les
> verifications a faire a chaque etape, est dans
> [docs/mise-en-production.md](docs/mise-en-production.md).

1. Creer un projet Supabase, **en Europe**.
2. Appliquer les migrations, dans l'ordre :
   - `0001_schema.sql` — tables, contraintes, index
   - `0002_rls.sql` — RLS et privileges
   - `0003_operations.sql` — operations atomiques, declencheurs de creation
     de profil et de suivi de la confirmation
   - `0004_storage.sql` — bucket prive des visuels et ses politiques
3. Dans **Authentication > URL Configuration**, renseigner l'URL du site et
   ajouter `<site>/verification-email` et `<site>/reinitialiser` aux
   **Redirect URLs**. Sans cela les liens recus par email ne reviennent nulle
   part.
4. Laisser **Confirm email** actif : l'application suppose que l'email est
   confirme avant la premiere connexion.
5. Renseigner les variables Supabase, `DIAPASON_SITE_URL`, puis passer
   `DIAPASON_DATA_ADAPTER=supabase`.
6. Verifier avec **deux** comptes de test : l'inscription doit creer la ligne
   `profiles` toute seule (c'est le declencheur), et un membre ne doit
   pouvoir ni lire un motif qui n'est pas le sien, ni ecrire une affectation.

`DIAPASON_DATA_ADAPTER` commande **trois** selections a la fois : les
donnees, l'authentification et le stockage des visuels. C'est deliberé et
verrouille par des tests — une session signee localement ne doit jamais
ouvrir une base reelle, et une ligne `event_assets` en base ne doit jamais
pointer vers un fichier reste sur un disque local.

Les donnees fictives et les comptes reels ne se melangent jamais : un seul
adaptateur est actif par deploiement.

---

## Emails

L'envoi suit une **outbox transactionnelle**. La modification metier, la
notification dans l'application et la tache d'email sont ecrites dans la meme
transaction ; un worker envoie ensuite.

```bash
npm run outbox
```

Trois etats sont distingues : `enregistre` (rien n'est parti),
`pris_en_charge` (le fournisseur a accepte), `livre` (remise confirmee).
**Sans fournisseur configure, les taches restent `enregistre` et aucune
interface n'affiche « email envoye ».**

En production, declenchez `processOutbox()` par une tache planifiee (toutes
les minutes suffit).

---

## Sauvegarde et restauration

**Mode demonstration** : tout est dans `.data/diapason-demo.json`. Copier le
fichier sauvegarde ; le remplacer restaure. Ce n'est pas une base de
production.

**Mode Supabase** : utiliser les sauvegardes du projet. A eprouver avant tout
usage reel :

1. Faire une restauration sur un projet de test.
2. Verifier que les contraintes et les politiques RLS sont bien revenues.
3. Noter la duree reelle de la procedure.

Aucune declaration de disponibilite de production n'est faite ici.

---

## Deploiement

**Non effectue.** La procedure complete, pas a pas, est dans
[docs/mise-en-production.md](docs/mise-en-production.md) : creation du projet
Supabase, migrations, authentification, Vercel, le test a deux comptes qui
verifie vraiment le cloisonnement, les emails, et l'information des
personnes.

Le code necessaire est en place : `vercel.json` declare la tache planifiee,
`.github/workflows/` porte l'integration continue et un second declencheur
du worker d'emails. Ce qui manque n'est plus du code, ce sont des comptes et
des cles.

Aucune publication publique, aucune migration sur une base de production et
aucun envoi d'email reel n'a ete realise.

---

## Organisation du code

```
src/
  app/                  routes, formulaires, actions serveur
    (auth)/             inscription, connexion, verification, mot de passe
    (app)/              application authentifiee
      c/[communityId]/  planning, evenements, membres, chants, parametres, import
    api/                exports CSV et ICS, deconnexion
  components/ui/        design system
  components/app/       coquille, badges d'etat
  domain/               regles pures, testables sans serveur
  server/
    auth/               session, mots de passe, contexte d'autorisation
    data/               contrat + adaptateurs demo et supabase
    services/           regles metier
    import/             lecture du classeur et import controle
    notifications/      outbox et envoi
supabase/migrations/    schema, RLS, operations atomiques
tests/
  unit/                 domaine
  integration/          services et magasin
  e2e/                  parcours au navigateur
docs/                   architecture, modele, permissions, design, plan
scripts/                graines, worker, analyse de classeur
```

---

## Documentation

| Document | Contenu |
| --- | --- |
| [docs/scenarios-utilisation.md](docs/scenarios-utilisation.md) | **24 scenarios pas a pas** : parcours membre, parcours referent, et verification des garanties |
| [docs/architecture.md](docs/architecture.md) | Couches, adaptateurs, outbox, limites |
| [docs/data-model.md](docs/data-model.md) | Diagramme, dictionnaire, contraintes, concurrence |
| [docs/permissions.md](docs/permissions.md) | Matrice des droits, motifs prives, RLS |
| [docs/design-system.md](docs/design-system.md) | Jetons, contrastes, accessibilite |
| [docs/implementation-plan.md](docs/implementation-plan.md) | Avancement par lot et couverture des criteres |
| [docs/mise-en-production.md](docs/mise-en-production.md) | **La procedure de deploiement, pas a pas**, de rien a une application en ligne |
| [docs/donnees-personnelles.md](docs/donnees-personnelles.md) | Inventaire reel des donnees conservees, decisions a trancher, brouillon a publier |
| [docs/planification-outbox.md](docs/planification-outbox.md) | Comment les emails partent vraiment, et les limites du plan Hobby |
| [docs/audit-pre-deploiement.md](docs/audit-pre-deploiement.md) | **Ce qui bloque un deploiement reel**, et dans quel ordre le lever |

---

## Limites

- Le chemin verifie est l'**adaptateur de demonstration**. L'adaptateur
  Supabase, les migrations et les politiques RLS sont ecrits mais non executes.
- **Aucun email n'a jamais ete envoye** : le fournisseur n'a pas ete exerce.
- Le **temps reel** de la messagerie n'est pas branche. Les messages sont
  persistes et relus a chaque affichage ; les politiques RLS necessaires sont
  ecrites.
- L'import cree des evenements **en brouillon** avec des horaires « a
  definir » : le classeur ne contient pas les horaires exacts des cultes, et
  ils doivent etre saisis avant publication.
- L'import ne cree **aucun compte** : le classeur ne fournit pas les emails.
  Les personnes non rapprochees restent des fiches importees, a lier par un
  admin a un compte verifie.
- Les moodboards se televersent dans l'application, mais ils **ne sont pas
  extraits automatiquement du classeur** : les images y sont signalees, leur
  association a une date reste a confirmer a la main.
- Aucun **audit d'accessibilite outille** n'a ete execute (outillage
  inaccessible depuis ce poste). Contrastes calcules a la main, clavier teste
  au navigateur.
- Aucune **mesure de performance** n'est annoncee : le jeu de donnees,
  l'appareil et les conditions de test n'ont pas ete definis.
- Lot 4 (recurrence, suggestions, PWA) non commence.
- Les **ecritures composees ne sont pas atomiques** sur Supabase : une
  coupure au milieu d'une creation d'evenement laisse un evenement a moitie
  forme. Cinq operations seulement sont reellement atomiques, celles qui
  passent par les fonctions SQL. Non corrige volontairement : la reparation
  est du SQL, et aucun SQL ne peut etre eprouve avant qu'une base existe.
- **Aucune conformite legale n'est declaree.** L'inventaire des donnees et
  les decisions a prendre sont rassembles dans
  [docs/donnees-personnelles.md](docs/donnees-personnelles.md) ; les durees
  de conservation **ne sont appliquees par aucune tache automatique**.

Le classeur source contient des donnees personnelles : il est exclu du
versionnement par `.gitignore`.
