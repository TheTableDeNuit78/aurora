# Aurora pour un téléphone Android

L'app de téléphone : la version navigateur d'Aurora (`apps/web`) dans une page Android, servie par un petit
serveur Java contenu dans l'app (`http://127.0.0.1:43330`, jamais ouvert au réseau). Elle ne passe pas par le PC.

Elle part de l'app de télé d'IPTVnator ([tv-shell](../tv-shell/README.md)), dont le mode d'emploi décrit encore
les morceaux communs ; `tv-shell/` ne change pas.

## Ce qui n'est pas comme dans `tv-shell/`

- **L'identifiant** : `fr.aurora.telephone`. Il part chez chaque site avec chaque affiche (`X-Requested-With`) : il
  ne dit pas ce qu'est l'app. Le changer ferait une autre app, vide.
- **L'identité de la page** est celle du téléphone, sans rien d'ajouté.
- **Le manifeste** est celui d'un téléphone : ni lanceur de télé, ni bannière, ni permission de le tenir éveillé.
- **Les données** : rien ne sort par une sauvegarde, ni vers Google ni par la copie vers un autre téléphone
  (`res/xml/`) ; à la désinstallation, Android demande s'il faut les garder.

- **Le logo** est un seul dessin en tracés (`res/drawable/aurora_logo.xml`) : l'icône, l'écran de départ d'Android et la
  vue d'attente de l'app le montrent tous les trois, sans texte ni rond, sur la couleur de la page (`aurora_page`).
- **Les textes** disent « tu », les mêmes clés en français et en anglais (`tests/phone-resources.test.mjs`).

## Les dossiers

- `android/app` : la page, l'écran, les réglages ; `android/backend` : le serveur, en Java pur, essayé sans Android.
- `devserver` : le même serveur en Node et un faux fournisseur ; `tests` : les essais ; `tools`, `scripts` : ce qui
  fabrique les listes d'essai, et copie la page dans l'app.

## Fabriquer et essayer

JDK 17 et les outils Android, puis, depuis la racine du dépôt :

```bash
pnpm nx build web --configuration=pwa
mobile-shell/scripts/bundle-pwa.sh dist/apps/web
cd mobile-shell/android && ./gradlew :backend:check :app:assembleRelease -PtestKey
```

`-PtestKey` signe avec la clé d'essai publique (`app/debug.keystore`), et la version finit par « -essai ». Sans lui, il
faut la vraie clé, par quatre variables : `TVSHELL_KEYSTORE_PATH`, `TVSHELL_KEYSTORE_PASSWORD`, `TVSHELL_KEY_ALIAS`,
`TVSHELL_KEY_PASSWORD` ; sinon la fabrication s'arrête. L'app vise Android 16, accepte Android 14 et plus, pour une
seule puce (`arm64-v8a`).

- `./gradlew :backend:check` : les onze suites du serveur.
- `node mobile-shell/tests/release-key.mjs` : la fabrication refuse sans la clé.
- `node mobile-shell/tools/check-apk.mjs <app.apk>` : lit l'app construite et la refuse si elle demande un accord ou
  porte un service qui n'est pas dans `tools/apk-rights.json`, si elle dit ou montre « IPTVnator », s'il manque une
  licence. `ANDROID_HOME` donné ; ses essais : `node --test mobile-shell/tools/*.test.mjs`.
- `node --test mobile-shell/tests/*.test.mjs` : le manifeste, le serveur en Node et le faux fournisseur.
- `node mobile-shell/tests/android-bridge.mjs emulator-5554` (et les trois autres `android-*.mjs`) : sur un téléphone
  simulé, l'app déjà posée, `ANDROID_HOME` donné.
