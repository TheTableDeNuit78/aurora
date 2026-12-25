// La 5, 22 déc. 2026 — un geste du lecteur et sa mesure, DANS la page (chaque fonction y est envoyée en texte : rien d'extérieur).
// Le geste compte quand ses DEUX effets sont là : celui de la vidéo (elle s'arrête, change de vitesse, de son, de place) et celui de l'écran
// (l'icône, la case cochée, le panneau). Au format de la sonde de la 1 (measure-gestes.cjs), que faire-plafonds.cjs lit :
//   « contenu »    : la 1re image où tout l'effet attendu est là ;  « apresImage » : cette image est peinte ;
//   « complet »    : la dernière image où une animation du lecteur courait encore ; null si elle court toujours 4 s après ;
//   « longues »    : les blocages de plus de 50 ms de la page pendant le geste, en ms.
// L'effet attendu déjà là AVANT le geste : une erreur, jamais un temps.
'use strict';

/** La souris sur l'image, pour que les commandes soient là comme sous une vraie main. Rend si elles se voient. */
function revelerDansLaPage() {
    const v = document.querySelector('app-web-player-view video');
    if (!v) return false;
    const b = v.getBoundingClientRect();
    const x = b.left + b.width / 2;
    const y = b.top + b.height / 3;
    const sur = document.elementFromPoint(x, y) || v;
    for (const d of [0, 4])
        sur.dispatchEvent(
            new PointerEvent('pointermove', {
                bubbles: true,
                composed: true,
                pointerId: 1,
                pointerType: 'mouse',
                isPrimary: true,
                button: -1,
                clientX: x + d,
                clientY: y,
            })
        );
    return !!document.querySelector('.player-controls__bar--visible');
}

/**
 * Ce qui est plus bas que la fenêtre se fait défiler jusqu'à l'écran, comme par une main, AVANT le temps mesuré (la 1, 24 déc. 2026 : le format, tout en
 * bas des réglages, était « rien à toucher »). Déjà à l'écran : rien ne bouge. Rend s'il a fallu.
 */
function amenerDansLaPage(sur) {
    const tous = [...document.querySelectorAll(sur)]
        .map((e) => [e, e.getBoundingClientRect()])
        .filter(([, r]) => r.width > 0 && r.height > 0);
    if (
        !tous.length ||
        tous.some(
            ([, r]) =>
                r.bottom > 0 &&
                r.top < innerHeight &&
                r.right > 0 &&
                r.left < innerWidth
        )
    )
        return false;
    tous[0][0].scrollIntoView({ block: 'nearest', behavior: 'instant' });
    return true;
}

/**
 * sur : ce qu'on touche ; par : 'clic' (par défaut), 'image' (la souris sur l'image), 'souris' (elle bouge dessus), 'curseur' (valeur) ; touche : au clavier.
 * glisse : [dx, dy], tenu par son haut et tiré d'autant ; il a suivi quand il a fait la moitié du chemin, et se lâche une fois le temps pris.
 * puisHauteur : après la case cochée, la 1re image de l’autre qualité (« hauteur », en ms ; 15 s au plus).
 * media : l'effet dans la vidéo ; vu / parti : ce sélecteur se voit, ou plus ; coche : l'élément touché se coche.
 */
