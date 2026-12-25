// La 3, 25 déc. 2026, 04:20 — 5-MOLETTE-NOUVEAUTES-GRILLE-ENTIERE-F3 : ce qui peut rendre la molette de Nouveautés légère, essayé DANS la page, l'exe inchangé.
// Le banc des neuf façons (molette-ecrans/LU-nouveautes.md) a fermé « mesurees » et « fixees ». Restent :
//   sans     l'app telle quelle ;
//   bornee   la page qui défile en « contain: strict » : une mise en page née dedans devrait commencer à elle, pas à la racine
//            (Chromium, layout_object.cc, ObjectIsRelayoutBoundary : une boîte contenue en taille et en mise en page, dont le parent n'est ni flex ni grid) ;
//   bloc4    quatre rangées par bloc, chaque bloc sa grille, sauté en entier hors de l'écran (celle qui gagne au banc) ;  bloc2 : deux rangées ;
//   deux     bornee et bloc4 ensemble.
// L'ouverture, son prix et l'attente des cartes : la mesure de la 7 (facons.cjs), prise chez elle ; ses façons à elle ne servent pas.
'use strict'
const La7 = require('./facons-7.cjs')
const RANGEES = { sans: 0, bornee: 0, bloc4: 4, bloc2: 2, deux: 4 }
const BORNEES = ['bornee', 'deux']
const FACONS = Object.keys(RANGEES)
const BOITE = 'app-xtream-new-titles-page'
const GRILLE = `${BOITE} .grid-list__grid`
const BLOC = 'f3-bloc'
const BORNE = `${BOITE} { contain: strict !important }`

function lire(voulue) {
  const facon = voulue || 'sans'
  if (!FACONS.includes(facon)) throw new Error(`façon inconnue : ${facon} (${FACONS.join(', ')})`)
  return facon
}

/** Dans la page : les cartes rangées par blocs, comme au banc ; rend ce que l'écran montre avant et après. */
async function ranger({ grille, bloc, rangees }) {
  const attendre = (ms) => new Promise((r) => setTimeout(r, ms))
  const grilles = [...document.querySelectorAll(grille)]
  const cartes = grilles.flatMap((g) => [...g.querySelectorAll(':scope > mat-card')])
  // Les cartes de l'écran : leur place ne doit pas bouger d'un pixel
  const voir = () =>
    cartes
      .map((c) => c.getBoundingClientRect())
      .filter((r) => r.top < innerHeight)
      .map((r) => [r.left, r.top, r.width, r.height].map(Math.round).join(','))
  const avant = voir()
  if (rangees) {
    for (const g of grilles) {
      const siennes = [...g.querySelectorAll(':scope > mat-card')]
      const colonnes = getComputedStyle(g).gridTemplateColumns.split(' ').length
      const hautes = siennes.map((c) => c.offsetHeight)
      for (let i = 0; i < siennes.length; i += rangees * colonnes) {
        const b = document.createElement('div')
        let haut = -16
        for (let r = 0; r < rangees; r++) if (hautes[i + r * colonnes] !== undefined) haut += hautes[i + r * colonnes] + 16
        b.className = bloc
        b.style.cssText = `grid-column: 1 / -1; display: grid; grid-template-columns: repeat(${colonnes}, minmax(0, 1fr)); gap: 16px; content-visibility: auto; overflow-clip-margin: 48px; contain-intrinsic-size: auto ${haut}px`
        siennes[i].before(b)
        b.append(...siennes.slice(i, i + rangees * colonnes))
      }
    }
    const feuille = document.createElement('style')
    feuille.textContent = `${grille} mat-card { content-visibility: visible !important; contain: layout style paint !important }`
    document.head.append(feuille)
    await attendre(1500)
  }
  const apres = voir()
  return avant.length && avant.join(' ') === apres.join(' ') ? null : `les cartes de l'écran ont bougé : ${avant.slice(0, 2).join(' ')} puis ${apres.slice(0, 2).join(' ')} (${avant.length}, ${apres.length})`
}

