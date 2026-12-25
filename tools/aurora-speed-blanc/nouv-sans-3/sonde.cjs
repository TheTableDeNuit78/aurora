// La 3, 24 déc. 2026 — 5-MOLETTE-CHAQUE-ECRAN-F3 : les images perdues quand Hugo fait tourner la molette, sur CHAQUE écran de l'app. Jusqu'ici Films et Séries
// seulement (listes/measure-listes.cjs, ../molette/). Dans L'EXE, sur le bureau caché, avec la copie du profil (remise à chaque passage).
// Un écran ouvert, 2 s de calme, puis au milieu de la fenêtre (ou de « point ») : la molette vers le bas, vers le haut, vers le bas (déjà vu), un cran de 100 px
// toutes les 25 ms, 50 crans au plus. Pour chacun, dans la page, image par image :
//   - « perdu » : les ms au-delà du rythme normal (le milieu de 30 images au repos, prises juste avant) ; « lentes » : les images de plus de 1,5 fois ce rythme ;
//   - « longues » : les images de travail de plus de 50 ms, dites par Chromium ; « temps » : le travail du fil de l'affichage pendant le geste ;
//   - « boite » : ce qui a défilé ; « flous » : les flous de fond visibles, et les affiches de 600 (la fonction de la 8).
// RIEN CHEZ LE FOURNISSEUR par la sonde : aucune chaîne, aucun film, aucun épisode joué ; le Direct et une fiche s'ouvrent comme les verrous les ouvrent.
// Une copie branchée à la sauvegarde en ligne : refusée, code 4.
//   node sonde.cjs <port> <sortie.json> [--sans-animations]      node sonde.cjs --liste
//   TRACE=1 : la trace de Chromium en plus (ses temps ne se comparent pas aux autres).  ECRANS='<motif>' : ces écrans seulement.
//   JUGER_CORRIGES=1 : la page dit si les corrections essayées (corriges.cjs) y sont ; CORRIGE=1 : elles sont posées d'abord.
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const La8 = require('./la8.cjs')
const T = (id) => `[data-test-id="${id}"]`
const onglet = (cle) => `${T(`bar-tab-${cle}`)}, ${T(`rail-more-tab-${cle}`)}`
const CARTE = 'app-grid-list mat-card:not(.grid-card--tile)'
const TITRE = 'app-content-hero .details__title'
const CHAMP = '#workspace-shell-search-input'
const DIALOGUE = 'mat-dialog-container'
const GUIDE = 'app-epg-guide'
const CHAINE = `app-grid-list ${T('channel-tile-title')}`
const TUILES = T('live-view-toggle')
const Flux = require('./flux.cjs')
const CRANS = 50
// Tirée de la sonde de la 3 par faire.cjs (la 7) : FACON à la place de CORRIGE, voir facons.cjs
const Facons = require('./facons.cjs')

