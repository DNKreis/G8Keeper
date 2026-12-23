# G8Keeper

[English](README.md) · **Français**

Filtre d'accès distant par séquence d'URL secrète : un client doit
appeler une suite précise de segments d'URL, dans l'ordre, depuis la
même IP, dans un délai imparti. Toute autre requête reçoit un 404
silencieux — l'application est invisible tant que la séquence n'est
pas respectée.

## Fonctionnement

1. Le client appelle les segments de `SEQUENCE_PATHS` en `GET`, dans
   l'ordre, depuis la même IP, en moins de `SEQUENCE_STEP_TIMEOUT_SECONDS`
   entre deux étapes. Chaque étape répond le même 404 qu'une erreur ;
   toute erreur remet la progression à zéro.
2. La dernière étape redirige vers `/success?token=…` (token à usage
   unique, lié à l'IP). La page propose une durée de confiance : 1 h,
   6 h ou 24 h. Sans choix sous `DECISION_TIMEOUT_SECONDS`, 1 h est
   appliquée.
3. L'IP est alors enregistrée dans [HiPe](#hipe) (liste blanche, avec
   expiration) et ajoutée pour quelques minutes à un objet dynamique
   [Fortigate](#fortigate), le temps que le pare-feu prenne en compte
   la liste HiPe.

## Prérequis

G8Keeper est conçu pour être placé derrière un reverse proxy (Traefik,
ou tout proxy qui **remplace** l'en-tête `X-Forwarded-For` par l'IP
réelle du client). `TRUST_PROXY_HOPS` doit correspondre exactement au
nombre de proxies devant l'appli. Le port de l'appli ne doit être
joignable que par ce proxy, et le port de healthcheck / métriques
seulement par la supervision.

### HiPe

HiPe est le gestionnaire de listes d'IP (listes blanche et noire, avec
expiration) dont le pare-feu tire ses règles. G8Keeper utilise son API 2
(`HIPE_API_URL` = `https://<hipe>/api/v1/ips`) et un
identifiant API (`HIPE_API_KEY`, en-tête `x-api-key`) avec les droits :

- `ips:write` — ajout de l'IP en liste blanche (`POST`) ;
- `ips:read` — si l'IP est déjà connue (`409`, `code: ip.duplicate`),
  G8Keeper la recherche puis prolonge son expiration (`PUT`), uniquement
  s'il s'agit exactement de cette IP (/32 ou /128), en liste blanche,
  active, temporaire et créée par G8Keeper (`source: script`), et jamais
  pour la raccourcir. Sans ce droit, l'entrée existante est laissée telle quelle.

### Fortigate

Un objet dynamique de type *external resource* (`FORTIGATE_OBJECT_NAME`)
utilisé dans une règle d'autorisation, et un jeton d'API REST
(`FORTIGATE_API_KEY`) autorisé à appeler
`/api/v2/monitor/system/external-resource/dynamic` (`FORTIGATE_URL`).
L'IP y est ajoutée puis retirée après
`FORTIGATE_BRIDGE_DURATION_SECONDS` ; ce retrait est persisté sur disque
(`FORTIGATE_PENDING_REMOVALS_PATH`) pour survivre à un redémarrage.

### Périmètre

G8Keeper est écrit pour un déploiement précis : HiPe comme liste
blanche de référence et un pare-feu Fortigate. Les deux sont
obligatoires et aucune autre intégration n'est prévue. Pour un autre
pare-feu ou un autre gestionnaire de listes, il faut adapter le code :
l'IP validée est transmise par `src/services/decisionStore.ts` à
`notifyHipe` (`src/services/hipeApi.ts`, HiPe) et à
`bridgeFortigateWhitelist` (`src/services/fortigateApi.ts`, Fortigate) ;
ce sont les deux seuls points à remplacer, avec les variables
correspondantes de `src/config.ts`.

### IPv4 et IPv6

L'adresse ajoutée en liste blanche est celle qui a joué la séquence.
Si le nom de G8Keeper répond en IPv6 alors que les ressources protégées
ne sont joignables qu'en IPv4 (ou l'inverse), c'est la mauvaise adresse
qui est autorisée. Donnez au nom de G8Keeper les mêmes enregistrements
DNS (`A` / `AAAA`) que les ressources qu'il protège. Pendant la
séquence elle-même, le navigateur réutilise la même connexion d'une
étape à l'autre : un changement de famille en cours de route est peu
probable, et ferait seulement échouer la séquence.

## Architecture

- `src/services/sequenceEngine.ts` — automate de progression par IP.
- `src/services/tokenStore.ts` — token anti-rejeu à usage unique pour
  la page de succès.
