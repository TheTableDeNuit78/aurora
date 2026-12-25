// La 7, 25 déc. 2026 — 5-MOLETTE-NOUVEAUTES-GRILLE-ENTIERE-F3 : le remède essayé DANS la page de Nouveautés, l'exe inchangé. Trois façons (FACON) :
//   sans      l'app telle quelle : une carte jamais vue compte pour une hauteur devinée (270 px), et la grille entière se refait à chacune qui arrive ;
//   mesurees  ce que fait le remède de la 3 (molette-ecrans/mesurees/mesurees.patch, grid-measured-cards.ts) : chaque carte dessinée une fois, la page au repos
//             (GRID_REST_MS, une image, un moment libre), puis de nouveau sautée hors de l'écran, à sa vraie hauteur ;
//   fixees    pareil, et une carte mesurée garde cette taille même à l'écran : celle qui arrive ne change plus de façon de se mesurer.
// Films n'est touché par aucune façon : c'est le témoin de la 3, et le contrôle (le même des deux côtés, son écart dit le bruit de la machine).
'use strict'
const FACONS = ['sans', 'mesurees', 'fixees']
const PAGE = '[data-test-id="new-titles-page"]'
const CARTE = `${PAGE} .grid-list__grid > mat-card`
const MARQUE = 'f7-mesuree'
/** grid-held-rows.ts, GRID_REST_MS : l'essai le relit dans le code. */
const REPOS_MS = 150
/** Ce que donne le vrai remède, une fois dans l'app : ces façons ne lui diraient plus rien. */
const DEJA = 'grid-list--cards-measured'

const DESSINEE = `${CARTE}:not(.${MARQUE}) { content-visibility: visible !important; contain: layout style paint !important }`
const FIXEE = `${CARTE}.${MARQUE} { contain: size layout style paint !important; contain-intrinsic-height: auto var(--f7-hauteur) !important }`
const STYLES = { sans: '', mesurees: DESSINEE, fixees: `${DESSINEE}\n${FIXEE}` }

function lire(voulue) {
  const facon = voulue || 'sans'
  if (!FACONS.includes(facon)) throw new Error(`façon inconnue : ${facon} (${FACONS.join(', ')})`)
  return facon
}

/**
 * Dans la page, avant tout écran : la feuille, et le guet des cartes dès que l'adresse de Nouveautés s'ouvre. Le même guet dans les trois façons (son coût ne
 * les sépare pas), coupé par « attendre » avant que la molette tourne.
 */
function poser({ facon, style, carte, marque, repos }) {
  if (style) {
    const feuille = document.createElement('style')
    feuille.textContent = style
    document.head.append(feuille)
  }
  const s = { facon, depart: 0, nombre: 0, premiere: 0, derniere: 0, marquees: 0, lots: 0, hauteurs: new Map(), guet: null }
  window.__f7 = s
  const cartes = () => [...document.querySelectorAll(carte)]
  let attend = false
  let arrivees = false
  const marquer = (vues) => {
    for (const [c, h] of vues) {
      if (facon === 'fixees') {
        const l = getComputedStyle(c)
        const bords = ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth'].reduce((n, k) => n + (parseFloat(l[k]) || 0), 0)
        c.style.setProperty('--f7-hauteur', `${h - bords}px`)
      }
      s.hauteurs.set(c, h)
      c.classList.add(marque)
    }
    s.lots++
    s.marquees = performance.now()
  }
  // Comme GridRest et measureGridCards : au repos, une image où elles se dessinent, puis un moment libre ; d'autres arrivées entre-temps recommencent.
  const demander = () => {
    arrivees = true
    if (attend) return
    attend = true
    const image = () =>
      requestAnimationFrame(() => {
        arrivees = false
        const vues = cartes()
          .filter((c) => !c.classList.contains(marque))
          .map((c) => [c, c.getBoundingClientRect().height])
          .filter(([, h]) => h > 0)
        requestIdleCallback(() => {
          attend = false
          marquer(vues)
          if (arrivees) demander()
        })
      })
    const reste = s.depart + repos - performance.now()
    if (reste > 0) setTimeout(image, reste)
    else image()
  }
  const compter = () => {
    const n = cartes().length
    if (n === s.nombre) return
    if (!s.nombre) requestAnimationFrame(() => requestAnimationFrame(() => (s.premiere = performance.now())))
    s.nombre = n
    s.derniere = performance.now()
    if (facon !== 'sans') demander()
  }
  addEventListener('popstate', () => {
    if (s.guet || !/new-titles/.test(location.href)) return
    s.depart = performance.now()
    s.guet = new MutationObserver(compter)
    s.guet.observe(document.body, { childList: true, subtree: true })
    compter()
  })
}

