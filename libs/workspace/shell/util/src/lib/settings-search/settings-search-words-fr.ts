/**
 * The words a person types for each row, in French, beside the English ones
 * of the entries (Hugo, 29 Dec 2026, #3214: « voir si d'autre reglage
 * n'arrive pas a trouve en ecritvant certain mot »). Apart from the entries:
 * one line per row, so a new row without its words is seen at once (the
 * registry spec refuses it).
 *
 * The phone app goes by no PC any more: « serveur », « pc » and « connexion
 * au pc » lead there to its Firebase backup, which took the PC's place.
 */
const WORDS: Readonly<Record<string, string>> = {
    // Général
    language: 'langue, langage, français, anglais, traduction, traduire',
    'startup-behavior':
        'démarrage, démarrer, ouverture, ouvrir, lancement, lancer, première page, page de départ, reprendre, dernier écran, dernière page',
    'startup-window-mode':
        'fenêtre, plein écran, grand écran, agrandir, maximiser, taille de la fenêtre, démarrage, ouverture, lancement, F11',
    'show-french-content-only':
        'VF, étranger, étrangère, pays, anglais, arabe, langues, filtrer, filtre, cacher, catégories',
    'xtream-update-period':
        'actualiser, rafraîchir, ajouts, récents, mettre à jour, catalogue, automatique',
    'strip-country-prefix':
        'nom de chaîne, noms des chaînes, pays, préfixe, étiquette, FR, nettoyer, enlever',
    'show-live-section-titles':
        'séparateurs, titres, catégories, chaînes, lignes, dièse, cacher',
    'one-line-per-channel':
        'chaînes, doublons, qualités, regrouper, en double, plusieurs fois, SD, UHD',
    'show-stalker-portals':
        'portails, adresse mac, boîtier, box, MAG, type de compte',
    'wait-during-games':
        'jeux, jeux vidéo, gaming, parties, lag, ralentir, performance, téléchargements, mise à jour',
    'portal-connectivity-guard':
        'serveur, fournisseur, réseau, connexion, panne, coupure, indisponible, réessayer, hors ligne, bloqué',
    'hidden-titles':
        'cachés, cacher, films masqués, chaînes masquées, séries masquées, montrer, remettre, récupérer',
    'error-report':
        'erreurs, bogue, plantage, planter, problème, aide, copier, logs',

    // Apparence
    'cover-size':
        'affiche, affiches, jaquette, pochette, vignette, images, grille, colonnes, grand, petit, agrandir, zoom, taille des affiches',
    'cover-titles':
        'titre, titres, noms, texte, légende, affiche, jaquette, sous les images',
    'bar-order':
        'menu, ranger, déplacer, trier, haut, barre du haut, organiser, changer l’ordre',

    // Lecture
    'web-player-shared-controls':
        'boutons, lecteur, barre du lecteur, commandes, contrôles',
    'show-captions':
        'sous-titres, soustitres, texte, malentendant, sourd, VOSTFR',
    'subtitles-when-muted':
        'sous-titres, soustitres, muet, silence, couper le son, son coupé, volume, sans son, sourdine',
    'subtitles-after-back':
        'sous-titres, soustitres, reculer, recul, retour en arrière, revenir, réécouter',
    'detail-trailer-backdrop':
        'bande-annonce, bandes-annonces, teaser, extrait, arrière-plan, automatique, fiche',
    'series-autoplay':
        'épisode suivant, prochain épisode, enchaîner, automatique, lecture automatique, suite, saison, continuer',
    'player-up-next-rail':
        'à suivre, épisodes, liste des épisodes, colonne, suivant, prochain',
    'player-up-next-card':
        'à suivre, épisode suivant, prochain épisode, fin, générique, petite carte',
    'fullscreen-channel-panel':
        'plein écran, zapper, changer de chaîne, liste, chaînes, épisodes, panneau, bord',
    'vod-auto-failover':
        'source, secours, panne, autre version, remplacer, basculer, erreur, ne démarre pas, lien mort',
    'preferred-audio-language':
        'son, langue, doublage, doublé, voix, français, anglais, version française, version originale, piste',
    'preferred-subtitle-language':
        'sous-titres, soustitres, langue, traduction, français, anglais, piste',
    'film-picture-format':
        'image, écran, étirer, remplir, bandes noires, barres noires, 16/9, 4/3, recadrer, agrandir, ratio, film, films',
    'series-picture-format':
        'image, écran, étirer, remplir, bandes noires, barres noires, 16/9, 4/3, recadrer, agrandir, ratio, série, épisode',
    'channel-picture-format':
        'image, écran, étirer, remplir, bandes noires, barres noires, 16/9, 4/3, recadrer, agrandir, ratio, chaîne, direct, télé, TV',
    'stream-format':
        'flux, coupures, saccades, ça coupe, buffer, chargement, compatibilité, chaînes, direct',

    // Guide TV
    'epg-enabled':
        'guide, programme, programmes, programme télé, télé, TV, ce soir, émissions, désactiver, replay',
    'epg-view-mode':
        'guide, affichage, frise, liste, présentation, programme télé',
    'epg-offset':
        'guide, heure, horaire, décalage, heure d’été, heure d’hiver, fuseau, retard, avance, mauvaise heure',
    'epg-sources':
        'guide, source, lien, adresse, fichier, ajouter, actualiser, XML',
    'prefer-uploaded-epg': 'guide, priorité, préférer, fournisseur, source',
    'epg-clear-data':
        'guide, effacer, vider, supprimer, programmes, nettoyer, mémoire, place',

    // Accueil
    'show-dashboard':
        'accueil, page d’accueil, écran d’accueil, enlever l’accueil, première page',
    'dashboard-hero':
        'accueil, bannière, grande image, à la une, en-tête, affiche du haut',
    'dashboard-rail-continue-watching':
        'accueil, rangée, reprendre, reprise, continuer, en cours, pas fini, commencé',
    'dashboard-rail-live-favorites':
        'accueil, rangée, favoris, chaînes favorites, étoile, préférées',
    'dashboard-rail-recent-live':
        'accueil, rangée, dernières chaînes, récentes, historique, télé',
    'dashboard-rail-favorite-vod':
        'accueil, rangée, favoris, films favoris, séries favorites, étoile, préférés',
    'dashboard-rail-xtream-added':
        'accueil, rangée, nouveautés, nouveaux, ajouts, derniers ajouts, récents',
    'dashboard-rail-upcoming':
        'accueil, rangée, calendrier, sortie, sorties, prochains épisodes, à venir, agenda, planning',
    'dashboard-rail-tmdb-trending':
        'accueil, rangée, tendances, populaire, à la mode, top, semaine',
    'dashboard-rail-tmdb-recommendations':
        'accueil, rangée, suggestions, conseils, proposer, idées',
    'dashboard-rail-order':
        'accueil, ranger, trier, déplacer, organiser, changer l’ordre, position',

    // Métadonnées
    'tmdb-enable':
        'fiches, résumé, résumés, synopsis, acteur, acteurs, notes, images, affiches, informations, infos, casting, réalisateur',
    'tmdb-api-key': 'clé, clef, jeton, code, compte TMDB',
    'tmdb-m3u-vod-details': 'films, liste, playlist, fiches',
    'age-rating-country':
        'âge, limite d’âge, enfant, enfants, interdit, moins de 12, moins de 16, moins de 18, CNC, pays',
    'tmdb-cache':
        'vider, effacer, mémoire, place, espace, nettoyer, images, stockage, poids',

    // Sauvegarde et données
    'firebase-backup':
        'sauvegarde, sauvegarder, restaurer, récupérer, synchroniser, en ligne, nuage, serveur, PC, ordinateur, connexion au PC, relier, connecter, se connecter, déconnecter, se déconnecter, mot de passe, mot de passe oublié, MDP, e-mail, mail, adresse, identifiants, comptes, favoris, historique, relire',
    'firebase-backup-pc':
        'sauvegarde, sauvegarder, restaurer, récupérer, synchroniser, en ligne, nuage, téléphone, autre PC, connecter, se connecter, déconnecter, se déconnecter, mot de passe, mot de passe oublié, changer le mot de passe, MDP, e-mail, mail, identifiants, clé web, comptes, favoris, historique, envoyer',
    'lost-phone':
        'téléphone perdu, téléphone volé, tablette perdue, perdre, voler, égaré, verrouiller, verrouillage à distance, bloquer, effacer à distance, localiser, retrouver',
    'import-export-data':
        'sauvegarde, fichier, exporter, importer, restaurer, copier, transférer, changer de PC, récupérer, comptes',
    'remove-all-playlists':
        'supprimer, effacer, tout supprimer, remise à zéro, réinitialiser, vider, comptes, repartir de zéro',

    // L’app du téléphone
    'phone-small-window':
        'petite fenêtre, fenêtre flottante, image dans l’image, incrustation, multitâche, par-dessus',
    'phone-other-player':
        'autre lecteur, lecteur externe, ne marche pas, erreur, lire ailleurs',
    'phone-player':
        'lecteur, lecteur externe, choisir, par défaut, autre lecteur',
    'phone-wifi-only':
        'Wi-Fi, données mobiles, data, réseau, étranger, itinérance, consommation, mise à jour, internet',
    'phone-space':
        'espace, stockage, mémoire, place, poids, taille, vider, vider les images, effacer, nettoyer, Go, Mo',
    'phone-log':
        'numéro de version, mémoire, consommation, données, forfait, journal, dernière ouverture, Wi-Fi, mois',
    'phone-trouble':
        'panne, problème, bug, plantage, planter, rapport, partager, diagnostic, débogage, ancienne version, version d’avant, revenir en arrière, PC, câble, aide, relevé, copier',
    'phone-clear-data':
        'effacer, supprimer, tout supprimer, remise à zéro, réinitialiser, vider, repartir de zéro',

    // Serveur
    'hosted-server':
        'serveur, téléphone, portable, tablette, partager, Wi-Fi, réseau, adresse, QR code, relier, connecter, connexion, navigateur, PC',
    'source-server':
        'serveur, PC, ordinateur, connexion, connecter, relier, adresse, code, synchroniser, déconnecter',
};

/** The French words of a row; none for an unknown one. */
export function frenchSettingWords(id: string): readonly string[] {
    return WORDS[id]?.split(', ') ?? [];
}