// va : le clic qui ouvre ; adresse : par l'adresse, comme le bouton « Nouveautés › » ; fiche : une fiche sûre de la copie (choisir-fiches.cjs de la 4) ;
// mot : tapé dans la recherche ; rien : le même écran que celui d'avant. jusqua : ce qui doit se voir. point : où poser la souris (le milieu de la fenêtre sinon).
// ferme : ce qu'Échap ferme après. chaine : une chaîne choisie d'abord, son flux arrêté avant de partir (le compte n'a qu'une place, elle est à Hugo) : sans elle,
// le bouton du Guide est éteint (xtream-live-guide.service.ts, « available »). facultatif : absent de ce compte, il se dit sans compter pour une erreur.
const ECRANS = [
  { ecran: 'accueil', nom: 'Accueil', va: T('bar-brand'), jusqua: '.rails-page img' },
  { ecran: 'films', nom: 'Films (le témoin)', va: onglet('movies'), jusqua: CARTE },
  { ecran: 'films-colonne', nom: 'Films, la colonne des catégories', jusqua: '.nav-list', point: '.nav-list', facultatif: true },
  { ecran: 'series', nom: 'Séries', va: onglet('series'), jusqua: CARTE },
  { ecran: 'fiche-film', nom: 'La fiche d’un film', fiche: 'film', jusqua: TITRE, puis: `${T('tmdb-saga')} .similar-card` },
  { ecran: 'acteur', nom: 'La page d’un acteur', va: '.person--clickable', defiler: true, jusqua: 'app-actor-view h1' },
  { ecran: 'fiche-serie', nom: 'La fiche d’une série', fiche: 'serie', jusqua: TITRE, puis: 'app-episode-item' },
  { ecran: 'direct-tuiles', nom: 'Direct, les tuiles', va: onglet('live'), jusqua: '.channel-tile-name' },
  { ecran: 'direct-categories', nom: 'Direct, la fenêtre des catégories', va: `${T('live-manage-categories')}:not([disabled])`, jusqua: '.category-management .category-item', ferme: DIALOGUE },
  { ecran: 'guide', nom: 'Guide TV', chaine: CHAINE, va: `${T('xtream-epg-guide')}:not([disabled])`, jusqua: '.epg-guide-row__block', point: '.epg-guide__viewport', ferme: GUIDE },
  { ecran: 'direct-liste', nom: 'Direct, en liste', va: `${T('live-view-toggle')} button[aria-pressed="false"]`, jusqua: 'app-grid-list' },
  { ecran: 'favoris', nom: 'Favoris', va: onglet('favorites'), jusqua: 'app-content-card' },
  { ecran: 'historique', nom: 'Historique', va: onglet('history'), jusqua: '.hist-row' },
  { ecran: 'telechargements', nom: 'Téléchargements, sur le disque', va: onglet('downloads'), jusqua: T('downloads-tabs'), puisVa: T('downloads-tab-disk'), puisJusqua: T('downloads-disk') },
  // Avant Nouveautés : la loupe y est éteinte (workspace-shell-search.service.ts, SEARCHES_ACTIVE_ACCOUNT ne la nomme pas)
  { ecran: 'recherche', nom: 'Recherche (« star »)', mot: 'star', jusqua: 'app-search-layout .results-container .content-card__activation' },
  { ecran: 'nouveautes', nom: 'Nouveautés', semer: true, adresse: 'workspace/new-titles', jusqua: `${T('new-titles-page')} mat-card` },
  { ecran: 'reglages', nom: 'Réglages, le sommaire', va: T('bar-settings'), jusqua: T('settings-page-header') },
  { ecran: 'reglages-apparence', nom: 'Réglages, Apparence', va: T('settings-section-appearance'), jusqua: T('cover-titles-toggle') },
]
const GESTES = { bas: { sens: 1, nom: 'vers le bas' }, haut: { sens: -1, nom: 'vers le haut' }, rebas: { sens: 1, nom: 'vers le bas, déjà vu' } }
const MESURES = { TaskDuration: 'travail', ScriptDuration: 'code', LayoutDuration: 'miseEnPage', RecalcStyleDuration: 'styles' }

/**
 * Avant de défiler, dans la page : la boîte qui défile sous la souris, 30 images au repos, puis le guet des images part.
 * Rend où poser la souris et de combien de crans tourner ; « passe » : rien à défiler ici, ce n'est pas une erreur.
 */
