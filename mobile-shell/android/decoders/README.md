# Le décodeur de sons en plus

`media3-ffmpeg-lgpl` 1.11.0-1 : les sons que le téléphone ne sait pas lire (DTS, DTS-HD, TrueHD), et l'AC-3 et l'E-AC-3 si
un téléphone ne les a pas. Le lecteur de Google (Media3) ne s'en sert que pour ceux-là.

- **D'où il vient** : <https://github.com/vertualstars/media3-ffmpeg-lgpl/releases/tag/v1.11.0-1>, pris le 22 décembre 2026.
  Il n'est dans aucun dépôt Maven, un seul auteur le tient et une seule version est sortie : il est gardé ici.
- **Son empreinte** (SHA-256), celle de sa fiche de fabrication, revue par `tests/decodertest.test.mjs` :
  `f68bafba6ac81b106e63e80370feb0af78d3b5cd14f0873747fc480fdbb429ba`
- **Il va avec Media3 1.11.0, exactement.** Changer l'un sans l'autre peut l'arrêter en plein film.
- **Sa licence** : FFmpeg n7.1.5, LGPL 2.1 ou plus récente, sans rien de GPL ; le reste, Apache 2.0. Ses sources, non modifiées,
  sont dans la même publication (`ffmpeg-n7.1.5-src.tar.gz`). L'écran d'essai le dit en bas, et
  l'app porte le texte (`assets/tvshell/LGPL-2.1.txt`). **Quand l'app est publiée, cette archive part avec elle, au même
  endroit** (LGPL 2.1, § 4) : un lien vers la page d'un autre ne suffit pas, elle peut disparaître.
- **Il ne lit que des sons.** Une image que le téléphone ne sait pas lire demanderait NextLib (24,9 Mo, GPL 3).