- `src/services/decisionStore.ts` — choix de durée de confiance, avec
  application automatique de la durée par défaut si l'utilisateur ne
  répond pas.
- `src/services/hipeApi.ts` — enregistrement de l'IP validée
  auprès de l'API HiPe.
- `src/services/fortigateApi.ts` + `fortigatePersistence.ts` — pont
  temporaire vers l'objet dynamique Fortigate ; le retrait en attente
  est persisté sur disque pour survivre à un redémarrage du conteneur.
- `src/services/ipUtils.ts` — validation et normalisation de l'IP client.
- `src/middlewares/` — logging, vérification de l'IP client, moteur de
  séquence, 404 uniforme.
- `src/observability.ts` — logs JSON (pino) et métriques Prometheus
  (`GET /metrics` sur le port de healthcheck). Les segments de la séquence
  secrète sont masqués dans les logs (`<step>`, `<masked>` pour un chemin
  proche), les query strings et les tokens ne sont jamais journalisés.
- `src/routes/`, `src/views/` — page de succès, choix de durée.
- `src/paths.ts` — chemins fixes de l'application.
- `src/config.ts` — lecture et validation de l'environnement.
- `src/app.ts` — l'application Express (middlewares et routes) ;
  `src/index.ts` la démarre (écoute des deux ports, reprise des retraits
  Fortigate, arrêt propre).

Les commentaires du code, les logs et l'interface sont en anglais.

## Extension navigateur

