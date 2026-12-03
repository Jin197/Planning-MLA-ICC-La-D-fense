# Donnees personnelles - brouillon a trancher et publier

**Ce document est un brouillon, pas un avis juridique.** Il est ecrit par
quelqu'un qui connait le code, pas le droit. Il fait deux choses :

1. il **inventorie exactement** ce que l'application conserve, verifie dans
   le schema de la base, pour que personne n'ait a le deviner ;
2. il isole les decisions qui **n'appartiennent qu'a l'eglise**, marquees
   **A TRANCHER**.

Une fois les decisions prises, le texte de la derniere section se publie dans
l'application et devient l'information des personnes.

---

## 1. Ce qui est conserve, reellement

### Sur chaque personne qui a un compte

| Donnee | Table | Qui peut la lire |
| --- | --- | --- |
| Nom, prenom | `profiles` | Les membres des communautes partagees |
| Email | `profiles` | Les membres des communautes partagees |
| Mot de passe | *aucune table* | Personne : Supabase Auth le detient, hache |
| Ministere declare, description | `profiles` | Idem |
| Date de creation, confirmation d'email | `profiles` | Idem |

Une precision qui compte : un membre **ne decouvre pas** les autres
communautes auxquelles une personne appartient. La politique de lecture des
profils est limitee aux communautes partagees.

### Sur la participation

| Donnee | Table | Particularite |
| --- | --- | --- |
| Adhesions, roles | `community_memberships` | |
| Competences, postes tenus | `membership_skills` | |
| Disponibilites | `availabilities` | Visibles de l'equipe |
| **Motifs d'indisponibilite** | `availability_reasons` | **Table separee, politique dediee** |
| Affectations, exceptions et leur motif | `assignments` | |
| Messages de discussion | `event_messages` | |
| Lectures de messages | `message_read_cursors` | |
| Journal des actions d'admin | `audit_logs` | Qui a fait quoi, quand |
| Emails envoyes ou en attente | `notifications`, `notification_outbox` | |

**Le motif d'indisponibilite est la donnee la plus sensible de
l'application.** Quelqu'un ecrit *examen medical*, *deuil*, *garde
alternee*. C'est pour cela qu'il vit dans sa propre table, avec sa propre
politique : son auteur et personne d'autre. Un admin voit qu'une personne
n'est pas disponible, **jamais pourquoi**. Des tests le verifient, et
l'etape 5 de [mise-en-production.md](mise-en-production.md) demande de le
constater de ses yeux avec deux comptes reels.

### Ce que l'application ne conserve pas

Ni date de naissance, ni adresse postale, ni telephone, ni photo, ni donnee
bancaire. Le classeur d'origine en contenait davantage : l'import n'en reprend
pas.

### Les visuels de moodboard

Images televersees par les admins, dans un bucket prive, lisibles par les
membres de la communaute. **A TRANCHER** : interdire les photos de personnes
identifiables, ou demander leur accord. Une photo d'equipe est une donnee
personnelle au meme titre qu'un nom.

---

## 2. Les sous-traitants

Une information des personnes doit les nommer. Au terme de
[mise-en-production.md](mise-en-production.md) :

| Qui | Pour quoi | Ou |
| --- | --- | --- |
| Supabase | Base de donnees, authentification, stockage | Region choisie a l'etape 1 : **prendre l'Europe** |
| Vercel | Hebergement de l'application | Reseau mondial |
| Resend | Envoi des emails | Etats-Unis |

**A TRANCHER** : ces trois prestataires sont-ils acceptables pour l'eglise ?
Deux sont americains. Si la reponse est non, il faut changer d'hebergeur et
de fournisseur d'email avant de commencer, pas apres : l'application est
construite derriere des contrats a deux implementations, precisement pour que
ce choix reste ouvert.

---

## 3. Les decisions a prendre

### a. Le responsable

**Tranche le 3 decembre 2026 : l'admin.** C'est l'administrateur de la
communaute qui repond des donnees de son ministere, et c'est coherent avec
le code : lui seul voit les emails et les adhesions, et lui seul peut
supprimer un membre.

Deux precisions restent necessaires avant de publier, et elles ne sont pas
des formalites :

- **Le texte publie doit nommer l'eglise, pas un role.** « L'admin » designe
  qui agit au quotidien ; la personne qui ecrit pour demander la suppression
  de ses donnees doit pouvoir s'adresser a une entite identifiee, avec une
  adresse. Un role sans nom n'est pas une adresse.
- **Il faut une adresse email a laquelle quelqu'un repond vraiment.** Celle
  de l'admin en poste, ou mieux une adresse de fonction qui survit a un
  changement d'admin.

Consequence a noter : **plusieurs admins veut dire plusieurs personnes qui
voient les emails de l'equipe.** Le code le permet deja et protege le dernier
admin d'une suppression accidentelle. Ce n'est pas un defaut, mais cela doit
figurer dans le texte publie : les membres ont le droit de savoir combien de
personnes voient leurs coordonnees.

### b. La base legale

Deux lectures possibles, et elles n'ont pas les memes consequences :

