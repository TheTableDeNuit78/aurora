// Ce que le VRAI build charge jusqu'à l'Accueil montré (la 5, 23 déc. 2026) : les morceaux suivis par leurs « import » fixes. Lecture seule.
//   node vrai-build.cjs <dist/apps/web> [sélecteur de l'Accueil]
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const D = process.argv[2]
const js = fs.readdirSync(D).filter((f) => f.endsWith('.js'))
const t = new Map(js.map((f) => [f, fs.readFileSync(path.join(D, f), 'utf8')]))
// « import{a}from"./x.js" » et « import"./x.js" » : fixes ; « import(`./x.js`) » : à la demande, pas suivi.
const FIXE = /(?:from|import)\s*["'`]\.\/([\w.-]+\.js)["'`]/g
const SEL = /selectors:\[\[["'`]([\w-]+)["'`]/g
const fixes = new Map(js.map((f) => [f, [...t.get(f).matchAll(FIXE)].map((m) => m[1])]))
const sels = new Map(js.map((f) => [f, [...t.get(f).matchAll(SEL)].map((m) => m[1])]))
const ferme = (...d) => {
  const vus = new Set()
  const file = [...d]
  while (file.length) {
    const k = file.pop()
    if (vus.has(k) || !t.has(k)) continue
    vus.add(k)
    file.push(...fixes.get(k))
  }
  return vus
}
const poids = (s) => [...s].reduce((n, f) => n + Buffer.byteLength(t.get(f)), 0)
const ou = (sel) => js.filter((f) => sels.get(f).includes(sel))
const main = js.find((f) => /^main-/.test(f))
const depart = ferme(main)
console.log('départ :', poids(depart), 'o,', depart.size, 'morceaux ;', js.length, 'morceaux en tout,', poids(new Set(js)), 'o')
const coquille = ou('app-workspace-shell-header')
const accueil = ou(process.argv[3] ?? 'app-workspace-dashboard')
console.log('coquille', coquille.join(' '), '; accueil', accueil.join(' '))
if (!coquille.length || !accueil.length) {
  for (const f of js) for (const s of sels.get(f)) if (/dashboard|workspace-shell/.test(s)) console.log(s, f)
  process.exit(1)
}
const tout = ferme(main, ...coquille, ...accueil)
console.log("jusqu'à l'Accueil :", poids(tout), 'o,', tout.size, 'morceaux ; en plus du départ :', poids(tout) - poids(depart))
for (const f of [...tout].sort((a, b) => t.get(b).length - t.get(a).length)) {
  const s = sels.get(f).filter((x) => !/^(mat|cdk)-/.test(x))
  console.log(String(Buffer.byteLength(t.get(f))).padStart(8), depart.has(f) ? 'départ ' : 'accueil', f, s.length, s.join(' '))
}
