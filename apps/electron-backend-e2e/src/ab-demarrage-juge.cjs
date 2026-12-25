'use strict';
// La 4, 23 déc. 2026 — le juge de l'A/B du démarrage (ab-demarrage.sh) : B = l'exe d'avant, C = le même code avec le changement.
//   node lire-ab.cjs <dossier>        (ses sous-dossiers B et C, un pur-<n>.json par passage)
// Deux temps par passage : « page », de l'origine de la page à la 1re image de l'Accueil (celui du verrou, demarrage.accueilContenu) ;
// « lancement », du départ de l'exe à la même image (ce que Hugo attend : il voit aussi un retard de la page elle-même).
// LA RÈGLE, ÉCRITE AVANT DE MESURER (celle de lire-pays-abc.cjs de la 2, mêmes chiffres ; le gain attendu : 25 à 40 ms) :
//   plus rapide = la médiane de C sous celle de B de 15 ms au moins, ET 3 passages de C sur 4 au moins sous la médiane de B ;
//   plus lent   = la médiane de C au-dessus de celle de B de 30 ms au moins, ET 3 passages de C sur 4 au moins au-dessus.
// LE VERDICT (code) : 0 GAGNÉ, « page » plus rapide et « lancement » pas plus lent, sa médiane pas au-dessus ; 1 RÉGRESSION, l'un des deux
//   plus lent ; 3 RIEN DE GAGNÉ, le code ne se garde pas ; 2 RIEN DE JUGÉ, moins de 6 passages lus d'un des deux.
const fs = require('node:fs');
const path = require('node:path');
const racine = process.argv[2];
if (!racine) {
    console.error('usage : node lire-ab.cjs <dossier>');
    process.exit(2);
}
const mediane = (v) => {
    const s = [...v].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};
const lire = (exe) => {
    const dossier = path.join(racine, exe);
    const v = [];
    for (const nom of fs.existsSync(dossier) ? fs.readdirSync(dossier) : []) {
        const m = /^pur-(\d+)\.json$/.exec(nom);
        if (!m) continue;
        try {
            const { demarrage, origine, lance } = JSON.parse(
                fs.readFileSync(path.join(dossier, nom), 'utf8')
            );
            const page = demarrage?.accueilContenu;
            // Un lancement de plus de 20 s avant la page : un autre Aurora, pas celui du passage.
            if (
                typeof page !== 'number' ||
                typeof lance !== 'number' ||
                origine < lance ||
                origine - lance > 20_000
            )
                continue;
            v.push({
                n: Number(m[1]),
                page,
                lancement: Math.round(origine - lance + page),
            });
        } catch {
            // Un passage illisible n'est pas compté.
        }
    }
    return v.sort((a, b) => a.n - b.n);
};
const B = lire('B');
const C = lire('C');
if (B.length < 6 || C.length < 6) {
    console.log(
        `VERDICT : RIEN DE JUGÉ — ${B.length} passages lus de B, ${C.length} de C (6 au moins)`
    );
    process.exit(2);
}
const comparer = (temps) => {
    const b = B.map((p) => p[temps]);
    const c = C.map((p) => p[temps]);
    const mb = mediane(b);
    const ecart = mediane(c) - mb;
    const dessus = c.filter((x) => x > mb).length;
    const dessous = c.filter((x) => x < mb).length;
    console.log(`${temps} : B ${mb} ms (${b.join(', ')})`);
    console.log(
        `${' '.repeat(temps.length)}   C ${mediane(c)} ms (${c.join(', ')})`
    );
    console.log(
        `${' '.repeat(temps.length)}   ${ecart >= 0 ? '+' : ''}${ecart} ms ; ${dessous}/${c.length} sous la médiane de B, ${dessus}/${c.length} au-dessus`
    );
    return {
        ecart,
        lent: ecart >= 30 && dessus * 4 >= c.length * 3,
        rapide: ecart <= -15 && dessous * 4 >= c.length * 3,
    };
};
const page = comparer('page');
const lancement = comparer('lancement');
if (page.lent || lancement.lent) {
    console.log(
        'VERDICT : RÉGRESSION — le changement rend le démarrage plus lent : il se retire'
    );
    process.exit(1);
}
// SUR=lancement : le changement agit avant la page (serie-5/paquet-principal) ; c'est alors « lancement » qui doit gagner, « page » pas plus lent.
if (process.env.SUR === 'lancement') {
    console.log(
        lancement.rapide
            ? `VERDICT : GAGNÉ — ${-lancement.ecart} ms de moins depuis le lancement : le code se garde`
            : 'VERDICT : RIEN DE GAGNÉ — le code ne se garde pas'
    );
    process.exit(lancement.rapide ? 0 : 3);
}
if (page.rapide && lancement.ecart <= 0) {
    console.log(
        `VERDICT : GAGNÉ — ${-page.ecart} ms de moins depuis la page, ${-lancement.ecart} depuis le lancement : le code se garde`
    );
    process.exit(0);
}
console.log('VERDICT : RIEN DE GAGNÉ — le code ne se garde pas');
process.exit(3);
