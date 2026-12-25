// THROWAWAY (window 8, Dec 25): never on master. The witness of the PC (tools/aurora-speed/measure.cjs, demarrageDansLaPage, word for word),
// started before the page's own code, and the hour of each picture: both builds stay exactly as they are built.
(() => {
    if (window.top !== window || location.protocol !== 'file:') return;
    const { ipcRenderer } = require('electron');
    const pictures = [];
    let over = false;
    const each = (ms) => {
        pictures.push(ms);
        if (!over) requestAnimationFrame(each);
    };
    requestAnimationFrame(each);
function demarrageDansLaPage() {
    const vis = (e) => {
        if (!e || !e.isConnected) return false;
        const r = e.getBoundingClientRect();
        return (
            r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight
        );
    };
    const images = (min) =>
        [...document.querySelectorAll('.rails-page img')].filter(
            (i) =>
                vis(i) &&
                i.complete &&
                i.naturalWidth > 0 &&
                i.getBoundingClientRect().width >= min
        ).length;
    return new Promise((fin) => {
        const premierRegard = Math.round(performance.now());
        const r = {
            premierRegard,
            introPartie: null,
            introFinie: null,
            accueilContenu: null,
            accueilComplet: null,
        };
        let introVue = false;
        const tour = () => {
            const t = Math.round(performance.now());
            const intro = document.querySelector('.aurora-intro');
            if (intro) {
                introVue = true;
                if (
                    r.introPartie === null &&
                    intro.classList.contains('is-ready') &&
                    !intro.classList.contains('is-warming')
                )
                    r.introPartie = t;
            } else if (introVue && r.introFinie === null) r.introFinie = t;
            const introDite =
                r.introFinie !== null ||
                (!introVue && t - premierRegard > 5000);
            if (r.accueilContenu === null && images(60) >= 1)
                r.accueilContenu = t;
            if (r.accueilComplet === null && images(60) >= 5)
                r.accueilComplet = t;
            if (
                (introDite &&
                    r.accueilContenu !== null &&
                    r.accueilComplet !== null) ||
                t - premierRegard > 30000
            ) {
                r.url = location.href.replace(/^.*?#/, '#');
                fin(r);
            } else requestAnimationFrame(tour);
        };
        requestAnimationFrame(tour);
    });
}
    void demarrageDansLaPage().then((times) => {
        over = true;
        let longest = null;
        let at = null;
        if (times.introPartie !== null && times.introFinie !== null)
            for (let i = 1; i < pictures.length; i++) {
                if (pictures[i] < times.introPartie) continue;
                if (pictures[i - 1] > times.introFinie) break;
                const gap = pictures[i] - pictures[i - 1];
                if (longest !== null && gap <= longest) continue;
                longest = gap;
                at = pictures[i - 1];
            }
        const less = matchMedia('(prefers-reduced-motion: reduce)').matches;
        ipcRenderer.send('aurora-depart', {
            ...times,
            at,
            longest,
            origine: performance.timeOrigin,
            vue: `${innerWidth}x${innerHeight}, animations ${less ? 'réduites' : 'normales'}`,
        });
    });
})();
