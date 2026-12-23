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
- **Fin d'accès** : chaque instance affiche le temps restant, en orange
  les 10 dernières minutes. C'est une estimation, comme dans l'extension :
  sans choix, la durée la plus courte est supposée. Seuls l'identifiant de
  l'instance et l'heure de fin sont stockés en clair.
- **Rappel** : une notification 10 minutes avant la fin, avec un bouton
  **Knock**. Android demande l'autorisation après la première séquence
  réussie ; elle se change dans les réglages du téléphone. Appli
  verrouillée, le rappel ne nomme pas l'instance.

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

1. Sur le téléphone, télécharger `g8keeper-android.apk` depuis les
   [releases Android](https://github.com/DNKreis/G8Keeper/releases?q=%22Android+app%22&expanded=true).
2. L'ouvrir et autoriser le navigateur ou le gestionnaire de fichiers à
   installer des applis inconnues. Play Protect peut afficher un
   avertissement pour une appli qu'il ne connaît pas.
3. Dans l'extension : options → export. Copier le fichier sur le
   téléphone, puis **Import from the extension**. Supprimer ensuite le
   fichier.
4. **More** → **Add to home screen** pour un raccourci ; **Settings** →
   **Add the quick settings tile** pour la tuile (Android 13 ou plus
   récent ; avant, modifier le volet des réglages rapides).

**Mise à jour** : l'appli ne se met pas à jour seule. Installer l'APK de la
nouvelle release par-dessus l'ancien, la configuration est conservée.

**Vérifier l'APK** (facultatif) : toutes les releases sont signées avec la
même clé, dont le certificat a cette empreinte SHA-256.

```
7d3c29ef4bc92bbb09041794e4f6cdf1c19f5b098623d69123a35696e9b98fc7
```

```bash
apksigner verify --print-certs g8keeper-android.apk
```

L'appli n'est pas enregistrée auprès de Google. Android doit restreindre ces
installations dans le monde entier en 2027 : il faudra alors passer par son
mode avancé ou par ADB.

## Compilation

Il faut un JDK 25 (comme dans la CI) et le SDK Android (plateforme
37.2, build tools 37.0.0), dont le chemin est donné par `ANDROID_HOME` ou
`local.properties` (`sdk.dir=…`).

```bash
cd android
./gradlew assembleRelease
```

L'APK est dans `app/build/outputs/apk/release/`. Il est signé avec la clé
que les outils Android créent sur la machine (`~/.android/debug.keystore`) :
il s'installe tel quel, mais pas par-dessus l'appli publiée, dont la clé
est différente.

### Publier une release (mainteneurs)

L'appli a ses propres versions, indépendantes du serveur et de
l'extension : ses tags sont `android-vX.Y.Z`.

1. Augmenter `versionCode` et `versionName` dans `app/build.gradle.kts`,
   fusionner dans `main`, puis compiler depuis `main`.
2. Signer avec la clé de G8Keeper, `JAVA_HOME` et `ANDROID_HOME` étant
   définis. Le premier lancement crée la clé dans
   `~/.android/g8keeper-release.p12` : en garder une copie, ainsi que de
   son mot de passe. Sans eux, aucune mise à jour n'est possible.

   ```powershell
   pwsh -File scripts/sign-release.ps1
   ```
3. Publier. **Jamais en « latest »** : les liens de téléchargement de
   l'extension visent la dernière release.

   ```powershell
   git tag -a android-vX.Y.Z -m "Android app X.Y.Z"
   git push origin android-vX.Y.Z
   gh release create android-vX.Y.Z app/build/outputs/g8keeper-android.apk --verify-tag --latest=false --title "Android app X.Y.Z"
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
  reminder/          notification avant la fin d'un accès
  shortcut/, tile/   raccourcis d'accueil, tuile des réglages rapides
  ui/                écrans
```
