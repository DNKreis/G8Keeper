# Appli Android G8Keeper : plan détaillé

Statut : plan du 2026-12-23, périmètre et choix principaux validés, rien n'est développé.

## 1. Objectif et périmètre

Ouvrir l'accès depuis le téléphone en deux gestes : toucher un raccourci,
poser le doigt (un seul si l'appli est encore déverrouillée). Le serveur ne
change pas.

**Version 1**

- tuile des réglages rapides et raccourci par instance sur l'écran d'accueil ;
- séquence, choix de la durée, test d'accès ;
- import de l'export chiffré de l'extension ;
- ajout, modification et suppression d'une instance à la main.

**Hors version 1**

- widget (la tuile et les raccourcis couvrent le besoin) ;
- test d'accès périodique : Android impose au moins 15 min entre deux
  exécutions planifiées, pour un coût en batterie et peu d'intérêt ;
- export depuis le téléphone : l'extension reste la source de la configuration ;
- séquence lancée automatiquement au changement de réseau : elle
  autoriserait des IP partagées sans décision de ta part.

## 2. Parcours et écrans

Interface en anglais, comme l'extension et la page de succès.

### 2.1 Raccourci ou tuile (usage quotidien)

Une petite fenêtre s'ouvre par-dessus l'appli en cours, sans passer par
l'écran principal :

1. empreinte, visage ou code du téléphone, sauf si l'appli a été
   déverrouillée il y a moins de 5 min ;
2. avancement : `Home · Knock 2/3…` ;
3. choix `1h` `6h` `24h` avec compte à rebours. Les durées viennent du
   serveur, elles ne sont pas écrites en dur ;
4. résultat : `Duration confirmed: 1h` puis `Reachable` ou `Unreachable`.

| Point d'entrée | Comportement |
|---|---|
| Raccourci d'accueil | Lance l'instance choisie |
| Appui long sur l'icône | Liste les premières instances |
| Tuile | Lance l'instance par défaut, réglable dans l'appli |
| Tuile, téléphone verrouillé | Demande d'abord le déverrouillage |

Un second appui pendant une séquence ne la redémarre pas : le serveur
refuserait une séquence reprise à mi-chemin.

Fermer la fenêtre avant la fin de la séquence l'annule. La fermer pendant
le choix laisse le serveur appliquer sa durée par défaut (1 h).

### 2.2 Accueil

Une carte par instance, comme dans la popup de l'extension : couleur, nom,
dernier test d'accès, bouton `Knock`. Menu par carte : `Edit`,
`Add to home screen`, `Set as tile`, `Delete`.
Sans instance : `Import from the extension` et `Add manually`.

### 2.3 Import

1. Choix du fichier avec le sélecteur Android (aucune permission de stockage).
2. Mot de passe du fichier.
3. Aperçu des instances, puis `Add` ou `Replace everything`.
4. Rappel de supprimer le fichier du téléphone.

### 2.4 Édition d'une instance

Mêmes champs et mêmes règles que l'extension : nom, couleur, URL,
3 à 5 segments, délai, URL de test. Segments masqués par défaut.

### 2.5 Réglages

Durée avant reverrouillage (5 min par défaut, « à chaque fois » possible), délai maximal du test d'accès, ajout de la tuile, effacement
complet, version.

### 2.6 Messages d'erreur

| Cas | Message |
|---|---|
| Pas de réseau | Rien n'est envoyé |
| Réseau changé pendant la séquence | Séquence arrêtée, à relancer |
| Séquence refusée | Même texte que l'extension : le serveur ne dit jamais où ça échoue |
| VPN actif | Avertissement : c'est l'IP de sortie du VPN qui sera autorisée |
| Durée refusée | Délai dépassé ou décision déjà utilisée |

## 3. Protocole côté téléphone

Points à traiter, au-delà de la copie de `extension/lib/knock.ts` :

- **Pas de répétition silencieuse.** Un client HTTP peut renvoyer un `GET`
  après une coupure. Si le premier était arrivé, le serveur voit deux fois le
  même segment et remet la séquence à zéro. Il faut désactiver ces nouvelles
  tentatives et le prouver par un test, y compris avec plusieurs IP en DNS.
- **Un seul réseau du début à la fin.** La séquence reste sur le réseau actif
  au départ et s'arrête s'il change.
- **Redirection contrôlée.** Suivie uniquement vers `/success` sur la même
  origine.
- **Ni cache ni cookies**, comme l'extension.
- **Une connexion par requête, une seule adresse.** Le serveur ferme vite une
  connexion inactive : la réutiliser risquerait un échec ambigu. La première
  adresse qui répond (IPv4 ou IPv6) est gardée pour toute la suite.
- **HTTP en clair** : Android le bloque par défaut. Proposition : HTTPS
  obligatoire dans la version publiée. Une instance `http://` importée est
  signalée et refusée. C'est la seule différence de règles avec l'extension.
- **URL de test en `http://`** : autorisée, elle ne porte aucun secret. À
  l'étape 4, Android devra donc laisser passer le HTTP pour l'appli ; c'est le
  code, déjà testé, qui refuse d'y jouer la séquence.
- **Test d'accès** : toute réponse HTTP vaut « joignable ». Une erreur de
  certificat aussi, puisque le serveur a répondu.
- **Adresse locale comme URL de test** : à partir d'Android 17, une appli qui
  cible cette version doit demander la permission « réseau local ». Elle ne
  serait demandée que si une instance utilise une telle adresse.

## 4. Sécurité

### 4.1 Stockage

- Configuration chiffrée en AES-256-GCM, avec une clé du Keystore Android
  qui ne peut pas en sortir.
- La clé n'est utilisable qu'après empreinte, visage fort ou code du téléphone.
- Cette clé protège une clé de données, qui chiffre la configuration :
  enregistrer une modification ne redemande pas l'empreinte.
- Après déverrouillage, la configuration déchiffrée reste en mémoire 5 min,
  jamais sur le disque. Elle est effacée à la fin du délai, au verrouillage
  de l'écran, sur demande (`Lock`) ou si Android arrête l'appli.
- Ce délai part du déverrouillage de l'appli, pas de celui du téléphone, et
  n'est pas prolongé par l'usage.
- Pas de mot de passe maître. Un verrouillage d'écran est obligatoire : sans
  lui, l'appli refuse d'enregistrer une configuration.
- Supprimer le verrouillage d'écran détruit la clé : il faut réimporter.
- Sauvegarde Google et transfert vers un autre téléphone désactivés.

### 4.2 Fuites évitées

- Aucun segment, jeton ni identifiant de décision dans les journaux.
- Contenu masqué dans les captures et les applis récentes.
- Un raccourci ne contient que l'identifiant et le nom de l'instance. Le nom
  reste donc visible sur l'écran d'accueil.
- Une autre appli ne doit pas pouvoir lancer une séquence pendant les 5 min
  sans empreinte : la fenêtre de séquence n'est pas ouverte aux autres
  applis, seulement aux raccourcis et à la tuile. Un test vérifie que seul
  l'écran principal est ouvert, et que la tuile est réservée au système.
- Effacer la configuration demande d'abord le déverrouillage. Seule exception :
  la clé a été détruite par Android, il n'y a alors plus rien à déverrouiller.
- Aucune statistique, aucun service tiers.
- Permissions : Internet, état du réseau, biométrie.

### 4.3 Limites qui demeurent

- La séquence reste un secret partagé et statique. Téléphone perdu : changer
  `SEQUENCE_PATHS`.
- En 4G/5G, l'IP peut être partagée avec d'autres abonnés.
- Pendant les 5 min, toute personne qui tient le téléphone déverrouillé peut
  ouvrir l'accès.
- Un téléphone compromis (root, logiciel malveillant) n'est pas couvert.

## 5. Technique

- Dossier `android/`, Kotlin et Jetpack Compose, un seul module.
- Android 11 minimum (API 30) : en dessous, l'association empreinte ou code
  est plus complexe à gérer. Ton téléphone est entre Android 14 et 16.
- Identifiant : `io.github.dnkreis.g8keeper`. **Définitif** dès la
  première installation : le changer crée une autre appli.
- Version cible 36 : à partir de 37, joindre un appareil du réseau local (URL
  de test) exige une permission. À revoir quand elle sera nécessaire.
- Dépendances limitées à AndroidX, OkHttp (HTTP) et kotlinx (JSON, coroutines).

| Partie | Rôle | Équivalent dans l'extension |
|---|---|---|
| `protocol` | Séquence, durée, test d'accès | `lib/knock.ts` |
| `validation` | Règles de saisie | `lib/validation.ts` |
| `transfer` | Lecture de l'export | `lib/transfer.ts` |
| `vault` | Stockage chiffré | `lib/vault.ts` |
| `knock` | Déroulé de la séquence, réseau, état des accès | popup |
| `ui`, `shortcut`, `tile` | Écrans et points d'entrée | `entrypoints/` |

## 6. Tests

- **Unitaires** : protocole contre un faux serveur, validation, import.
- **Contrat** : fichiers de référence partagés entre l'extension et l'appli
  (export chiffré, page de succès, segments valides et invalides). Un
  changement d'un seul côté casse la CI. Prévoir un mot de passe accentué,
  dont l'encodage peut différer entre les deux plateformes.
- **Écrans** : vrais écrans sur un téléphone simulé (Robolectric), avec des
  captures dans `android/app/build/screens`.
- **Bout en bout** : émulateur contre le vrai serveur G8Keeper en local, avec
  HiPe et Fortigate simulés (version de développement, HTTP local autorisé).
- **Reverrouillage** : fin du délai, écran verrouillé, appli arrêtée,
  lancement tenté par une autre appli.
- **Sur ton téléphone** : empreinte, tuile, raccourcis, Wi-Fi puis 4G/5G,
  IPv4/IPv6, VPN.

## 7. Distribution

APK publié dans les releases GitHub, sans compte développeur Google.

### 7.1 Signature

- APK publié : clé propre à G8Keeper (`~/.android/g8keeper-release.p12`),
  protégée par un mot de passe. Clé ou mot de passe perdu : plus de mise à
  jour possible par-dessus l'appli installée.
- Compilation locale : clé créée par les outils Android
  (`~/.android/debug.keystore`), réservée à son propre téléphone.
- Tag `android-vX.Y.Z`, jamais « latest » : les liens de l'extension visent
  la dernière release.

### 7.2 Installation

Voir `android/README.fr.md`. Mise à jour : installer le nouvel APK
par-dessus l'ancien, la configuration est gardée.

**À prévoir en 2027.** Google étendra au monde entier le blocage des applis de
développeurs non vérifiés, mises à jour comprises. Pas de date connue pour la
France. Deux solutions sans compte : activer une fois le mode avancé
d'Android (24 h d'attente, puis illimité), ou installer par câble avec ADB.