function preparer({ ecran, jusqua, point, sens, crans, premier, fenetres }) {
  const dire = (e) => [e.localName, ...e.classList].join('.').slice(0, 90)
  const defile = (e) => e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)
  const visible = (e) => e.getBoundingClientRect().height > 0
  const non = (plus) => Promise.resolve({ ecran, ...plus })
  const restee = fenetres.find((f) => [...document.querySelectorAll(f)].some(visible))
  if (restee) return non({ erreur: `une fenêtre d’avant est restée ouverte : ${restee}` })
  const cible = point && [...document.querySelectorAll(point)].find(visible)
  if (point && !cible) return non({ passe: `rien à cet endroit : ${point}` })
  const r = cible?.getBoundingClientRect()
  const x = r ? r.left + r.width / 2 : innerWidth / 2
  const y = r ? (Math.max(r.top, 0) + Math.min(r.bottom, innerHeight)) / 2 : innerHeight / 2
  let boite = window.__boiteMolette
  if (premier) {
    boite = document.elementFromPoint(x, y)
    while (boite && !defile(boite)) boite = boite.parentElement
    window.__boiteMolette = boite
    if (!boite) return non({ passe: 'cet écran ne défile pas à cette taille de fenêtre' })
  } else if (!boite?.isConnected) return non({ erreur: 'ce qui défilait n’est plus dans la page' })
  const reste = sens > 0 ? boite.scrollHeight - boite.clientHeight - boite.scrollTop : boite.scrollTop
  if (reste < 100) return non(premier ? { passe: `moins d’un cran à défiler (${Math.round(reste)} px)` } : { erreur: `plus rien à défiler dans ce sens (${Math.round(reste)} px)` })
  const s = { boite, images: [], repos: 0, longues: [], fini: false, depart: boite.scrollTop, voulu: Math.min(crans * 100, reste) }
  // La boîte trouvée est-elle bien celle de l'écran voulu ? Dit, jamais deviné
  s.ailleurs = !(boite.matches(jusqua) || boite.querySelector(jusqua) || boite.closest(jusqua))
  window.__molette = s
  if (window.PerformanceObserver?.supportedEntryTypes?.includes('long-animation-frame')) {
    s.travail = new PerformanceObserver((l) => s.longues.push(...l.getEntries().map((e) => Math.round(e.duration))))
    s.travail.observe({ type: 'long-animation-frame' })
  }
  return new Promise((pret) => {
    const tour = (t) => {
      s.images.push(t)
      if (s.images.length === 31) {
        s.repos = 31
        pret({ ecran, x, y, crans: Math.ceil(s.voulu / 100), boite: dire(boite) })
      }
      if (!s.fini) requestAnimationFrame(tour)
    }
    requestAnimationFrame(tour)
  })
}

/** La fin du défilement, dans la page : 400 ms sans bouger (8 s au plus), puis ce qui s'est vu pendant. */
function conclure({ ecran }) {
  const s = window.__molette
  return new Promise((fin) => {
    let y = s.boite.scrollTop
    let calme = performance.now()
    const debut = calme
    const guetter = () => {
      const t = performance.now()
      if (s.boite.scrollTop !== y) {
        y = s.boite.scrollTop
        calme = t
      }
      if (t - calme < 400 && t - debut < 8000) return requestAnimationFrame(guetter)
      s.fini = true
      s.travail?.disconnect()
      const ecarts = (images) => images.slice(1).map((im, i) => im - images[i])
      const repos = ecarts(s.images.slice(0, s.repos)).sort((a, b) => a - b)
      const normale = repos[Math.floor(repos.length / 2)]
      const pendant = ecarts(s.images.slice(s.repos - 1))
      const arrondi = (x) => Math.round(x * 10) / 10
      const r = {
        ecran,
        parcouru: Math.round(Math.abs(y - s.depart)),
        voulu: Math.round(s.voulu),
        images: pendant.length,
        normale: arrondi(normale),
        plusLongue: arrondi(Math.max(...pendant)),
        lentes: pendant.filter((e) => e > 1.5 * normale).length,
        perdu: Math.round(pendant.reduce((somme, e) => somme + Math.max(0, e - normale), 0)),
        longues: s.longues,
        hauteur: s.boite.scrollHeight,
        elements: document.getElementsByTagName('*').length,
      }
      if (s.ailleurs) r.ailleurs = true
      if (r.parcouru < s.voulu * 0.7) r.erreur = `la molette n’a fait défiler que ${r.parcouru} px sur ${r.voulu}`
      delete window.__molette
      fin(r)
    }
    requestAnimationFrame(guetter)
  })
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms))

