// La 8, 23 déc. 2026 — pourquoi la molette perd des images dans Films et Séries, dans UN SEUL exe : une chose ôtée à la fois, rien d'autre ne change.
// La sonde est celle de la 3 (serie-5/listes/measure-listes.cjs), jamais recopiée : lue, puis des textes y sont posés.
//   FLOUS=tout     l'exe tel quel
//   FLOUS=cartes   sans le flou des pastilles et du rond « vu » (5-CARTES-FLOU-SOUS-FOND-PLEIN-F8, b8ebe219e0)
//   FLOUS=petites  les affiches de 600 x 900 demandées en 342 (5-AFFICHES-TAILLE-CARTE-PC-F8, b26c305353) ; elles viennent d'internet, celles de 600
//                  souvent du disque : si elles gagnent, c'est malgré ça
//   FLOUS=trace    l'exe tel quel, avec la trace de Chromium : ce que chaque fil a fait (un seul passage ; ses temps ne se comparent pas aux autres)
// Un geste de plus, « molette-rehaut » : la même remontée, sur des cartes que « molette-bas » vient de montrer. La 1re fois contre la 2e.
//   node sonde.cjs <dossier>   écrit <dossier>/measure-molette.cjs (code 1 : la sonde de la 3 a changé, rien d'écrit)
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const SIENNE = path.resolve(__dirname, '../../../fenetre-3-travail/serie-5/listes/measure-listes.cjs')
const PASTILLES = ['.grid-card-tag', '.rail__art-tag', '.watched-badge']
const NET = '{ -webkit-backdrop-filter: none !important; backdrop-filter: none !important }'
const STYLES = { tout: '', cartes: `${PASTILLES.join(', ')} ${NET}`, petites: '', trace: '' }
const MESURES = { TaskDuration: 'travail', ScriptDuration: 'code', LayoutDuration: 'miseEnPage', RecalcStyleDuration: 'styles' }

/** Ce qui se voit : les flous des pastilles, tous les flous, les affiches de 600. Dans la page. */
function compterFlous(pastilles) {
  const vue = { pastilles: 0, tous: 0, grandes: 0 }
  for (const e of document.querySelectorAll('*')) {
    const r = e.getBoundingClientRect()
    if (!(r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth)) continue
    if (e.localName === 'img' && /\/w600_and_h900/.test(e.getAttribute('src') ?? '')) vue.grandes++
    for (const quoi of [null, '::before', '::after']) {
      const f = getComputedStyle(e, quoi).backdropFilter
      if (!f || f === 'none') continue
      vue.tous++
      if (!quoi && e.matches(pastilles)) vue.pastilles++
    }
  }
  return vue
}

/** Chaque affiche de 600 demandée en 342, dès maintenant. Dans la page, avant d'ouvrir Films. */
function rapetisser() {
  const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    ...src,
    set(adresse) {
      src.set.call(this, String(adresse).replace('/w600_and_h900_bestv2/', '/w342/'))
    },
  })
}

/** La façon demandée a-t-elle servi ? Une façon qui n'a rien changé ferait croire à un gain nul. */
function facon(flous, vue) {
  if (flous === 'cartes') return vue.pastilles > 0 ? `${vue.pastilles} pastille(s) encore floue(s)` : vue.tous > 0 ? null : 'plus aucun flou, même la barre'
  if (!(vue.pastilles > 0)) return 'aucune pastille floue à l’écran : cet exe a déjà la correction, ou ces titres n’ont pas de pastille'
  if (flous === 'petites') return vue.grandes > 0 ? `${vue.grandes} affiche(s) encore en 600` : null
  return null
}

/** Ce que chaque fil a fait, sans compter deux fois ce qui est dedans : [{ fil, quoi, ms, fois }], le plus long d'abord. */
function resumer(evenements) {
  const noms = new Map()
  const fils = new Map()
  for (const e of evenements) {
    const cle = `${e.pid}/${e.tid}`
    if (e.ph === 'M' && e.name === 'thread_name') noms.set(cle, e.args?.name ?? '?')
    if (e.ph === 'X' && e.dur > 0) fils.set(cle, [...(fils.get(cle) ?? []), e])
  }
  const sommes = new Map()
  for (const [cle, liste] of fils) {
    liste.sort((a, b) => a.ts - b.ts || b.dur - a.dur)
    const ouverts = []
    for (const e of liste) {
      while (ouverts.length && ouverts.at(-1).fin <= e.ts) ouverts.pop()
      const fil = (noms.get(cle) ?? '?').replace(/\d+$/, '')
      const quoi = `${fil}|${e.name}`
      const s = sommes.get(quoi) ?? { fil, quoi: e.name, us: 0, fois: 0 }
      s.us += e.dur
      s.fois++
      sommes.set(quoi, s)
      if (ouverts.length) ouverts.at(-1).somme.us -= e.dur
      ouverts.push({ fin: e.ts + e.dur, somme: s })
    }
  }
  return [...sommes.values()]
    .map((s) => ({ fil: s.fil, quoi: s.quoi, ms: Math.round(s.us / 100) / 10, fois: s.fois }))
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 25)
}

