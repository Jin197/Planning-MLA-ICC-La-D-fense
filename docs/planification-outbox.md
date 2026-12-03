# Declencher l'envoi des emails

L'outbox est transactionnelle : la notification et sa tache d'envoi sont
ecrites en meme temps que la modification metier. Mais **rien ne les traite
tant que personne n'appelle le worker**. Sans declencheur, l'application
enregistre des emails que personne ne recoit jamais.

Le worker s'appelle de trois facons. Elles sont cumulables : le traitement
est idempotent, deux appels simultanes ne doublent pas un envoi.

| | Comment | Quand l'utiliser |
| --- | --- | --- |
| A la main | `npm run outbox` | Developpement, verification |
| Tache Vercel | `vercel.json` | Toujours : c'est le filet de securite |
| Appel externe | GitHub Actions | Des que la reactivite compte |

## 1. La tache planifiee Vercel

Elle est declaree dans `vercel.json` et appelle `GET /api/cron/outbox`.
Vercel envoie lui-meme l'entete `Authorization: Bearer $CRON_SECRET`, a
condition que la variable `CRON_SECRET` existe dans le projet.

**La frequence depend du plan, et ce n'est pas un detail :**

- **Hobby** — une seule execution par jour, et l'heure exacte n'est pas
  garantie : Vercel declenche quelque part dans l'heure demandee. Une
  expression plus frequente **fait echouer le deploiement**, elle n'est pas
  silencieusement ignoree.
- **Pro** — jusqu'a la minute.

`vercel.json` porte donc `0 7 * * *`, qui se deploie sur tous les plans. Sur
un plan Pro, remplacer par `*/10 * * * *`.

Consequence a connaitre sur Hobby : un rappel prevu pour mardi 18 h part au
prochain passage du worker, donc potentiellement mercredi matin. Pour une
collecte de disponibilites ouverte une semaine a l'avance, c'est tolerable.
Pour un rappel la veille d'un culte, non — d'ou le declencheur suivant.

## 2. L'appel externe, pour la reactivite

`.github/workflows/outbox.yml` appelle la meme route toutes les 15 minutes.
C'est gratuit et cela ne demande pas de passer au plan Pro.

Deux secrets a declarer dans le depot
(*Settings > Secrets and variables > Actions*) :

| Secret | Valeur |
| --- | --- |
| `DIAPASON_SITE_URL` | L'URL de production, sans barre finale |
| `CRON_SECRET` | La meme valeur que dans Vercel |

Sans ces deux secrets, le workflow s'arrete en disant pourquoi, plutot que
d'echouer sans explication.

Deux limites honnetes sur GitHub Actions : la planification est au mieux
approximative, et elle est suspendue sur un depot sans activite pendant 60
jours. C'est un complement a la tache Vercel, pas un remplacement — raison
pour laquelle les deux coexistent.

## 3. Verifier que cela fonctionne

La route renvoie le rapport du worker en JSON :

```json
{ "provider": "resend", "configured": true, "considered": 3, "accepted": 3 }
```

Les deux champs a lire d'abord :

- `configured: false` signifie qu'aucun fournisseur d'email n'est configure.
  Les taches restent en etat `enregistre` et **aucun email ne part**. C'est
  l'etat par defaut, volontairement : l'application ne pretend jamais avoir
  envoye ce qu'elle n'a pas envoye.
- `skippedNoAccess` compte les destinataires dont l'adhesion a ete revoquee
  entre l'enregistrement et l'envoi. Ils sont exclus, ce qui est voulu.

Sans `CRON_SECRET` configure, la route repond **503** et ne travaille pas.
C'est deliberé : un declencheur ouvert laisserait n'importe qui faire tourner
le worker, qui contourne RLS.