/** Un geste de molette, avec le travail du fil de l'affichage, et la trace si elle est demandée. */
async function tourner(page, e, trace) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const lire = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]))
  const evenements = []
  if (trace) {
    cdp.on('Tracing.dataCollected', ({ value }) => {
      for (const x of value) evenements.push(x)
    })
    const includedCategories = ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'devtools.timeline.frame', 'disabled-by-default-devtools.timeline.frame', 'toplevel', 'cc', 'gpu', 'viz', 'blink', 'disabled-by-default-devtools.timeline.invalidationTracking']
    await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { recordMode: 'recordAsMuchAsPossible', includedCategories } })
  }
  let r = null
  try {
    const ou = await page.evaluate(preparer, e)
    if (ou.x === undefined) return ou
    const avant = await lire()
    await page.mouse.move(ou.x, ou.y)
    // Un cran toutes les 25 ms ou un peu plus, sans attendre la page : une page lente ne ralentit pas le doigt
    const envois = []
    for (let i = 0; i < ou.crans; i++) {
      envois.push(page.mouse.wheel(0, e.sens * 100))
      await pause(25)
    }
    await Promise.all(envois)
    r = { ...(await page.evaluate(conclure, e)), boite: ou.boite }
    const apres = await lire()
    r.temps = Object.fromEntries(Object.entries(MESURES).map(([de, a]) => [a, Math.round((apres[de] - avant[de]) * 1000)]))
    r.fois = { miseEnPage: apres.LayoutCount - avant.LayoutCount, styles: apres.RecalcStyleCount - avant.RecalcStyleCount }
    await page.mouse.move(1, 1)
    return r
  } finally {
    if (trace) {
      const fini = new Promise((ok) => cdp.once('Tracing.tracingComplete', ok))
      await cdp.send('Tracing.end')
      await fini
      if (r) Object.assign(r, { trace: La8.resumer(evenements), vues: compter(evenements), places: Facons.places(evenements) })
    }
    await cdp.detach()
  }
}

/** Les images vraiment montrées et sautées à l'écran, si cette version de Chromium les dit dans sa trace. */
function compter(evenements) {
  const n = { montrees: 0, sautees: 0 }
  for (const e of evenements) {
    if (e.name === 'DrawFrame') n.montrees++
    if (e.name === 'DroppedFrame') n.sautees++
  }
  return n
}

/** Le premier élément qu'on voit, touché ; un onglet passé sous « ⋯ » : l'ouvrir d'abord. */
async function toucher(page, sur, defiler) {
  for (let i = 0; i < 60; i++) {
    for (const l of await page.locator(sur).all())
      if (await l.isVisible().catch(() => false)) {
        if (defiler) {
          await l.evaluate((e) => e.scrollIntoView({ block: 'center', inline: 'center' }))
          await pause(600)
        }
        return l.evaluate((e) => e.click())
      }
    if (i === 10 && (await page.locator(T('rail-more')).isVisible().catch(() => false))) await page.locator(T('rail-more')).click()
    await pause(100)
  }
  throw new Error(`rien à toucher : ${sur}`)
}

/** Ouvrir l'écran, hors de tout temps mesuré. */
async function ouvrir(page, e, { fiches, nouveautes }) {
  const attendre = (s) => page.locator(s).first().waitFor({ state: 'visible', timeout: 20000 })
  if (e.fiche) {
    await require('../../../fenetre-4-travail/serie-5/gestes-fiche/measure-fiches.cjs').ouvrirFiche(page, e, fiches())
  } else if (e.mot) {
    const champ = page.locator(CHAMP)
    await champ.focus()
    await champ.fill(e.mot)
    await champ.press('Enter')
  } else if (e.adresse) {
    if (e.semer)
      await page.evaluate((liste) => {
        localStorage.setItem('xtream-new-titles-list', JSON.stringify(liste))
        dispatchEvent(new Event('xtream-new-titles-list'))
      }, nouveautes())
    await page.evaluate((a) => {
      const la = location.href.replace(/workspace\/.*$/, a)
      if (la === location.href) throw new Error('adresse inattendue')
      history.pushState(null, '', la)
      dispatchEvent(new PopStateEvent('popstate', { state: null }))
    }, e.adresse)
  } else if (e.va) {
    if (e.chaine) {
      const flux = await Flux.arreterLesFlux(page)
      await toucher(page, e.chaine)
      await Flux.attendreLeCalme(page, flux)
      if (flux.partis) throw new Error('un flux est parti chez le fournisseur')
    }
    await toucher(page, e.va, e.defiler)
  }
  await attendre(e.jusqua)
  if (e.puisVa) {
    await toucher(page, e.puisVa)
    await attendre(e.puisJusqua)
  }
  await pause(2000)
}