/** Le geste de la 3, avec le travail du fil de l'affichage avant et après, et la trace si elle est demandée. */
async function avecMesures(page, e) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const lire = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]))
  const evenements = []
  if (FLOUS === 'trace') {
    cdp.on('Tracing.dataCollected', ({ value }) => {
      for (const x of value) evenements.push(x)
    })
    await cdp.send('Tracing.start', {
      transferMode: 'ReportEvents',
      traceConfig: { recordMode: 'recordAsMuchAsPossible', includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'toplevel', 'cc', 'gpu', 'viz', 'blink'] },
    })
  }
  const avant = await lire()
  const r = await glisser(page, e)
  const apres = await lire()
  r.temps = Object.fromEntries(Object.entries(MESURES).map(([de, a]) => [a, Math.round((apres[de] - avant[de]) * 1000)]))
  if (FLOUS === 'trace') {
    const fini = new Promise((ok) => cdp.once('Tracing.tracingComplete', ok))
    await cdp.send('Tracing.end')
    await fini
    r.trace = resumer(evenements)
  }
  await cdp.detach()
  return r
}

function ecrire(sonde) {
  let t = sonde.replaceAll('\r', '')
  const changer = (de, a) => {
    if (t.split(de).length !== 2) throw new Error(`la sonde de la 3 a changé, trouvé ${t.split(de).length - 1} fois : ${de.slice(0, 80)}`)
    t = t.replace(de, () => a)
  }
  const bas = "  { nom: 'molette-bas', ligne: 35, sur: GRILLE, par: 'molette', sens: 1, cartes: 150, glisse: CARTE },\n"
  changer(bas, `${bas}  { nom: 'molette-rehaut', ligne: 35, sur: GRILLE, par: 'molette', sens: -1, cartes: 150, glisse: CARTE },\n`)
  changer(
    'async function mesurer(port, sortie, sansAnimations) {\n',
    `const STYLES = ${JSON.stringify(STYLES)}
const MESURES = ${JSON.stringify(MESURES)}
const FLOUS = process.env.FLOUS
if (!(FLOUS in STYLES)) throw new Error('FLOUS : ${Object.keys(STYLES).join(', ')}')
${compterFlous}
${rapetisser}
${facon}
${resumer}
${avecMesures}

async function mesurer(port, sortie, sansAnimations) {
`
  )
  // Une feuille de la page, et l'affiche rapetissée : elles restent d'un écran à l'autre, l'app ne recharge jamais
  const choix = "  const facon = { 1: 'tele', pc: 'pc', 0: 'off' }[process.env.FENETRE]\n"
  changer(choix, `  if (STYLES[FLOUS]) await page.addStyleTag({ content: STYLES[FLOUS] })\n  if (FLOUS === 'petites') await page.evaluate(rapetisser)\n${choix}`)
  changer('e.glisse ? glisser(page, e)', 'e.glisse ? avecMesures(page, e)')
  changer(
    '      Object.assign(r, { tour, ligne: e.ligne })\n',
    `      if (e.glisse && !r.erreur) {
        r.flous = await page.evaluate(compterFlous, ${JSON.stringify(PASTILLES.join(', '))})
        const non = faconFlous(FLOUS, r.flous)
        if (non) r.erreur = non
      }
      Object.assign(r, { tour, ligne: e.ligne })
`
  )
  changer('  const resultat = { port, fenetre: facon,', '  const resultat = { port, flous: FLOUS, fenetre: facon,')
  // « facon » est déjà un nom de la 3
  return t.replace('\nfunction facon(flous, vue) {', '\nfunction faconFlous(flous, vue) {')
}
module.exports = { STYLES, PASTILLES, compterFlous, facon, resumer, ecrire, SIENNE }

if (require.main === module) {
  const ou = process.argv[2]
  if (!ou || !fs.existsSync(ou)) {
    console.error('usage : node sonde.cjs <dossier>')
    process.exit(2)
  }
  const cible = path.join(ou, 'measure-molette.cjs')
  fs.writeFileSync(cible, ecrire(fs.readFileSync(SIENNE, 'utf8')))
  console.log(`écrite : ${cible}`)
}
