# Appli Android G8Keeper

[English](README.md) · **Français**

Appli Android (11 ou plus récent) qui joue la séquence d'une ou plusieurs
instances G8Keeper depuis un raccourci de l'écran d'accueil ou une tuile
des réglages rapides, et propose le choix de la durée de confiance. C'est
le pendant sur téléphone de l'[extension navigateur](../extension/README.fr.md).
Kotlin et Jetpack Compose. L'interface est en anglais.

## Fonctionnement

- **Instances** : mêmes champs et mêmes règles que l'extension, sauf que
  l'URL de G8Keeper doit être en `https`. Elles sont importées depuis un
  export chiffré de l'extension, ou saisies à la main.
- **Séquence** : depuis l'appli, un raccourci (un par instance) ou la
  tuile. Une petite fenêtre montre l'avancement, puis les durées envoyées
  par le serveur. La fermer pendant la séquence l'annule ; la fermer après
  laisse le serveur appliquer sa durée par défaut.
- **Un seul réseau** : toute la séquence passe par le même réseau et la
  même adresse du serveur, car celui-ci vérifie l'IP du client. Si le
  téléphone change de réseau en route, la séquence s'arrête. Une requête
  n'est jamais répétée en silence : un segment envoyé deux fois remet la
  séquence à zéro.
- **VPN** : un avertissement s'affiche, car c'est l'adresse de sortie du
  VPN qui est autorisée.
- **Test d'accès** : à l'ouverture de l'appli, 5 s après une séquence
  réussie, 3 s après le choix d'une durée, ou à la demande. Toute réponse
  signifie « joignable ». Il n'y a pas de test périodique.

## Sécurité

- La configuration est chiffrée (AES-256-GCM) par une clé du Keystore
  Android, utilisable seulement après empreinte, visage sécurisé ou code
  du téléphone. Un verrouillage d'écran est donc obligatoire. Le supprimer
  détruit la clé : il faut effacer, puis réimporter.
- Une fois déverrouillée, l'appli le reste 5 minutes (réglable). Éteindre
  l'écran la verrouille toujours. D'ici là, toute personne qui tient le
  téléphone déverrouillé peut ouvrir l'accès.
- Les autres applis ne peuvent ouvrir que la fenêtre principale, pas
  lancer une séquence.
- Captures d'écran et sauvegardes sont désactivées. Un raccourci ne
  contient que l'identifiant, le nom et la couleur de l'instance : le nom
  est visible sur l'écran d'accueil.
- Téléphone perdu : changer `SEQUENCE_PATHS`.

## Installation

Aucun APK n'est publié : il faut le compiler, puis l'installer sur le
téléphone.

1. Compiler (voir plus bas) et copier
   `app/build/outputs/apk/release/app-release.apk` sur le téléphone.
2. L'ouvrir depuis le gestionnaire de fichiers et autoriser celui-ci à
   installer des applis inconnues.
3. Dans l'extension : options → export. Copier le fichier sur le
   téléphone, puis **Import from the extension**. Supprimer ensuite le
   fichier.
4. **More** → **Add to home screen** pour un raccourci ; **Settings** →
   **Add the quick settings tile** pour la tuile (Android 13 ou plus
   récent ; avant, modifier le volet des réglages rapides).

**Mise à jour** : installer le nouvel APK par-dessus l'ancien, la
configuration est conservée. Il doit être signé avec la même clé : les
outils Android la créent à la première compilation, dans
`~/.android/debug.keystore`. Garder une copie de ce fichier. Sans lui, il
faut désinstaller l'appli et la reconfigurer.

## Compilation

Il faut un JDK 21 et le SDK Android (plateforme 37.2, build tools 37.0.0),
dont le chemin est donné par `ANDROID_HOME` ou `local.properties`
(`sdk.dir=…`). Augmenter `versionCode` dans `app/build.gradle.kts` à
chaque mise à jour.

```bash
cd android
./gradlew assembleRelease
```

## Tests

```bash
npm ci               # à la racine du dépôt : un test lance le vrai serveur
cd android
./gradlew lintDebug testDebugUnitTest
```

Ils se passent de téléphone. Les écrans sont dessinés sur un téléphone
simulé, avec des images dans `app/build/screens`. Les fichiers de
[`contract/`](../contract/README.md) sont partagés avec les tests du
serveur et de l'extension, pour qu'aucun des trois ne change seul.

Non couverts : le Keystore, la demande d'empreinte, le volet de la tuile
et les changements de réseau, à essayer sur un vrai téléphone.

## Structure

```
app/src/main/java/io/github/dnkreis/g8keeper/
  MainActivity.kt    fenêtre principale
  KnockActivity.kt   fenêtre de séquence, fermée aux autres applis
  protocol/          protocole G8Keeper côté client, et test d'accès
  knock/             déroulé d'une séquence, réseau, résultats des tests
  vault/             stockage chiffré, déverrouillage, reverrouillage
  transfer/          import de l'export de l'extension
  validation/        règles de saisie (les mêmes que SEQUENCE_PATHS)
  shortcut/, tile/   raccourcis d'accueil, tuile des réglages rapides
  ui/                écrans
```