/** Échap sur la fenêtre ouverte par l'écran, puis son départ attendu ; après le Guide, même raté, la chaîne choisie se referme aussi : les tuiles reviennent. */
async function fermerFenetre(page, sur) {
  const la = page.locator(sur).first()
  const echap = (e) => e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }))
  try {
    await la.evaluate(echap, null, { timeout: 5000 })
    await la.waitFor({ state: 'hidden', timeout: 5000 })
    await pause(500)
  } finally {
    if (sur === GUIDE && !(await page.locator(TUILES).first().isVisible())) await Flux.revenir(page, TUILES)
  }
}

const e_nouveautes = 'nouveautes'
const court = (x) => String(x.message).split('\n')[0].slice(0, 200)

async function mesurer(port, sortie, sansAnimations, profil) {
  const trace = process.env.TRACE === '1'
  const suite = ECRANS.filter((e) => new RegExp(process.env.ECRANS || '').test(e.ecran))
  const { chromium } = require('@playwright/test')
  let nav = null
  for (let i = 0; i < 240 && !nav; i++) nav = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => pause(250))
  if (!nav) throw new Error(`CDP ${port} jamais prêt (60 s)`)
  let page = null
  for (let i = 0; i < 240 && !page; i++) {
    page = nav.contexts()[0]?.pages().find((p) => p.url().startsWith('file://'))
    if (!page) await pause(250)
  }
  const fermer = async (code) => {
    // Le code AVANT de fermer : la connexion coupée laisse la promesse sans réponse, et node rendrait 0
    process.exitCode = code
    const cdp = await nav.newBrowserCDPSession()
    await cdp.send('Browser.close').catch(() => undefined)
    process.exit()
  }
  if (!page) {
    console.error('aucune page file:// de l’app')
    return fermer(1)
  }
  await page.waitForLoadState('domcontentloaded')
  if (sansAnimations) await page.emulateMedia({ reducedMotion: 'reduce' })
  const facon = Facons.lire(process.env.FACON)
  await Facons.poserDans(page, facon)
  await page.waitForFunction((s) => document.querySelector(s) && !document.querySelector('.aurora-intro'), T('bar-brand'), { timeout: 60000 })
  await pause(4000)
  // Lues dans la copie du profil, seulement quand un écran les demande
  const base = {
    fiches: () => require('../../../fenetre-4-travail/serie-5/gestes-fiche/choisir-fiches.cjs').choisir(path.join(profil, 'databases', 'iptvnator.db')),
    nouveautes: () => require('./suite-5.cjs').listeNouveautes(profil),
  }
  const vue = await page.evaluate(() => ({ largeur: innerWidth, hauteur: innerHeight, dpr: devicePixelRatio }))
  const resultat = { facon, port, sansAnimations, avecTrace: trace, debut: new Date().toISOString(), vue, etapes: [] }
  const noter = (r) => {
    resultat.etapes.push(r)
    console.log(JSON.stringify({ ...r, trace: undefined, tour: 1 }))
    const dit = r.prix
      ? `le prix : ${JSON.stringify(r.prix)}`
      : r.geste && !r.erreur && `${r.geste} : perdu ${r.perdu}, travail ${r.temps?.travail}, mise en page ${r.temps?.miseEnPage} en ${r.fois?.miseEnPage}, styles ${r.temps?.styles} en ${r.fois?.styles}, ${r.parcouru} px${r.places ? ` ; ${r.places}` : ''}`
    if (dit) console.log(JSON.stringify({ ecran: r.ecran, tour: 1, passe: dit }))
  }
  // La façon absente ou mal posée, ou une carte qui n'a pas sa hauteur : une erreur, jamais un chiffre
  const payer = (prix) => {
    if (prix) noter({ ecran: e_nouveautes, prix })
    return null
  }
  for (const e of suite) {
    const rate = await Facons.ouvrirAvecSonPrix(page, e, () => ouvrir(page, e, base), facon).then(payer, court)
    if (rate) {
      noter(e.facultatif ? { ecran: e.ecran, passe: rate } : { ecran: e.ecran, erreur: `pas ouvert : ${rate}` })
      await page.screenshot({ path: sortie.replace(/\.json$/, `-${e.ecran}.png`) }).catch(() => undefined)
      if (e.ferme) await fermerFenetre(page, e.ferme).catch(() => undefined)
      continue
    }
    const fenetres = [DIALOGUE, GUIDE].filter((f) => f !== e.ferme)
    for (const [geste, { sens }] of Object.entries(GESTES)) {
      const quoi = { ecran: e.ecran, jusqua: e.puisJusqua ?? e.jusqua, point: e.point, sens, crans: CRANS, premier: geste === 'bas', fenetres }
      const r = await tourner(page, quoi, trace).catch((x) => ({ ecran: e.ecran, erreur: court(x) }))
      if (geste === 'bas' && !r.passe && !r.erreur) r.flous = await page.evaluate(La8.compterFlous, La8.PASTILLES.join(', ')).catch(() => null)
      noter({ ...r, geste })
      if (geste === 'bas') await page.screenshot({ path: sortie.replace(/\.json$/, `-${e.ecran}.png`) }).catch(() => undefined)
      if (r.passe || r.erreur) break
      await pause(500)
    }
    if (e.ecran === e_nouveautes) {
      const non = await Facons.tenue(page, facon).catch(court)
      if (non) noter({ ecran: e.ecran, geste: 'tenue', erreur: `après la molette, ${non}` })
    }
    if (e.ferme) {
      const ouverte = await fermerFenetre(page, e.ferme).then(() => null, court)
      if (ouverte) noter({ ecran: e.ecran, geste: 'fermer', erreur: `pas refermé : ${ouverte}` })
    }
  }
  resultat.fin = new Date().toISOString()
  fs.writeFileSync(sortie, JSON.stringify(resultat, null, 1))
  return fermer(resultat.etapes.some((e) => e.erreur) ? 1 : 0)
}