### 7.3 Dépôt

- Versions propres à l'appli, indépendantes du serveur et de l'extension.
- CI : une tâche de plus (analyse, tests, compilation). L'APK publié est compilé et signé
  hors CI : la clé ne quitte pas le PC.
- Documentation : `android/README.md` et `README.fr.md`, plus un lien dans
  les README principaux.

## 8. Étapes

| Étape | Contenu | Terminé quand |
|---|---|---|
| 1 | Outils (JDK, SDK), projet vide, CI | L'appli vide s'ouvre sur ton téléphone |
| 2 | Protocole, validation, import, fichiers partagés | Les tests passent contre le vrai serveur local |
| 3 | Coffre et empreinte, écran minimal pour les essayer (import, déverrouillage, effacement) | Rien de lisible sans déverrouillage, reverrouillage testé |
| 4 | Accueil, ajout ou remplacement à l'import, édition, réglages, fenêtre de séquence | L'accès s'ouvre depuis l'appli |
| 5 | Raccourcis et tuile | L'accès s'ouvre en deux gestes |
| 6 | Essais réels, documentation | Version 0.1.0 installée |

Les étapes 1 et 6 demandent un essai sur ton téléphone.

## 9. Décisions

**Validées le 2026-12-23**

| Sujet | Choix |
|---|---|
| Téléphone | Android 14 à 16 |
| Empreinte | Redemandée après quelques minutes (5 par défaut, réglable) |
| Distribution | APK dans les releases GitHub, clé dédiée, sans compte Google |
| Périmètre de la version 1 | Inchangé (section 1) |
| Identifiant de l'appli | `io.github.dnkreis.g8keeper` |

**Retenues par défaut, modifiables avant l'étape 1**

| Sujet | Choix |
|---|---|
| Instances en `http://` | Refusées |

## Sources

- [Vérification des développeurs Android](https://developer.android.com/developer-verification), [FAQ](https://developer.android.com/developer-verification/guides/faq)
- [Permission réseau local](https://developer.android.com/privacy-and-security/local-network-permission)
- [Tuiles des réglages rapides](https://developer.android.com/reference/android/service/quicksettings/TileService)
- [Nouvelles tentatives d'OkHttp](https://square.github.io/okhttp/4.x/okhttp/okhttp3/-ok-http-client/-builder/retry-on-connection-failure.html)
