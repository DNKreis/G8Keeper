# Extension navigateur G8Keeper

[English](README.md) · **Français**

Extension Chrome et Firefox (Manifest V3) qui lance la séquence de knock
d'une ou plusieurs instances G8Keeper, propose le choix de la durée de
confiance et surveille l'accès aux ressources protégées.

Un seul code source ([WXT](https://wxt.dev) + TypeScript), deux builds.
L'interface est en anglais.

## Fonctionnement

- **Instances** (page d'options) : nom, couleur, URL de G8Keeper, 3 à 5
  segments d'au moins 8 caractères parmi `A-Z a-z 0-9 - _` (`SEQUENCE_PATHS`), délai entre deux knocks, URL de sonde.
  À l'enregistrement, l'extension demande l'accès aux hôtes de G8Keeper
  et de la sonde, et à eux seuls : aucune permission d'hôte n'est accordée
  à l'installation. Elles sont rendues quand plus aucune instance ne s'en sert.
- **Knock** (popup) : chaque segment est appelé en `GET`, sans cache ni
  cookies, depuis l'arrière-plan. Fermer le popup n'interrompt pas la
  séquence. Le serveur répond le même 404 à chaque étape réussie et à
  chaque erreur : seule l'arrivée sur `/success` prouve la réussite.
- **Durée de confiance** : après un succès, le popup propose les durées
  lues dans la page `/success` (bloc
  `<script type="application/json" id="g8keeper-decision">`, voir
  `src/views/successPage.ts`). Sans choix avant la fin du compte à rebours,
  le serveur applique sa durée par défaut.
- **Fin de l'accès** : le popup affiche le temps restant, et une
  notification prévient 10 minutes avant la fin. C'est une estimation : le
  serveur n'envoie pas la fin réelle, et sans choix la durée la plus courte
  est supposée. Pour survivre au verrouillage automatique, l'heure de fin
  est enregistrée en clair avec l'identifiant aléatoire de l'instance, rien
  d'autre ; coffre verrouillé, le rappel ne nomme pas l'instance.
- **Notifications** : le résultat d'une séquence, quand le popup est fermé.
- **Raccourcis clavier** : `Alt+Maj+K` ouvre le popup. Trois autres lancent
  la première, la deuxième et la troisième instance ; ils n'ont pas de
  touche tant qu'on n'en choisit pas une dans
  `chrome://extensions/shortcuts`, ou sous Firefox dans `about:addons` → ⚙
  → **Gérer les raccourcis d'extensions**. Le coffre doit être
  déverrouillé.
- **Sonde** : une requête vers l'URL de sonde. Une réponse, quelle
  qu'elle soit, veut dire « Reachable » ; une connexion impossible ou
  trop lente veut dire « Unreachable ». La sonde se lance à l'ouverture
  du popup, 5 s après un knock réussi et après un choix de durée. La
  sonde périodique (désactivée par défaut) se règle dans les options. Le
  badge de l'icône affiche le nombre d'instances accessibles.
- **Mot de passe maître** : la liste des instances est chiffrée
  (PBKDF2-SHA-256 à 600 000 itérations, AES-256-GCM). Une fois le coffre
  déverrouillé, la clé reste en mémoire de session (`storage.session`) :
  elle s'efface au verrouillage, automatique après 1 h d'inactivité par
  défaut, et à la fermeture du navigateur. Verrouiller arrête aussi une
  séquence en cours. Un mot de passe oublié ne se
  récupère pas : il faut tout réinitialiser.
- **Export / import** (page d'options) : instances et réglages dans un
  fichier JSON chiffré (PBKDF2 + AES-GCM) par un mot de passe choisi à
  l'export. À l'import : ajouter aux instances actuelles (une instance
  déjà connue est mise à jour, un nom déjà pris est suffixé
  « (imported) ») ou tout remplacer. Les instances invalides sont
  écartées. Sert à passer d'un navigateur à l'autre et de sauvegarde.

## Installation

La configuration est propre à chaque navigateur : créer le mot de passe
maître dans chacun, puis y importer un export fait ailleurs.

Des versions prêtes à l'emploi sont jointes à la
[dernière release](https://github.com/DNKreis/G8Keeper/releases/latest) : rien à construire.

### Firefox

1. Télécharger [`g8keeper-firefox.xpi`](https://github.com/DNKreis/G8Keeper/releases/latest/download/g8keeper-firefox.xpi),
   signé par Mozilla (canal *unlisted* : non listé sur
   addons.mozilla.org).
2. Le glisser dans une fenêtre Firefox (ou `about:addons` → ⚙ →
   **Installer un module depuis un fichier**).

**Mise à jour** : automatique après la version 0.3.0. Jusqu'à la 0.3.0,
installer une fois à la main le `.xpi` de la nouvelle release : il remplace
l'ancien et garde la configuration.

### Brave, Chrome, Edge (non empaquetée)

1. Télécharger [`g8keeper-chrome.zip`](https://github.com/DNKreis/G8Keeper/releases/latest/download/g8keeper-chrome.zip)
   (ou le construire : `npm run build`, puis utiliser `.output/chrome-mv3`).
2. Le décompresser dans un dossier stable, par exemple
   `C:\Outils\g8keeper-brave`.
3. `brave://extensions` (ou `chrome://extensions`) → **Mode développeur**
   → **Charger l'extension non empaquetée** → ce dossier.

L'extension reste installée après redémarrage. **Mise à jour** : remplacer
le contenu du dossier, puis ↻ sur la carte de l'extension. La
configuration est conservée.

### Firefox : signer sa propre version

Seulement pour une extension modifiée. Firefox n'installe durablement que
des extensions signées. Mozilla les signe gratuitement sans les publier
(canal *unlisted*), en général en quelques minutes. Les instances et les
segments ne sont jamais envoyés : ils restent chiffrés dans le navigateur.

L'identifiant de l'extension (`gecko.id` dans `wxt.config.ts`) appartient
au compte addons.mozilla.org qui l'a signée en premier : le remplacer par
un identifiant à soi (par exemple `g8keeper@votre-domaine`) avant de
signer, et retirer `update_url`, qui pointe vers les releases de ce repo.

1. Créer un compte sur [addons.mozilla.org](https://addons.mozilla.org),
   puis des [clés d'API](https://addons.mozilla.org/developers/addon/api/key/).
2. Copier `.env.example` en `.env.local` (ignoré par git) et y mettre les
   deux clés. Les variables `WEB_EXT_API_KEY` / `WEB_EXT_API_SECRET` de
   l'environnement fonctionnent aussi.
3. Signer :

   ```powershell
   npm run sign:firefox
   ```

   Le script construit l'extension, joint les sources lisibles (le code
   construit est minifié) et dépose le `.xpi` signé dans `.output/signed/`.
4. Glisser le `.xpi` dans une fenêtre Firefox (ou `about:addons` → ⚙ →
   **Installer un module depuis un fichier**).

**Mise à jour** : AMO refuse de signer deux fois la même version.
Augmenter d'abord `version` dans `package.json`, puis
`npm run sign:firefox` et installer le nouveau `.xpi` : il remplace
l'ancien et garde la configuration.

### Publier une release (mainteneurs)

L'extension est versionnée à part du serveur : ses tags sont
`extension-vX.Y.Z` (les tags `vX.Y.Z` publient l'image du serveur).

1. Augmenter `version` dans `package.json`, le fusionner dans `main`.
2. `npm run sign:firefox` et `npm run zip`. Le premier écrit aussi
   `firefox-updates.json`, que les extensions Firefox installées lisent dans
   la dernière release pour se mettre à jour : ne jamais l'oublier.
3. Taguer et publier, avec les noms de fichiers fixes dont dépendent les
   liens ci-dessus :

   ```powershell
   git tag -a extension-vX.Y.Z -m "Extension X.Y.Z"
   git push origin extension-vX.Y.Z
   Copy-Item .output/signed/*-X.Y.Z.xpi g8keeper-firefox.xpi
   Copy-Item .output/g8keeper-extension-X.Y.Z-chrome.zip g8keeper-chrome.zip
   gh release create extension-vX.Y.Z g8keeper-firefox.xpi g8keeper-chrome.zip .output/signed/firefox-updates.json --verify-tag --latest --title "Extension X.Y.Z"
   ```

## Développement

```bash
cd extension
npm install          # lance aussi `wxt prepare` (types dans .wxt/)
npm run dev          # Chrome, rechargement à chaud
npm run dev:firefox  # Firefox
```

`npm run dev` ouvre un navigateur de test (profil vierge) avec l'extension
chargée : Chrome pour `dev`, Firefox pour `dev:firefox`. Il faut donc
que ce navigateur soit installé. Sinon, WXT affiche seulement « Load …
as an unpacked extension manually » et aucune fenêtre ne s'ouvre.

Pour un autre navigateur Chromium (Brave, Edge…) ou un chemin
d'installation inhabituel, créer `web-ext.config.ts` (ignoré par git) :

```ts
import { defineWebExtConfig } from "wxt";

export default defineWebExtConfig({
  binaries: { chrome: "C:/chemin/vers/brave.exe" },
});
```

Pour la tester contre un G8Keeper local, lancer le serveur à la racine du repo
(`npm run dev`), puis créer une instance `http://localhost:3000` avec les
segments de `SEQUENCE_PATHS`.

## Charger une build à la main

```bash
npm run build           # → .output/chrome-mv3/
npm run build:firefox   # → .output/firefox-mv3/
```

- **Chrome / Edge** : `chrome://extensions` → activer le mode
  développeur → « Charger l'extension non empaquetée » →
  `.output/chrome-mv3`.
- **Firefox** : `about:debugging#/runtime/this-firefox` → « Charger un
  module complémentaire temporaire » → `.output/firefox-mv3/manifest.json`.
  Le module disparaît au redémarrage de Firefox. Pour une installation
  durable, il faut une archive signée par Mozilla (AMO, éventuellement
  en distribution non listée).

`npm run zip` et `npm run zip:firefox` produisent les archives à
publier ; la CI les fournit en artefact (`g8keeper-extension`).

## Tests

```bash
npm run lint   # typecheck
npm test       # Vitest : coffre, knock, sonde, validation, état, export
```

## Structure

```
entrypoints/
  background.ts   knock, choix de durée, sondes, alarmes, badge, notifications, raccourcis
  popup/          instances, bouton Knock, statut, choix de durée
  options/        instances, réglages, mot de passe
lib/
  knock.ts        protocole G8Keeper côté client (+ sonde)
  vault.ts        coffre chiffré
  state.ts        réglages, état d'affichage, messages
  access.ts       fin de l'accès accordé
  permissions.ts  rend les permissions d'hôte inutilisées
  validation.ts   règles de saisie (mêmes que SEQUENCE_PATHS)
  transfer.ts     export / import chiffré
  colors.ts       palette et saisie hexadécimale
```
