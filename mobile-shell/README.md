# Aurora pour un téléphone Android

L'app de téléphone : la version navigateur d'Aurora (`apps/web`) dans une page Android, servie par un petit
serveur Java contenu dans l'app (`http://127.0.0.1:43330`, jamais ouvert au réseau). Elle ne passe pas par le PC.

Elle part de l'app de télé d'IPTVnator ([tv-shell](../tv-shell/README.md)), dont le mode d'emploi décrit encore
les morceaux communs ; `tv-shell/` ne change pas.

## Ce qui n'est pas comme dans `tv-shell/`

- **L'identifiant** : `aurora.app`. Il part chez chaque site avec chaque affiche (`X-Requested-With`) : il ne dit pas
  ce qu'est l'app. Le changer ferait une autre app, vide. Le code garde son nom à lui, `fr.aurora.telephone` : une
  commande `adb` nomme donc les deux, `aurora.app/fr.aurora.telephone.ui.MainActivity`.
- **L'identité de la page** est celle du téléphone, sans rien d'ajouté ; sa largeur aussi : plus de largeur forcée, de
  `tv.js` ni de touches de télécommande.
- **Le manifeste** est celui d'un téléphone : ni lanceur de télé, ni bannière, ni permission de le tenir éveillé (celle
  que le lecteur de Google apporte est retirée), et jamais celle d'installer des apps : Google bloquerait la nôtre.
- **Les données** : rien ne sort par une sauvegarde, ni vers Google ni par la copie vers un autre téléphone
  (`res/xml/`) ; à la désinstallation, Android demande s'il faut les garder.

- **Le logo** est un seul dessin en tracés (`res/drawable/aurora_logo.xml`) : l'icône, l'écran de départ d'Android et la
  vue d'attente de l'app le montrent tous les trois, sans texte ni rond, sur la couleur de la page (`aurora_page`).
- **Les textes** disent « tu », les mêmes clés en français et en anglais (`tests/phone-resources.test.mjs`).

## Une classe par sujet

`MainActivity` fait la page, surveille son ouverture, l'endort et la réveille ; le reste est à une classe par sujet, toutes
des `PhonePart`, appelées à chaque moment de la vie de l'app (la liste : `PhonePart.java`). Changer un sujet, c'est changer
SA classe, sans toucher `MainActivity` ni `TvShellBridge` :

- `PhoneScreen` : l'écran, debout ou couché, et ce qu'Android montre autour ; `PhoneBack` : Retour ; `PhoneLock` : le cadenas ;
- `MediaButtons` (et son `MediaButtonsService`) : les boutons d'un casque et de l'écran verrouillé ; `SmallWindow` : la petite
  fenêtre par-dessus les autres apps ;
- `Reopen` : où la page se rouvre ; `SettingsCopy` : la copie des réglages hors de la page ; `CrashScreen` : pourquoi l'app
  s'est fermée ; `Vault` : le coffre ;