Le dossier [`extension/`](extension/README.md) contient une extension
Chrome et Firefox qui lance la séquence de knock, propose le choix de
durée et sonde l'accès aux ressources protégées. Elle lit la décision en
attente dans le bloc `<script type="application/json"
id="g8keeper-decision">` de la page de succès : ce format est un contrat
entre le serveur et l'extension. Des versions prêtes à l'emploi (`.xpi`
Firefox signé par Mozilla, archive Chrome) sont jointes à la
[dernière release](https://github.com/DNKreis/G8Keeper/releases/latest).

## Appli Android

Le dossier [`android/`](android/README.fr.md) contient une appli Android
qui joue la même séquence depuis un raccourci de l'écran d'accueil ou une
tuile des réglages rapides, protégée par l'empreinte du téléphone. Elle
importe l'export chiffré de l'extension. L'APK est joint aux
[releases Android](https://github.com/DNKreis/G8Keeper/releases?q=%22Android+app%22&expanded=true).

## Configuration

Toutes les variables d'environnement sont documentées dans
`.env.example`, à copier en `.env`. Obligatoires : `SEQUENCE_PATHS`
(3 à 5 segments différents, chacun commençant par `/` suivi d'au moins
8 caractères parmi `A-Z`, `a-z`, `0-9`, `-` et `_`),
`HIPE_API_URL`, `HIPE_API_KEY`, `FORTIGATE_URL`,
`FORTIGATE_API_KEY` et `FORTIGATE_OBJECT_NAME`. Toute valeur invalide
empêche le démarrage, avec un message qui ne révèle jamais un segment.

## Lancer en local, sans Docker

Node.js 26 ou plus récent (exécute directement le TypeScript).

```bash
npm install
cp .env.example .env   # éditer les valeurs, notamment SEQUENCE_PATHS
npm run dev
```

## Lancer en conteneur

```bash
cp .env.example .env
docker compose up --build -d
docker compose logs -f
```

Le dossier `./data` (monté en volume) contient l'état persisté des
retraits Fortigate en attente — ne pas le supprimer en production. Le
compose publie les deux ports sur `127.0.0.1` uniquement : le proxy et la
supervision doivent les joindre depuis l'hôte ou un réseau Docker commun.

## Publier l'image (amd64 + arm64)

Un push d'un tag `vX.Y.Z` déclenche automatiquement
`.github/workflows/docker-publish.yml`, qui build et publie l'image
multi-arch sur `ghcr.io` (tags `X.Y.Z`, `X.Y`, `latest` et
`sha-<commit>`). Ce workflow ne relance pas les tests : ne poser un tag
que sur un commit de `main` dont la CI est verte. Lancé à la main
depuis une branche, il ne publie que `sha-<commit>` et ne touche jamais
à `latest`.

Pour publier manuellement :

```bash
docker buildx build \
  --platform linux/amd64,linux/arm64 \
  -t ghcr.io/dnkreis/g8keeper:latest \
  --push .
```

## Tests

```bash
npm run lint         # typecheck
npm test             # tests (Vitest)
npm run test:smoke   # test de fumée de l'observabilité
```

`npm test` couvre le moteur de séquence, les tokens anti-rejeu, le choix
de durée, les appels HiPe et Fortigate (simulés), la configuration, et
l'application complète par HTTP : 404 identique pour un segment valide
et une erreur, page de succès, port de healthcheck, IP lue derrière
Traefik. Le test de fumée vérifie qu'aucun segment de séquence, token ou
clé d'API n'apparaît dans les logs ni dans les métriques.

La CI (`.github/workflows/ci.yml`) lance tout cela sur chaque pull
request et chaque push sur `main`, plus `npm audit` et un essai de
l'image Docker (build, HEALTHCHECK, séquence complète dans le conteneur).

## Vérifier le comportement attendu

```bash
curl -i http://localhost:3000/n-importe-quoi   # -> 404 vide
```

Puis, avec la vraie séquence configurée, appeler chaque segment de
`SEQUENCE_PATHS` dans l'ordre (en GET, même IP, dans le délai
imparti) : la dernière étape renvoie un `302` vers `/success?token=...`.

## Sécurité — points couverts

- 404 uniforme sur toute tentative invalide (mauvais ordre, mauvaise
  méthode, URL parasite).
- Toute tentative incorrecte réinitialise entièrement la progression.
- Délai maximum entre étapes, IP source constante requise.
- Token anti-rejeu à usage unique, courte durée de vie, lié à l'IP.
- Pas d'en-tête `X-Powered-By`.
- `POST /choose-duration` ne répond qu'au choix valide d'une décision en
  attente, depuis la même IP : tout le reste (corps malformé, décision
  inconnue, rejouée ou d'une autre IP, `OPTIONS`) reçoit le même 404 vide.
- Une IP client qui n'est pas une adresse valide (`X-Forwarded-For`
  forgé, réseau entier, HTML) reçoit le 404 et n'atteint jamais HiPe,
  Fortigate ni la page de succès.
- Les métriques ne distinguent pas une étape réussie d'une erreur : elles
  ne permettent pas de deviner les segments. Le port de healthcheck et de
  métriques ne doit pas être joignable depuis Internet pour autant.
- Seules les IP en cours de séquence sont gardées en mémoire, et les
  progressions expirées sont purgées : une rafale d'adresses différentes
  (IPv6) ne la fait pas grossir.
- Les logs masquent les segments, et tout chemin qui en est proche
  (casse, encodage, `/` final, faute de frappe, segment tronqué) et qui
  écrirait sinon en clair un secret mal tapé.
- Une entrée HiPe existante n'est prolongée que s'il s'agit exactement
  de cette adresse et qu'elle a été créée par G8Keeper.
- La page de succès est servie avec une Content-Security-Policy stricte
  (nonce, aucune ressource externe, requêtes vers sa seule origine).
- Pas de limite de débit (une limite visible trahirait l'appli) : la
  force brute est contrée en ne donnant aucun indice, ce qui oblige à
  deviner tous les segments d'un coup, et en imposant des segments d'au
  moins 8 caractères. Les générer aléatoirement (voir `.env.example`).
- Configuration vérifiée au démarrage : une valeur illisible, un segment
  trop court, impossible ou réservé, des ports identiques ou une clé `change-me`
  empêchent l'appli de démarrer.

## Sécurité — limites connues

- **La séquence est un secret partagé et statique.** Qui la connaît
  obtient l'accès, depuis n'importe quelle IP. Elle passe dans l'URL :
  les logs d'accès du proxy (Traefik journalise par défaut chaque chemin
  et le token de succès), l'historique, l'autocomplétion et la
  synchronisation du navigateur, et tout proxy qui inspecte le TLS en
  chemin peuvent l'enregistrer. Désactiver ou filtrer les logs d'accès
  du proxy pour l'hôte de G8Keeper, préférer l'extension à la barre
  d'adresse, et changer `SEQUENCE_PATHS` régulièrement, et tout de suite
  en cas de fuite possible.
- **L'unité autorisée est l'adresse IP publique.** Tous ceux qui sortent
  par la même adresse (NAT d'entreprise, CGNAT d'opérateur, Wi-Fi
  partagé, sortie VPN) obtiennent le même accès que la personne qui a
  joué la séquence. Ils peuvent aussi réinitialiser une séquence en cours
  depuis cette adresse, ou choisir la durée à sa place s'ils obtiennent
  l'identifiant de décision. Préférer la durée la plus courte sur un
  réseau partagé.

Pour signaler une vulnérabilité, voir [SECURITY.md](SECURITY.md).

## Licence

[GNU Affero General Public License v3.0 ou ultérieure](LICENSE). Vous
pouvez utiliser, modifier et redistribuer G8Keeper ; si vous exploitez
une version modifiée comme service réseau, vous devez en proposer le
code source à ses utilisateurs.
