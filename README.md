# Aurora

![L'icône d'Aurora](apps/web/src/assets/icons/favicon.256x256.png)

Un lecteur IPTV pour Windows : tes playlists M3U, tes comptes Xtream Codes et
tes portails Stalker / Ministra au même endroit, pour regarder le direct, les
films et les séries, et reprendre là où tu t'es arrêté.

Aurora est un **lecteur** : il ne fournit ni chaîne, ni playlist, ni abonnement.

## Ce qu'il fait

- **Le direct :** les chaînes par groupe, la recherche, les favoris, le guide
  des programmes (XMLTV) et le replay.
- **Les films et les séries :** les affiches, les saisons, l'historique, la
  reprise, et les fiches TMDB avec ta propre clé.
- **Les téléchargements :** les films et les épisodes, à regarder hors ligne.
- **Un seul lecteur**, le même partout, avec sa petite fenêtre.

La liste entière : [docs/features.md](docs/features.md). Les touches :
[docs/keyboard-shortcuts.md](docs/keyboard-shortcuts.md).

## Au téléphone et sur un autre ordinateur

L'app du PC peut [servir Aurora](docs/server.md) aux appareils de la maison, qui
l'ouvrent dans leur navigateur. Ce que le navigateur ne sait pas faire y est dit.

Il y a aussi un client pour la télé ([apps/tv](apps/tv/README.md)) et une app
Android qui embarque la version du navigateur
([tv-shell](tv-shell/README.md)), encore à l'essai. L'app de téléphone commence
dans [mobile-shell](mobile-shell/README.md).

## Développer

- [Construire et lancer](docs/development/README.md) : Node, pnpm, l'app du PC et
  celle du navigateur.
- [La carte des docs](docs/maintenance/agent-context-map.md) : quel contrat lire
  avant de toucher à quoi ; les règles sont dans [AGENTS.md](AGENTS.md).

## Licence

Aurora est construite sur le code d'[IPTVnator](https://github.com/4gray/iptvnator),
de 4gray, sous [licence MIT](LICENSE.md). Le nom et le logo d'IPTVnator ne sont pas
compris dans cette licence : Aurora a les siens ([TRADEMARK.md](TRADEMARK.md)).

Les fiches des films et des séries viennent de [TMDB](https://www.themoviedb.org), et
leurs plateformes (Netflix, Disney+…) de [JustWatch](https://www.justwatch.com), par TMDB.