- `AppPage` : la page « L'app » des Réglages ;
- `AppUpdate` : une version plus neuve, de la page ou de l'app ; `CalmMode` : la page calmée quand le téléphone chauffe ou se vide ;
- `PhoneNetwork` : le réseau du téléphone, le seul endroit qui le connaît ;
- `PosterCache` : la place des affiches gardées (100 Mo, dès la version 151 de la page d'Android) ;
- `TextSize` : la taille des caractères du téléphone, suivie jusqu'à 130 % (le texte seul, jamais les cadres ni les icônes) ;
- `SaveFile` : un fichier de la page, écrit où on veut par la fenêtre « Enregistrer » d'Android (la sauvegarde, `phone-save-file.ts`) ;
- `SharedList` : « Partager » d'une autre app : un texte, un lien ou le fichier d'une liste ouvre « Ajouter une source », déjà
  rempli (`phone-shared-list.ts`) ; rien ne s'ajoute seul ;
- `WebLinks` : une adresse hors de l'app (un lien touché, ou « openLink ») ; « openTrailer », une bande-annonce que YouTube
  refuse à la page : elle s'ouvre chez lui, ou la recherche des autres quand il ne la lit pas non plus (`YouTubeVideo`).

**L'app et la page se parlent dans les deux sens** (`assets/tvshell/phone.js`) :

- la page dit `AuroraPhone.tell('nom', …)` ; un nom que `TvShellBridge` ne connaît pas va à `onOrder` de chaque classe ;
- l'app dit `app.tell("nom", …)` ; la page l'entend dans l'évènement `aurora:app` de `window` (`detail: { order, args }`).

**Retour se sait avant le geste** : Android montre l'accueil sous le doigt quand l'app n'a rien à faire de Retour. Ce qui
s'ouvre dans la page (une feuille, un panneau du lecteur, le cadenas) le demande tant que c'est ouvert (`takePhoneBack`,
`libs/shared/interfaces`) ; la page dit alors « takesBack », et l'app lui rend Retour par « takeBack » : le dernier ouvert
répond. Sinon : sortir du plein écran, un pas en arrière, puis l'accueil du téléphone, l'app restant ouverte (Android seul
fermerait celle que son écran d'accueil n'a pas ouverte : « Ouvrir » après l'installation, « Gérer l'espace »). Tant que les
commandes du lecteur sont là, « keepEdges » garde à sa barre les deux bords où commence le geste Retour.

**Le cadenas du lecteur tient tout le téléphone** (`PhoneLock` ; la page dit « lock »), sans rien demander, en deux couches. Les
barres d'Android s'effacent et l'écran ne tourne plus ; un doigt qui glisse ne fait que les remontrer un instant. Et une app qui
se voit encore a le droit de se rouvrir : Accueil ne fait que rétrécir le film dans la petite fenêtre, les récentes le montrer dans
sa carte (Android n'en dit rien, que la main perdue sur l'écran), et Aurora reprend l'écran un moment après. Un appel, lui, passe.
Ce qu'il ne tient pas : les notifications, tirées en deux fois du haut.
Sans petite fenêtre (refusée dans les réglages d'Android), Android épingle l'app : il le demande à chaque fois, et « Non, merci »
laisse la première couche seule. En rendant le téléphone, il peut alors montrer son écran de verrouillage : c'est son réglage
« Demander le code avant de retirer l'épingle », aucune app ne le change.

**Cachée, la page s'arrête pour de vrai** : à `onStop()` (une autre app, l'écran éteint), l'app dit « leave » ; la page coupe ses
vidéos aussitôt, attend ce qu'on lui a confié (évènement `aurora:leave`, `detail.waitUntil(promesse)` : écrire, envoyer), puis
répond « quiet », et ses minuteries s'arrêtent. Sans réponse en 20 secondes, elles s'arrêtent quand même. Un film ou une chaîne
qui se reconnecte s'arrête aussi (`web-player-cut-returns.ts`) : rien ne repart app cachée. L'écran partagé et la
petite fenêtre n'arrêtent rien : la page y est encore visible.

**L'app fermée se rouvre où elle en était** (`Reopen`) : le même écran, ses pas en arrière, la liste à sa place, avec son tri,
« Non vus » et sa plateforme, et le film en pause à sa seconde, sans aucun son. Fermée par Android une fois cachée, fermée devant toi (une panne, la batterie vide) ou sa page
morte : le même enregistrement sert aux trois, tenu à jour tant que la page vit (deux fichiers hors de toute sauvegarde). Une mise à
jour, de l'app ou du moteur de page d'Android, la rouvre aussi où elle était, et le compte des pannes repart de zéro. La page dit
ses pas par « steps » (`phone-steps.ts`), le film par « film » (`phone-app-film.ts`) ; la suivante les reçoit avant son premier
script (`AuroraReopenSteps`, `AuroraReopenFilm`), refait ses pas elle-même, puis reprend le film (`phone-reopen.ts`). Rendus par
Android (`restoreState`), ils seraient autant de pages à relire : Retour serait lent, et couperait le film en petit. Tant qu'aucun
doigt n'a touché la page, son moteur ne compte pas ces pas-là : elle répond pour eux (« stepsBehind », « stepBack »). Glissée hors
des récentes, « Forcer l'arrêt », ou fermée deux fois de suite en moins d'une minute : l'Accueil. Trois fois : l'écran d'erreur,
fait sans la page, qui offre de vider les images et de partager le rapport (`CrashScreen`). Les réglages changés, pas
enregistrés, ne sont pas dans ce fichier : la page les garde elle-même (`settings-phone-draft.ts`, `localStorage`), et la page des
Réglages suivante les remet, avec sa barre « Enregistrer » ou « Annuler ».

**Pourquoi l'app s'est fermée se lit dans le diagnostic** (`Crashes`) : sa propre panne, écrite avant qu'Android la ferme (la
date, la version, l'erreur, sans adresse ni compte), et la raison qu'Android garde de la dernière fermeture. Le rapport ne part
que par « Partager le rapport ».

**« L'app » est une page des Réglages d'Aurora** (`AppPage`, `settings-phone-app-section.component.ts`), dans l'app seulement : la
place prise, le lecteur à ouvrir quand Aurora ne lit pas, le carnet (rien n'est envoyé), et « Partager le rapport ». La page demande
« askApp », l'app répond « appState » ; ce qu'Android ne dit pas n'y est pas, et la page n'a pas sa ligne. Un réglage part aussitôt
(« setApp », le nom et la valeur) : l'app le garde, pas la page. « Gérer l'espace », dans les réglages d'Android, ouvre cette page au
lieu de tout effacer. « clearData » efface tout, après une question posée par Android lui-même ; la page part AVANT ses données :
vivante, elle les réécrirait. L'écran d'erreur a le même bouton : quand la page ne s'ouvre plus, « Gérer l'espace » n'y mène pas.

**Android peut vider la page** quand la place manque, d'un bloc et sans le dire, et une page dans une app n'a pas le droit de
demander à garder ses données. L'app en tient donc une copie dans ses fichiers, scellée par le coffre (`SettingsCopy`, `Vault`,
`phone-copy.ts`) : les comptes, les réglages, les favoris, l'historique ; le catalogue et les fiches TMDB se redemandent, et une liste de chaînes trop grosse pour un message (4 Mo) n'y est
pas. Elle est refaite chaque fois que l'app est cachée (« keepCopy »). La page qui s'ouvre sans ce qu'elle avait la demande
(« askCopy »), remet ce qui manque avant de démarrer, et recommence ; une copie qu'elle n'a pas pu lire n'est jamais écrasée.
Sur un port de secours, la page se remplit de la copie, sans y écrire. « Effacer les données » l'efface avec le reste.

**La connexion à la sauvegarde Firebase reste dans le coffre d'Android** (`Vault`, `phone-vault.ts`), jamais son mot de passe :
un seul fichier, scellé par une clé qu'Android garde et ne donne à personne, pas même à l'app. La clé d'Android n'en scelle
jamais qu'une autre, faite pour ce fichier : la puce est lente, et la copie de la page peut peser 4 Mo. La page le remplit (« keepVault »,
l'app répond « vaultKept » une fois qu'elle l'a relu) et le redemande au démarrage (« askVault », réponse « vault »). Sur de rares
téléphones, Android perd cette clé : l'app répond qu'il n'y a rien, et les Réglages disent « Reconnecte ta sauvegarde » ; les
comptes, eux, sont toujours là. « Effacer les données » vide le coffre et jette sa clé.

**Les titres que les PC ont trouvés français** (« N'afficher que le français ») viennent de la même sauvegarde, lue par la page :
le téléphone ne refait pas cette écoute, ce seraient des heures de batterie. Une fois par jour au plus, en Wi-Fi, quand rien ne joue et que
personne ne touche l'écran, elle lit la branche `heard` (environ 10 Mo) un compte et un type à la fois (`phone-heard.ts`), et n'en
garde que les titres français, sous la ligne même du PC (`HEARD_FRENCH_PREFIX`). Les listes du fournisseur les montrent alors comme
celles du PC : sous « Aussi en français » si leur catégorie est d'une autre langue, jamais à côté de leur copie française
(`provider-heard-rows.ts`). Une lecture ratée laisse ceux d'avant et recommence une heure après. Un compte supprimé emporte les siens.

Les titres arrivés depuis, que le PC éteint n'a pas vus, l'app les écoute elle-même (4.8, `provider-listening.ts`), juste après cette
lecture du jour et par la règle du PC : un nom qui dit « français » se montre aussitôt, puis la fiche du titre est lue chez le
fournisseur, jamais son flux ; deux à la fois, 400 ms après chacune. Ses limites à elle : les titres arrivés depuis 30 jours au plus,
200 par jour et par compte, les plus neufs d'abord ; en Wi-Fi, l'app à l'écran, rien ne joue, revu avant chaque fiche ; après un échec,
une seule à la fois et deux minutes d'attente (la garde du petit serveur se ferme à deux silences en deux minutes), et plus rien après
cinq de suite. Ce qu'elle a lu tient dans `aurora:phone-listened:<compte>` jusqu'à ce qu'un PC l'ait lu.

**Une adresse porte le mot de passe du compte** (`Secrets`) : copiée dans la page, elle passe par l'app (« copySecret »), qui la
marque « sensible » ; la bulle d'Android montre des points. Dans les récentes, l'image de l'app est vide sur Comptes et sur
Sauvegarde, et là seulement. Les captures d'écran marchent partout.

**Le premier dessin n'attend rien** : le moteur de la page et le petit serveur démarrent à côté (`ShellApp`) ; la page est faite
quand les trois sont là. Un autre port est une autre adresse : une page neuve, jamais l'ancienne déplacée.

**L'écran** (`PhoneScreen`) : debout partout ; le grand lecteur tourne avec le téléphone (la page dit « player ») ; une vidéo en
plein écran se couche d'elle-même. L'heure se voit partout sauf dans le grand lecteur, qui garde la barre du bas ; le plein
écran cache les deux. La place de l'heure et de l'encoche se garde une seule fois : par l'app autour de la page, par la page dans
le lecteur couché (`_phone-notch.scss`) ; celle du bas et du clavier est à la page. Un moteur de page d'avant le 144 ne lui en dit
rien : l'app garde alors tout elle-même.

**Une liste du fournisseur est gardée une seule fois** (la plus grosse de Hugo : 106 623 films, 44 Mo) : dans les morceaux où
elle est arrivée, vérifiée au passage (`JsonCheck`), servie à la page depuis eux. Chacune a droit au quart de la mémoire de
l'app ; une liste M3U, lue comme un texte, au huitième. La page qui n'attend plus (« Arrêter la synchronisation ») ferme sa
connexion : le téléchargement s'arrête aussi chez le fournisseur (`Caller`).

**Le petit serveur ne répond qu'à sa page** : toute app du téléphone peut joindre `127.0.0.1`. Un code neuf à chaque
lancement (`PageKey`) est posé en cookie juste avant d'ouvrir la page (`MainActivity.show()`) ; sans lui, tout est refusé (403),
les fichiers de la page compris. Un essai qui parle au serveur passe donc par la page.

**Un film au son Vorbis passe par le petit serveur** (`/film`, `FilmRelay` et `VorbisLength`) : Chrome 161 ne sait plus combien
dure un morceau de ce son, et jette ceux dont le film ne le dit pas (sept sur huit dans un film de mkvmerge). L'app écrit cette
durée au début du film, dans la place vide qui suit ses pistes ; le reste passe tel quel, sur une seule connexion à la fois.
La page joue toujours le premier son d'un film et ne sait pas nommer les autres : avant de le charger, elle demande donc la liste
(`/film/tracks`, sur la connexion qui sert ensuite au film, rendue au bout de 2 secondes si elle ne vient pas), choisit par la
règle du PC (`phone-film-sounds.ts`), et l'app met ce son-là en premier (`&sound=`, `FilmStart`). En changer rouvre le film à sa seconde.
Ses sous-titres, que Chrome ne montre pas non plus, se lisent au passage, sans une connexion de plus (`FilmBlocks`, `FilmSubtitles`) :
la page les demande chaque seconde (`/film/subtitles`) et les montre comme ceux d'un film que le PC relaie ; ceux d'un DVD sont des
images (`/film/subtitle/<numéro>.png`, `DvdPicture`). Ceux d'un Blu-ray ne se lisent pas encore : le menu dit qu'il y en a.

**Un `.mkv` que la page saurait lire** y perdrait ses autres sons et ses sous-titres. Avant de le charger, elle demande combien il en
a (`/film/languages`) ; dès qu'il y a deux sons ou un sous-titre, cette connexion est rendue aussitôt (le compte n'a qu'une place) et
c'est le lecteur d'Android qui ouvre le film, avec ses menus (`phone-films.ts`, `countsFirst`). Rien à choisir : la page le lit par
`/film`, sur cette même connexion (en ouvrir une seconde coûtait 100 ms avant la première image), et chez son fournisseur les fois
d'après, sans plus rien demander. Sans réponse, la page le joue comme avant.

**Un fournisseur qui prend la question, puis n'envoie rien** : au bout de 12 secondes, comme sur le PC, la page passe à l'autre
version du film s'il y en a une. Les deux demandes ci-dessus portent sa patience (`&patience=12`) et répondent alors « rien ne vient » ;
la page rend la place (`/film/leave`), ou redemande, et l'app attend encore sur la même connexion : un fournisseur lent n'est jamais
demandé deux fois. Le lecteur d'Android, lui, dit dans chaque rapport si quelque chose arrive (`heard`, `FilmWeight`).

**Pourquoi un titre ne se lit pas** : après un échec, et seulement là, la page le demande au petit serveur, qui demande au
fournisseur (`StreamProbe`, sans le PC) : personne ne laisse entrer, un refus, un film sans un octet, ou rien de su.

**Une version plus neuve** (`AppUpdate`, et `PageStore` dans `android/backend`) : dix secondes après l'ouverture, puis une fois
par heure au plus, l'app lit `aurora.json` sur GitHub, signé par la clé de l'app ; signé par une autre, il est refusé
(`SignedUpdate`). **La page se remplace seule** : son zip arrive à côté (`files/page/`) et s'ouvre avec la page suivante que l'app
fait, au prochain lancement ou au retour après 30 minutes cachée, jamais sous celle qui est ouverte. Elle est à l'essai tant
qu'elle n'a pas dit « prête » : pas prête en 12 secondes à l'écran, ou fermée avec l'app, celle d'avant revient aussitôt ; au
deuxième raté, elle n'est plus jamais ouverte. Même quand elle marche, celle d'avant reste à côté : « Revenir à la version d'avant »
(« pageBefore », dans « L'app » et sur l'écran d'erreur) la rouvre, et celle qu'on quitte ne revient plus, la suivante si. **L'app, elle, se propose seulement**, une fois par jour au plus, quand son code
Android a changé : le navigateur la télécharge, Android l'installe. Revenir à la page d'avant suppose que la base des listes n'a
pas changé de forme : le jour où `libs/shared/interfaces/src/lib/indexed-db.config.ts` passe à la version 2, y penser d'abord.

**Les boutons et la petite fenêtre** (`MediaButtons`, `SmallWindow`) : la page d'une app n'a pas de `navigator.mediaSession` ;
`phone.js` lui en donne une, que le lecteur remplit comme dans un navigateur (`controls-media-keys.ts`). La page redit « media »
(le titre, la place, ce qui suit) et « video » (où est l'image, sans ses bandes noires) quand ils changent, jamais à chaque
seconde. L'app en fait la carte d'Android : `PagePlayer` y tient la place de la vidéo, sans jamais demander le son à Android ; la
page le tient déjà, et le film s'arrêterait et repartirait sans fin. App cachée, la carte reste 10 minutes au plus, puis revient avec
elle ; app ou petite fenêtre à l'écran, elle reste. Cachée, l'app ne peut pas s'ouvrir d'elle-même (Android l'interdit) : la carte
n'a plus de bouton, la toucher ouvre l'app et relance le film.
Des écouteurs débranchés, le téléphone qui sonne ou un appel qui commence : « pause ». L'appel fini, Android rend le son et le
moteur de la page relancerait le film seul ; `phone.js` n'accepte alors que les départs demandés par la page (C643). Une alarme, ou
une autre app qui prend le son, fait de même sans que l'app le sache : une pause que la page n'a pas demandée compte comme un appel.
La petite fenêtre rétrécit l'app entière ; la page y montre sa vidéo seule, sans la déplacer (elle se rechargerait) : un `popover`
la dessine par-dessus. « smallWindow » l'ouvre ; « smallWindowAuto » dit si elle s'ouvre seule quand on quitte l'app, film en pause
compris ; jamais pour un film fini, ni pendant un appel, ni quand l'app ouvre elle-même un choix de fichier sur un film en pause.
Android l'ouvre d'après la dernière chose dite : le film fermé juste avant de quitter l'app, elle s'ouvrirait vide et y resterait. La
page le voit et dit « smallWindowEmpty » ; l'app la range aussitôt.

**Un film que la page ne sait pas lire est joué par Android** (`FilmPlayer`, `PhoneFilm` ; dans la page, `phone-player/`) : un son
DTS ou TrueHD, une image qu'elle refuse. L'image d'Android est une fenêtre à part, SOUS la page, à la place du `<video>` ; la page
devient transparente là, et ses boutons, ses menus et ses sous-titres restent au-dessus. La page numérote ses films et ses ordres
(« engine ») ; l'app répond par tout ce qu'elle sait. Media3 ne redemande jamais un film de lui-même : la page demande d'abord si
la place est libre. Il lit par le moteur réseau d'Android (`HttpEngine`) : un film quitté rend sa connexion aussitôt, même quand
son fournisseur ne dit plus rien. Ses sous-titres, l'app les lit et la page les écrit (`phone-video-lines.ts`) : `lines`, les mots
du moment, ou `pictures`, l'image d'un Blu-ray et sa place ; « delay » les décale. Le format d'image est celui de la page : quand
les bords sont coupés pour remplir, « video » dit aussi où va l'image entière (`whole`), et Android la dessine là. « Agrandie »
coupe juste les barres noires du film, comme au PC : la page demande « photo », une petite image du film seul (`FilmPhoto`), ou d'une
place de la page pour un film qu'elle joue elle-même mais n'a pas le droit de lire, et elle y mesure les barres (`picture-bars.ts`).
Le petit lecteur se voit par un trou de la page (« video » dit `mini`) ; glissé, ce trou a un peu d'avance sur l'image, et
derrière elle ses propres bords étirés (`FilmEdges`) s'y voient à la place du noir ; sous un doigt seulement : au repos, ils se
verraient partout où la page n'est pas, quand le clavier vient et s'en va.

**Un film donné à un autre lecteur y part à sa place** (`ExternalPlayer`, `OtherPlayerActivity`) : VLC, MX Player et le lecteur de
Samsung lisent la minute qu'on leur dit, chacun dans son mot. Google Photos n'en lit aucun : il reçoit un film qui part de là tout
seul (`FilmProvider`, `ResumedFilm`), les octets du fournisseur servis au fur et à mesure, avec quelques-uns à nous qui disent où
sont les choses. Un .mkv garde tout le film derrière, pour reculer ; un .mp4 ne recule pas avant sa place. Le compte n'en a qu'une :
Aurora lâche son film avant de préparer l'autre, et « Lecture » le redemande au retour. Pas prêt en 5 s, d'une autre sorte, ou
sans un son que ce téléphone sache lire (le lecteur prend l'heure du son : l'image attendrait sa place, l'heure à 0:00), le film
part par son adresse, comme pour les autres. Un .mp4 aussi, pour un Photos d'avant la 7.67 : il tournerait parfois en rond.

**Une chaîne rend sa connexion dès que l'app est cachée** (`phone-live-connection.ts`) : en pause, son moteur téléchargerait
encore, et un compte n'a souvent qu'une connexion. Au retour, celle qui jouait repart au direct ; celle en pause attend
« Lecture ». Dans les deux cas, le compte est demandé avant : quelqu'un a pu prendre la place, et une 2e lecture couperait
la sienne. Nos propres arrêts des 6 dernières minutes, que le fournisseur compte encore, sont ôtés du compte. Un film garde
sa source et sa place. Un appel pris sans quitter l'app, ou des écouteurs débranchés, font la même chose au bout de 30 secondes :
« Lecture » demande le compte, puis la chaîne repart à son présent ; une pause voulue garde ce qui est déjà reçu.
**Dans un tunnel** (`web-player-live-return.ts`), la chaîne coupée ne demande plus rien tant que le téléphone n'a pas de réseau,
et l'écran le dit. Le réseau revenu, le compte est demandé d'abord, puis elle repart seule. Le PC, lui, essaie toujours :
Windows peut se croire hors ligne à tort.

**Le mode calme** (`CalmMode`) : 10 % de batterie ou moins sans chargeur, « Économie d'énergie », ou le téléphone chaud. Une page
n'en sait rien : l'app le lui dit (« calm ») quand ça change, et à chaque page neuve. La page le lit dans `PHONE_CALM`, ses
feuilles dans la classe `phone-calm` : plus de flou, la vitrine à l'arrêt, aucune fiche demandée d'avance. Rien ne disparaît.

**Le réseau** (`PhoneNetwork`) : la page sait seulement qu'il y en a un. L'app lui dit (« network »), quand ça change et à chaque
page neuve : s'il mène à Internet (`none`, `signIn` pour un Wi-Fi d'hôtel pas encore ouvert, `unproven`, `internet`), s'il est
compté, si c'est celui d'un autre pays, si « Économiseur de données » est allumé, et si les gros envois attendent (`waits`). Un VPN
sur un Wi-Fi n'est pas compté, une 5G illimitée non plus. La page le lit par `heavyWaits()`, `savesData()` et `dataCosts()`
(`phone-network.ts`), jamais « Wi-Fi ou pas ». « Mettre à jour et télécharger en Wi-Fi seulement » (Réglages, L'app ; éteint d'origine, C729) fait attendre
les listes du catalogue, une page neuve et les téléchargements (`Films`) sur un réseau compté ; éteint, ils n'attendent plus qu'à
l'étranger et sous l'économiseur. Ce que Hugo demande lui-même (un film à regarder, « Préparer », la première ouverture d'un compte)
n'attend jamais.

Un second processus (`android:process`) relancerait `ShellApp`, donc un second serveur, sur un autre port, sans les données.

## Les dossiers

- `android/app` : la page, l'écran, les réglages ; `android/backend` : le serveur et la base de données du téléphone (`PhoneBase`, le SQLite que
  Google livre pour les apps), sans rien d’Android, essayés au PC.
- `android/decodertest` : l'écran d'essai du lecteur de Google (Media3) : ce que le téléphone sait lire, puis un film ou une
  chaîne, qui décode l'image et le son, et chaque saut à son heure (`Skips.java`, essayé dans `backend`), gardé
  d'une ouverture à l'autre (appui long sur l'icône d'Aurora) ; `android/decoders` : le décodeur des sons qu'un téléphone n'a pas.
- `devserver` : le même serveur en Node et un faux fournisseur ; `tests` : les essais ; `tools`, `scripts` : ce qui
  fabrique les listes d'essai, et copie la page dans l'app, le code du lecteur marqué pour que Chrome le prépare d'avance
  (`scripts/ready-player-code.mjs`).

## Fabriquer et essayer

JDK 17 et les outils Android, puis, depuis la racine du dépôt :

```bash
pnpm nx build web --configuration=pwa
mobile-shell/scripts/bundle-pwa.sh dist/apps/web
cd mobile-shell/android && ./gradlew :backend:check :app:assembleRelease -PtestKey
```

`-PtestKey` signe avec la clé d'essai publique (`app/debug.keystore`), et la version finit par « -essai ». Sans lui, il
faut la vraie clé, par quatre variables : `TVSHELL_KEYSTORE_PATH`, `TVSHELL_KEYSTORE_PASSWORD`, `TVSHELL_KEY_ALIAS`,
`TVSHELL_KEY_PASSWORD` ; sinon la fabrication s'arrête. L'app d'essai se ferme dès que son écran attend le réseau ou
une base de données (`ScreenThread.java`) : un essai la voit alors tomber, et sa panne dit où. L'app vise Android 16 (17 quand un vrai téléphone sous Android 17 y aura joué un film), accepte Android 14 et plus, pour une
seule puce (`arm64-v8a`).

- `./gradlew :backend:check` : les suites du serveur (`TestMain`).
- `node mobile-shell/tests/release-key.mjs` : la fabrication refuse sans la clé.
- `node mobile-shell/tools/check-apk.mjs <app.apk>` : lit l'app construite et la refuse si elle demande un accord ou
  porte un service qui n'est pas dans `tools/apk-rights.json`, si Google la bloquerait hors du Play Store (elle lit les SMS
  ou les notifications, ou porte un service d'accessibilité), si elle dit ou montre « IPTVnator », s'il manque une
  licence, si elle cherche ses mises à jour ailleurs que chez nous, ou si un morceau natif (le décodeur) ne s'ouvrirait pas
  sur un téléphone à pages de 16 Ko. `ANDROID_HOME` donné ; ses essais :
  `node --test mobile-shell/tools/*.test.mjs`.
- `node --test mobile-shell/tests/*.test.mjs` : le manifeste, le serveur en Node et le faux fournisseur.
- `node mobile-shell/tests/android-bridge.mjs emulator-5554` (et les autres `android-*.mjs`) : sur un téléphone
  simulé, l'app déjà posée, `ANDROID_HOME` donné. `android-decodertest.mjs` fabrique ses films avec `ffmpeg-static` et
  demande un téléphone qui donne les droits « root » (une image `google_apis`) ;
  `android-media-buttons.mjs` et `android-calm.mjs` n'ont pas besoin du faux fournisseur. `android-page-update.mjs` non plus :
  il demande la clé d'essai, « root », JDK 17 et le port 43390 libre, où il fait le faux GitHub. `android-asleep.mjs` compte ce
  que l'app coûte cachée, une minute ; `ASLEEP_SECONDS=660` attend aussi que les boutons d'un film en pause s'en aillent.
- `node mobile-shell/tools/measure-page-copy.mjs emulator-5554` : l'ouverture avec et sans la copie que la page d'Android
  garde de nos fichiers ; une mesure, elle ne refuse rien.
- `node mobile-shell/tools/measure-a55-session.mjs emulator-5554 [ouvertures] [parties]` : la séance du mois sur le
  Galaxy A55 que Google prête, en parties jouées seules ou ensemble (la liste est en tête du fichier) : les ouvertures, chaque
  écran touché au doigt, Films et 300 cartes défilés dans l'app et dans Chrome, la mémoire. Ni « root » ni `adb reverse`.
  Répétée d'abord ici en entier ; une mesure, elle ne refuse rien.
- `node mobile-shell/tests/android-counts.mjs emulator-5554` : le relevé de chaque version, avec son propre faux
  fournisseur : ce que l'app demande, les images qu'elle dessine, les cartes qu'elle garde. Un compte qui bouge refuse la
  version.
- `node mobile-shell/tools/judge-memory.mjs <nuits.json> <relevé>...` : la mémoire, la nuit. Douze passages de
  `android-counts.mjs` (trois téléphones neufs, quatre fois chacun) contre les dix nuits d'avant : 8 Mo de plus, il
  prévient ; 12, deux nuits de suite, il refuse. L'histoire est dans `<nuits.json>` ; une hausse voulue s'y écrit
  (`"wanted": "<pourquoi>"`, sur sa nuit) et devient la mesure.

## Publier une version plus neuve

L'app construite avec la vraie clé (`TVSHELL_VERSION_CODE` : les minutes du commit), les quatre variables encore là :

```bash
needs=$(( $(git log -1 --format=%ct -- mobile-shell/android ':!mobile-shell/android/backend/src/test') / 60 ))
java mobile-shell/tools/PackUpdate.java <app.apk> <numéro> $needs \
    https://github.com/TheTableDeNuit78/aurora/releases/download/app-<numéro>/ <dossier>
gh release create app-<numéro> <dossier>/* --repo TheTableDeNuit78/aurora --latest --title "Aurora <numéro>" --notes ""
```

`PackUpdate` fait trois fichiers : la page seule, une copie de l'app et `aurora.json`, puis les relit. Il refuse une app signée
par une autre clé, d'un autre numéro, ou qui regarde ailleurs. `needs` est le dernier changement du code Android : une app plus
vieille ne prend pas la page, elle propose l'app. L'app lit la version marquée « latest » : aucune autre ne doit l'être.