function gesteDansLaPage({
    geste,
    sur,
    par,
    touche,
    valeur,
    lacher,
    media,
    vu,
    parti,
    coche,
    glisse,
    autreNiveau,
    puisHauteur,
    delai,
}) {
    const place = (e) => {
        if (!e || !e.isConnected) return false;
        const r = e.getBoundingClientRect();
        return (
            r.width > 0 &&
            r.height > 0 &&
            r.bottom > 0 &&
            r.top < innerHeight &&
            r.right > 0 &&
            r.left < innerWidth
        );
    };
    const vis = (e) => {
        if (!place(e)) return false;
        for (let n = e; n && n !== document.body; n = n.parentElement) {
            const s = getComputedStyle(n);
            if (
                s.visibility === 'hidden' ||
                s.display === 'none' ||
                Number(s.opacity) < 0.05
            )
                return false;
        }
        return true;
    };
    const voir = (sel) => [...document.querySelectorAll(sel)].some(vis);
    // La même balise passe du grand lecteur au petit : elle se relit à chaque image.
    const lire = () => document.querySelector('app-web-player-view video');
    const pisteDe = (v) =>
        [...(v.audioTracks ?? [])].findIndex((p) => p.enabled);
    // Les sous-titres montrés : leur nom et la seconde de leur première ligne (un décalage la bouge). Rien : ''.
    const sousTitreDe = (v) =>
        [...(v?.textTracks ?? [])]
            .filter((p) => p.mode === 'showing')
            .map((p) => `${p.label}@${p.cues?.[0]?.startTime ?? '-'}`)
            .join(' ');
    const ligneMontree = (v) =>
        [...(v?.textTracks ?? [])].some(
            (p) => p.mode === 'showing' && p.activeCues?.length > 0
        );
    const etat = (v) => ({
        sousTitre: sousTitreDe(v),
        pause: v?.paused,
        vitesse: v?.playbackRate,
        volume: v?.volume,
        muet: v?.muted,
        piste: v ? pisteDe(v) : null,
        place: v?.currentTime,
        forme: v?.dataset.pictureFormat ?? '',
        hauteur: v?.videoHeight,
        plein: !!document.fullscreenElement,
        fenetre: !!document.pictureInPictureElement,
    });
    const v0 = lire();
    const avant = etat(v0);
    // Les images que la vidéo présente APRÈS le geste : combien, et la seconde du film de la dernière.
    let images = 0;
    let seconde = null;
    let suivie = null;
    let fini = false;
    const suivre = (v) => {
        if (!v || v === suivie) return;
        suivie = v;
        const une = (_, m) => {
            images++;
            seconde = m.mediaTime;
            if (!fini && v === suivie) v.requestVideoFrameCallback(une);
        };
        v.requestVideoFrameCallback(une);
    };
    const MEDIA = {
        arrete: (v) => !!v && v.paused,
        joue: (v) => !!v && !v.paused && images > 0,
        vitesse: (v) => !!v && v.playbackRate !== avant.vitesse,
        son: (v) =>
            !!v && (v.volume !== avant.volume || v.muted !== avant.muet),
        piste: (v) => !!v && pisteDe(v) >= 0 && pisteDe(v) !== avant.piste,
        // Une image de l'autre endroit est à l'écran : 4 s au moins d'écart, plus rien ne cherche.
        place: (v) =>
            !!v &&
            !v.seeking &&
            seconde !== null &&
            Math.abs(seconde - avant.place) >= 4,
        // D'autres sous-titres, ou les mêmes décalés, une ligne à l'écran ; coupés : plus aucun.
        sousTitre: (v) =>
            !!v && sousTitreDe(v) !== avant.sousTitre && ligneMontree(v),
        sansSousTitre: (v) =>
            !!v && avant.sousTitre !== '' && sousTitreDe(v) === '',
        forme: (v) => !!v && (v.dataset.pictureFormat ?? '') !== avant.forme,
        plein: () => !!document.fullscreenElement !== avant.plein,
        fenetre: () => !!document.pictureInPictureElement !== avant.fenetre,
        aucune: (v) => !v,
    };
    if (media && !MEDIA[media])
        return Promise.resolve({
            ecran: geste,
            erreur: `effet inconnu : ${media}`,
        });
    let element = null;
    if (sur) {
        let tous = [...document.querySelectorAll(sur)].filter(place);
        // Une autre qualité que celle qui joue : l'app choisit seule celle du départ.
        if (autreNiveau)
            tous = tous.filter(
                (e) => !e.textContent.includes(String(avant.hauteur))
            );
        element = tous[0] ?? null;
        if (!element)
            return Promise.resolve({
                ecran: geste,
                absent: true,
                erreur: `rien à toucher : ${sur}`,
            });
        if (element.disabled)
            return Promise.resolve({ ecran: geste, erreur: `inerte : ${sur}` });
    }
    if (coche && element.getAttribute('aria-checked') !== 'false')
        return Promise.resolve({
            ecran: geste,
            erreur: 'déjà cochée avant le geste',
        });
    const gauche = element?.getBoundingClientRect().left;
    const fait = () =>
        (!glisse ||
            (element.isConnected &&
                Math.abs(element.getBoundingClientRect().left - gauche) >=
                    Math.abs(glisse[0]) / 2)) &&
        (!media || MEDIA[media](lire())) &&
        (!vu || voir(vu)) &&
        (!parti || !voir(parti)) &&
        // Une option recréée garde son texte : l'élément touché peut avoir quitté la page.
        (!coche ||
            element.getAttribute('aria-checked') === 'true' ||
            (!element.isConnected &&
                [
                    ...document.querySelectorAll(
                        '[role="radio"][aria-checked="true"]'
                    ),
                ].some(
                    (e) => e.textContent.trim() === element.textContent.trim()
                )));
    if (fait())
        return Promise.resolve({
            ecran: geste,
            erreur: 'l’effet attendu est déjà là avant le geste',
        });
    suivre(v0);

    const LECTEUR =
        'app-web-player-view, app-player-controls, [data-testid="mini-desktop"], app-portal-inline-player';
    // La barre du temps glisse tant que le film avance : ce n'est pas l'effet du geste.
    const TOUJOURS = 'app-player-timeline, .mini-desk__progress';
    const anime = () =>
        document.getAnimations().some((a) => {
            const e = a.effect?.target;
            return (
                a.playState === 'running' &&
                e &&
                a.effect.getComputedTiming().endTime !== Infinity &&
                e.closest(LECTEUR) &&
                !e.closest(TOUJOURS)
            );
        });
    return new Promise((fin) => {
        const r = {
            ecran: geste,
            contenu: null,
            apresImage: null,
            complet: null,
            longues: [],
        };
        let t0 = 0;
        let bouge = null;
        const ms = () => performance.now() - t0;
        const blocages = new PerformanceObserver((l) => {
            for (const e of l.getEntries())
                if (e.startTime + e.duration > t0)
                    r.longues.push(Math.round(e.duration));
        });
        blocages.observe({ entryTypes: ['longtask'] });
        let lacher2 = null;
        const finir = (erreur) => {
            fini = true;
            lacher2?.();
            blocages.disconnect();
            if (erreur) r.erreur = erreur;
            fin(r);
        };
        const tour = () => {
            const t = ms();
            suivre(lire());
            if (r.contenu === null) {
                if (fait()) {
                    bouge = r.contenu = Math.round(t);
                    const canal = new MessageChannel();
                    canal.port1.onmessage = () =>
                        (r.apresImage = Math.round(ms()));
                    canal.port2.postMessage(0);
                } else if (t > (delai ?? 8000))
                    return finir(
                        `l’effet attendu n’est jamais venu (${(delai ?? 8000) / 1000} s)`
                    );
            } else {
                if (
                    puisHauteur &&
                    r.hauteur === undefined &&
                    lire()?.videoHeight !== avant.hauteur
                )
                    r.hauteur = Math.round(t);
                if (anime()) bouge = Math.round(t);
                const calme = t - bouge > 400;
                if (calme && r.complet === null) r.complet = bouge;
                if (puisHauteur && r.hauteur === undefined) {
                    if (t > 15000)
                        return finir(
                            'l’image n’a pas changé de qualité (15 s)'
                        );
                } else if (
                    (calme && r.apresImage !== null) ||
                    t > r.contenu + 4000
                )
                    return finir();
            }
            requestAnimationFrame(tour);
        };
        const souris = (nom, x, y, plus = {}) =>
            new PointerEvent(nom, {
                bubbles: true,
                composed: true,
                cancelable: true,
                pointerId: 1,
                pointerType: 'mouse',
                isPrimary: true,
                clientX: x,
                clientY: y,
                ...plus,
            });
        const b = v0?.getBoundingClientRect();
        const [x, y] = b
            ? [b.left + b.width / 2, b.top + b.height / 3]
            : [0, 0];
        const dessous =
            par === 'image' || par === 'souris'
                ? document.elementFromPoint(x, y)
                : null;
        if (
            (par === 'image' || par === 'souris') &&
            !v0?.closest('app-web-player-view')?.contains(dessous)
        )
            return finir('quelque chose couvre l’image');
        t0 = performance.now();
        if (glisse) {
            const e = element.getBoundingClientRect();
            const [gx, gy] = [e.left + e.width / 2, e.top + e.height / 4];
            const tenir = (nom, d, plus) =>
                element.dispatchEvent(
                    souris(nom, gx + d * glisse[0], gy + d * glisse[1], plus)
                );
            tenir('pointerdown', 0, { button: 0, buttons: 1 });
            tenir('pointermove', 1, { button: -1, buttons: 1 });
            lacher2 = () => tenir('pointerup', 1, { button: 0 });
        } else if (touche)
            document.body.dispatchEvent(
                new KeyboardEvent('keydown', {
                    ...touche,
                    bubbles: true,
                    composed: true,
                    cancelable: true,
                })
            );
        else if (par === 'souris')
            dessous.dispatchEvent(souris('pointermove', x, y, { button: -1 }));
        else if (par === 'image') {
            dessous.dispatchEvent(
                souris('pointerdown', x, y, { button: 0, buttons: 1 })
            );
            dessous.dispatchEvent(souris('pointerup', x, y, { button: 0 }));
            dessous.dispatchEvent(
                souris('click', x, y, { button: 0, detail: 1 })
            );
        } else if (par === 'curseur') {
            element.value = String(valeur);
            element.dispatchEvent(new Event('input', { bubbles: true }));
            // La barre du temps ne saute qu'au lâcher.
            if (lacher)
                element.dispatchEvent(new Event('change', { bubbles: true }));
        } else element.click();
        if (touche)
            document.body.dispatchEvent(
                new KeyboardEvent('keyup', {
                    ...touche,
                    bubbles: true,
                    composed: true,
                    cancelable: true,
                })
            );
        requestAnimationFrame(tour);
    });
}

/**
 * « Charger un fichier de sous-titres » ouvre la fenêtre de Windows : la page lui rend tout de suite un fichier de 1 500 lignes, une toutes les 0,2 s,
 * comme un vrai film. Le temps mesuré est donc celui de l'app : lire le fichier, poser ses lignes, montrer la première.
 */
function fichierDansLaPage() {
    const heure = (s) =>
        `00:${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(3).padStart(6, '0').replace('.', ',')}`;
    const lignes = Array.from(
        { length: 1500 },
        (_, i) =>
            `${i + 1}\n${heure(i / 5)} --> ${heure((i + 1) / 5)}\nLigne ${i + 1} du film de mesure\n`
    );
    const clic = HTMLElement.prototype.click;
    HTMLInputElement.prototype.click = function () {
        if (this.type !== 'file') return clic.call(this);
        const choix = new DataTransfer();
        choix.items.add(new File([lignes.join('\n')], 'mesure.srt'));
        this.files = choix.files;
        this.dispatchEvent(new Event('change', { bubbles: true }));
    };
}

module.exports = {
    revelerDansLaPage,
    amenerDansLaPage,
    gesteDansLaPage,
    fichierDansLaPage,
};