- **L'interet legitime** de l'eglise a organiser son service. Tenable : la
  personne s'est inscrite dans un ministere, le planning est la suite
  normale. Elle garde un droit d'opposition.
- **Le consentement.** Plus clair, mais il se retire, et un consentement
  retire veut dire une suppression a faire.

**A TRANCHER.** Avec une reserve : si l'eglise choisit le consentement, il
doit etre recueilli explicitement a l'inscription, ce que l'application ne
fait pas aujourd'hui. Cela demanderait une case a cocher et sa trace en base.
Dites-le-moi et je l'ajoute.

### c. Les durees de conservation

**A TRANCHER.** Proposition, a valider :

| Donnee | Duree proposee | Pourquoi |
| --- | --- | --- |
| Compte sans adhesion active | 12 mois puis suppression | Un compte oublie n'a pas a rester |
| Disponibilites et affectations | 24 mois | Deux annees liturgiques, utile pour repartir la charge |
| **Motifs d'indisponibilite** | **3 mois apres l'evenement** | Ils n'ont plus aucune utilite ensuite, et ils sont sensibles |
| Messages de discussion | Vie de l'evenement + 12 mois | |
| Journal des actions d'admin | 24 mois | Il protege aussi les admins, en cas de contestation |
| Emails envoyes | 3 mois | |

**Rien de tout cela n'est automatise aujourd'hui.** Aucune tache ne purge
quoi que ce soit. Une fois les durees validees, elles s'ecrivent en SQL et
s'ajoutent a la tache planifiee existante. Comptez une demi-journee. Il ne
faut pas annoncer une duree que le systeme n'applique pas.

### d. La suppression d'un compte

**Etat actuel, a savoir** : il n'existe aucun bouton de suppression de
compte. La cascade, en revanche, est deja en place : `profiles.id` reference
`auth.users` avec `on delete cascade`, donc supprimer la personne dans
Supabase Auth efface son profil, ses disponibilites, ses motifs, ses
messages et ses affectations.

Deux consequences a assumer :

- une suppression est aujourd'hui **une operation manuelle** dans la console
  Supabase, faite par quelqu'un qui y a acces ;
- elle efface aussi **l'historique de ses affectations passees**, qui
  documentait le service rendu.

**A TRANCHER** : suffisant pour commencer, ou faut-il un bouton dans
l'application ? Le bouton est faisable, mais il pose une question que le code
ne peut pas trancher : un admin qui part doit-il emporter l'historique des
plannings qu'il a publies ?

### e. Les droits des personnes

Acces, rectification, effacement, opposition, portabilite. Aujourd'hui :

- **rectification** : chacun modifie son profil lui-meme ;
- **portabilite** : les exports CSV et ICS existent, mais ils sont reserves
  aux admins. Une personne ne peut pas exporter ses seules donnees ;
- **acces et effacement** : manuels, par l'adresse de contact.

**A TRANCHER** : ce fonctionnement manuel est acceptable pour une equipe de
cinquante personnes. Il ne l'est plus a cinq cents.

---

## 4. Brouillon du texte a publier

> A completer aux endroits entre crochets, puis a publier dans
> l'application. Ce texte est ecrit pour etre lu par les membres de l'equipe,
> pas par un juriste : c'est voulu.

---

### Vos donnees dans Diapason

**Qui est responsable.** [Nom de l'eglise], [adresse]. Pour toute question
ou demande : [email de contact].

**Pourquoi nous conservons ces informations.** Pour organiser les plannings
de service : savoir qui tient quel poste, qui est disponible, et prevenir
chacun a temps. Rien d'autre. Aucune donnee n'est vendue, ni utilisee pour
de la publicite, ni transmise a qui que ce soit en dehors des prestataires
techniques listes plus bas.

**Ce que nous conservons.** Votre nom, votre email, le ou les ministeres dans
lesquels vous servez, vos competences, vos disponibilites, vos affectations,
et les messages que vous ecrivez dans les discussions d'evenement.

**Les motifs d'indisponibilite.** Si vous indiquez pourquoi vous n'etes pas
disponible, **ce motif n'est lu par personne d'autre que vous**. Les
responsables voient que vous n'etes pas disponible ; ils ne voient pas le
motif. Ce n'est pas une promesse sur l'honneur : c'est la base de donnees
elle-meme qui refuse de le montrer.

**Qui voit quoi.** Les membres de votre ministere voient votre nom, votre
email et vos disponibilites. Ils ne voient pas les autres ministeres
auxquels vous appartenez. Pendant qu'un planning est en preparation, les
affectations ne sont visibles que des responsables.

**Combien de temps.** [Durees validees a la section 3c].

**Nos prestataires techniques.** Supabase (base de donnees, [region]),
Vercel (hebergement), Resend (envoi des emails).

**Vos droits.** Vous pouvez demander a consulter, corriger ou supprimer vos
donnees, et vous opposer a leur traitement, en ecrivant a
[email de contact]. Vous modifiez vous-meme votre profil depuis
l'application. Vous pouvez aussi saisir la CNIL.

**Si vous nous quittez.** Dites-le-nous : nous supprimons votre compte et
tout ce qui s'y rattache.