/** Dans la page : toutes les cartes sont là (leur nombre ne bouge plus) et, si la façon les marque, toutes marquées. Rend le prix de l'ouverture, en ms. */
function attendre({ marque, carte, voulues, calme, limite }) {
  const s = window.__f7
  const debut = performance.now()
  return new Promise((fini, rate) => {
    const voir = () => {
      const t = performance.now()
      const marquees = document.querySelectorAll(`${carte}.${marque}`).length
      const la = s.guet && s.nombre >= voulues && t - s.derniere >= calme && s.premiere
      if (la && (s.facon === 'sans' || marquees === s.nombre)) {
        s.guet.disconnect()
        const depuis = (x) => Math.round(x - s.depart)
        return fini({ cartes: s.nombre, premiere: depuis(s.premiere), toutes: depuis(s.derniere), marquees: s.facon === 'sans' ? null : depuis(s.marquees), lots: s.lots })
      }
      if (t - debut > limite) return rate(new Error(`les cartes ne se posent pas : ${s.nombre} là, ${marquees} mesurées, ${voulues} attendues au moins`))
      setTimeout(voir, 50)
    }
    voir()
  })
}

/** Dans la page, avant puis après la molette : la façon y est-elle, et chaque carte garde-t-elle sa hauteur ? null : oui. */
function verifier({ facon, carte, marque, deja }) {
  const cartes = [...document.querySelectorAll(carte)]
  const n = cartes.length
  if (!n) return 'aucune carte dans la page'
  if (document.querySelector(`.${deja}`)) return 'cet exe a déjà le remède de la 3 : rien à comparer'
  const marquees = cartes.filter((c) => c.classList.contains(marque)).length
  if (marquees !== (facon === 'sans' ? 0 : n)) return `${marquees} cartes mesurées sur ${n}`
  // La dernière est loin de l'écran : elle doit être de nouveau sautée, dans les trois façons.
  const derniere = getComputedStyle(cartes[n - 1])
  if (derniere.contentVisibility !== 'auto') return `une carte mesurée reste dessinée : content-visibility vaut ${derniere.contentVisibility}`
  if (facon === 'sans') return null
  if ((facon === 'fixees') !== /size|strict/.test(derniere.contain)) return `une carte mesurée a pour contain : ${derniere.contain}`
  // Les cartes viennent par lots de 8 : une rangée entamée se complète au lot suivant, et un titre de deux lignes l'étire tout entière (298 puis 316, vu sur
  // GitHub à 03:51). Chaque carte doit donc avoir la plus grande hauteur mesurée de sa rangée : ni plus, ni moins.
  const h = window.__f7.hauteurs
  const rangee = (c) => Math.round(c.getBoundingClientRect().top)
  const rangees = new Map()
  for (const c of cartes) rangees.set(rangee(c), Math.max(rangees.get(rangee(c)) ?? 0, h.get(c)))
  const voulue = (c) => rangees.get(rangee(c))
  const autres = cartes.filter((c) => Math.abs(c.getBoundingClientRect().height - voulue(c)) > 1)
  const dire = (c) => `${Math.round(voulue(c))} puis ${Math.round(c.getBoundingClientRect().height)}`
  return autres.length ? `${autres.length} cartes sur ${n} n’ont plus la hauteur mesurée (${autres.slice(0, 3).map(dire).join(' ; ')})` : null
}

/** Ouvrir Nouveautés, attendre ses cartes, et dire ce que l'ouverture a coûté ; un autre écran : l'ouvrir seulement. */
async function ouvrirAvecSonPrix(page, e, ouvrir, facon, voulues = Number(process.env.CARTES_MIN) || 100) {
  if (e.ecran !== 'nouveautes') {
    await ouvrir()
    return null
  }
  const cdp = await page.context().newCDPSession(page)
  try {
    await cdp.send('Performance.enable')
    const lireTemps = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]))
    const avant = await lireTemps()
    await ouvrir()
    const prix = await page.evaluate(attendre, { marque: MARQUE, carte: CARTE, voulues, calme: 500, limite: 15000 })
    const apres = await lireTemps()
    const ms = (k) => Math.round((apres[k] - avant[k]) * 1000)
    // Les 2 s de calme de la 3, comptées depuis la dernière carte posée
    await page.waitForTimeout(2000)
    const non = await page.evaluate(verifier, { facon, carte: CARTE, marque: MARQUE, deja: DEJA })
    if (non) throw new Error(`avant la molette, ${non}`)
    return { ...prix, travail: ms('TaskDuration'), miseEnPage: ms('LayoutDuration'), styles: ms('RecalcStyleDuration') }
  } finally {
    await cdp.detach().catch(() => undefined)
  }
}

/** Après les trois gestes : la façon a-t-elle tenu jusqu'au bout ? */
const tenue = (page, facon) => page.evaluate(verifier, { facon, carte: CARTE, marque: MARQUE, deja: DEJA })
const poserDans = (page, facon) => page.evaluate(poser, { facon, style: STYLES[facon], carte: CARTE, marque: MARQUE, repos: REPOS_MS })

module.exports = { FACONS, STYLES, CARTE, MARQUE, DEJA, REPOS_MS, lire, poser, attendre, verifier, ouvrirAvecSonPrix, tenue, poserDans }