module.exports = { ECRANS, GESTES, CRANS, preparer, conclure, compter, ouvrir, fermerFenetre, court }

if (require.main === module) {
  const [port, sortie, option] = process.argv.slice(2)
  if (port === '--liste') {
    ECRANS.filter((e) => new RegExp(process.env.ECRANS || '').test(e.ecran)).forEach((e, i) => console.log(` ${i + 1}  ${e.ecran}`))
  } else if (!port || !sortie) {
    console.error('usage : node sonde.cjs <port> <sortie.json> [--sans-animations]')
    process.exit(2)
  } else {
    const racine = process.env.AURORA_MAIN || path.resolve(__dirname, '../../../..')
    const profil = path.join(racine, '.aurora', `profil-mesure-speed-${process.env.SPEED_WINDOW || 'f2'}`)
    if (!fs.existsSync(profil) || fs.existsSync(path.join(profil, 'firebase-backup.json'))) {
      console.error(`REFUS : ${profil} absent, ou branché à la sauvegarde en ligne`)
      process.exit(4)
    }
    mesurer(port, sortie, true, profil).catch(async (e) => {
      console.error('ERREUR', e.message)
      process.exitCode = 1
      // L'exe resté ouvert ferait attendre pass.sh 60 s, puis refuser le passage d'après
      const nav = await require('@playwright/test').chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null)
      if (nav) await (await nav.newBrowserCDPSession()).send('Browser.close').catch(() => undefined)
      process.exit(1)
    })
  }
}