/** Dans la page, avant puis après la molette : la façon y est-elle vraiment ? null : oui. */
function verifier({ bornee, rangees, boite, grille, bloc }) {
  const page = document.querySelector(boite)
  if (!page) return `rien ici : ${boite}`
  const contenue = getComputedStyle(page).contain
  if (/strict|size/.test(contenue) !== bornee) return `la page a pour contain : ${contenue}`
  const autour = getComputedStyle(page.parentElement).display
  if (bornee && /flex|grid/.test(autour)) return `le parent de la page est en ${autour} : rien ne s'arrête à elle`
  if (page.clientHeight < 300 || page.scrollHeight < page.clientHeight + 1000) return `la page fait ${page.clientHeight} px, son contenu ${page.scrollHeight}`
  const cartes = [...document.querySelectorAll(`${grille} mat-card`)]
  const blocs = [...document.querySelectorAll(`.${bloc}`)]
  if (!cartes.length) return 'aucune carte'
  if (!rangees) return blocs.length ? `${blocs.length} blocs posés` : null
  const voulus = [...document.querySelectorAll(grille)].reduce((n, g) => {
    const b = g.querySelector(`.${bloc}`)
    if (!b) return NaN
    return n + Math.ceil(g.querySelectorAll('mat-card').length / (rangees * getComputedStyle(b).gridTemplateColumns.split(' ').length))
  }, 0)
  if (blocs.length !== voulus) return `${blocs.length} blocs, ${voulus} attendus`
  const dehors = cartes.filter((c) => !c.parentElement.classList.contains(bloc)).length
  if (dehors) return `${dehors} cartes hors des blocs`
  const [b, c] = [getComputedStyle(blocs.at(-1)).contentVisibility, getComputedStyle(cartes[0]).contentVisibility]
  return b === 'auto' && c === 'visible' ? null : `content-visibility : ${b} pour un bloc, ${c} pour une carte`
}

const pour = (facon) => ({ bornee: BORNEES.includes(facon), rangees: RANGEES[facon], boite: BOITE, grille: GRILLE, bloc: BLOC })
/** Avant tout écran : la feuille de la façon, et le guet de la 7 (son « sans » : aucune carte marquée). */
const poserDans = (page, facon) =>
  page.evaluate(La7.poser, { facon: 'sans', style: BORNEES.includes(facon) ? BORNE : '', carte: La7.CARTE, marque: La7.MARQUE, repos: La7.REPOS_MS })
const tenue = (page, facon) => page.evaluate(verifier, pour(facon))

/** Nouveautés ouverte comme la 7 l'ouvre (toutes ses cartes là, son prix dit), puis la façon posée et vérifiée. */
async function ouvrirAvecSonPrix(page, e, ouvrir, facon, voulues) {
  const prix = await La7.ouvrirAvecSonPrix(page, e, ouvrir, 'sans', voulues)
  if (!prix) return null
  const non = (await page.evaluate(ranger, { grille: GRILLE, bloc: BLOC, rangees: RANGEES[facon] })) ?? (await tenue(page, facon))
  if (non) throw new Error(`avant la molette, ${non}`)
  return prix
}

const milieu = (v) => [...v].sort((a, b) => a - b)[v.length >> 1] ?? 0
/** Une trace : d'où part chaque mise en page, combien d'objets elle refait, et ce qui l'a demandée. Une seule ligne. */
function places(evenements) {
  const fils = new Map()
  const vues = []
  for (const x of evenements.filter((y) => y.name === 'Layout' && 'XBE'.includes(y.ph)).sort((a, b) => a.ts - b.ts)) {
    const cle = `${x.pid}/${x.tid}`
    if (x.ph === 'X') vues.push({ us: x.dur, de: x.args?.beginData, a: x.args?.endData })
    else if (x.ph === 'B') fils.set(cle, [...(fils.get(cle) ?? []), x])
    else {
      const b = fils.get(cle)?.pop()
      if (b) vues.push({ us: x.ts - b.ts, de: b.args?.beginData, a: x.args?.endData })
    }
  }
  const pourquoi = new Map()
  for (const x of evenements)
    if (x.name === 'LayoutInvalidationTracking') {
      const quoi = `${x.args?.data?.reason ?? '?'} ${String(x.args?.data?.nodeName ?? '?').slice(0, 60)}`
      pourquoi.set(quoi, (pourquoi.get(quoi) ?? 0) + 1)
    }
  const n = (cle) => milieu(vues.map((v) => v.de?.[cle] ?? -1))
  const racines = vues.map((v) => v.a?.layoutRoots?.[0]?.depth ?? -1)
  return [
    `${vues.length} mises en page, ${Math.round(vues.reduce((s, v) => s + v.us, 0) / 1000)} ms, le milieu ${(milieu(vues.map((v) => v.us)) / 1000).toFixed(1)}`,
    `à refaire ${n('dirtyObjects')} sur ${n('totalObjects')}`,
    `partielles ${vues.filter((v) => v.de?.partialLayout).length}`,
    `profondeur de la racine ${milieu(racines)}`,
    `demandées par ${[...pourquoi].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([q, x]) => `${x} × ${q}`).join(' / ') || 'rien de dit'}`,
  ].join(' ; ')
}

module.exports = { FACONS, RANGEES, BORNE, BOITE, GRILLE, BLOC, lire, ranger, verifier, pour, poserDans, tenue, ouvrirAvecSonPrix, places }
