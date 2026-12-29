// node internet-coupe.cjs <from> <to> — when the Internet was cut between two instants (ms since 1970), on one line; nothing when it held.
// 5-MESURE-PASSAGE-SANS-INTERNET-PAS-VU-F6 (written by window 7, 26 Dec 2026): a pass of 02:15 ran through two cuts (3.7 s and 13.8 s) and nothing
// said so. The app had drawn another Films page, and the two times it gave before falling went to a table as Films'.
// Read in the journal where Windows dates each loss and each return (NCSI, event 4042), once the exe is closed: nothing beside the measure, one
// place for every probe, and a cut in the middle is seen. The page cannot tell: each probe closes the exe itself.
// Cut: no interface of this PC has the Internet left, on IPv4 or IPv6. A provider that is silent while the Internet holds is not seen here.
// A cut begins only once an interface was seen with the Internet: the journal loses its oldest events (1 MB), and with the network card's gone, a
// virtual card alone, never on the Internet, would read as a cut without end — every pass thrown away (window 5's review, 26 Dec 2026).
// Exit 3, the reason on stderr: nobody can tell (no journal, or no interface seen with the Internet between this PC's start and <from>: the first
// event kept may be the loss itself). Nothing is judged then.
// INTERNET_JOURNAL: a file read in the journal's place (the tests).
'use strict';
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');

const JOURNAL = 'Microsoft-Windows-NCSI/Operational';
/** « Capability » of an event 4042: 0 nothing, 1 the local network only, 2 the Internet. */
const INTERNET = 2;

/** The journal's changes, oldest first: { at, of: interface and family, level }. */
function changesOf(xml) {
    return xml
        .split('</Event>')
        .flatMap((event) => {
            const field = (name) =>
                new RegExp(`<Data Name=['"]${name}['"]>([^<]*)<`).exec(
                    event
                )?.[1];
            const at = Date.parse(
                /SystemTime=['"]([^'"]+)['"]/.exec(event)?.[1]
            );
            const level = Number.parseInt(field('Capability'), 10);
            return /<EventID[^>]*>4042</.test(event) &&
                Number.isFinite(at) &&
                Number.isFinite(level)
                ? [
                      {
                          at,
                          of: `${field('InterfaceGuid')}/${field('Family')}`,
                          level,
                      },
                  ]
                : [];
        })
        .sort((a, b) => a.at - b.at);
}

/** Every cut that touches [from, to], as [start, end]; a cut still open ends at Infinity. */
function cutsBetween(changes, from, to) {
    const levels = new Map();
    const cuts = [];
    let start = null;
    let seen = false;
    for (const { at, of, level } of changes) {
        levels.set(of, level);
        const cut = ![...levels.values()].includes(INTERNET);
        seen ||= !cut;
        if (cut && seen) start ??= at;
        else if (start !== null) {
            cuts.push([start, at]);
            start = null;
        }
    }
    if (start !== null) cuts.push([start, Infinity]);
    return cuts.filter(([a, b]) => a <= to && b >= from);
}

const hour = (at) => new Date(at).toTimeString().slice(0, 8);
const say = (cuts) =>
    cuts
        .map(([a, b]) =>
            b === Infinity
                ? `depuis ${hour(a)}, pas revenu`
                : `de ${hour(a)} à ${hour(b)}`
        )
        .join(', puis ');

/** The journal since this PC started: what an interface said before that is no longer true. */
function readJournal() {
    if (process.env.INTERNET_JOURNAL)
        return fs.readFileSync(process.env.INTERNET_JOURNAL, 'utf8');
    const started = new Date(Date.now() - os.uptime() * 1000).toISOString();
    const r = spawnSync(
        'wevtutil.exe',
        [
            'qe',
            JOURNAL,
            `/q:*[System[EventID=4042 and TimeCreated[@SystemTime>='${started}']]]`,
            '/f:xml',
        ],
        {
            encoding: 'utf8',
            windowsHide: true,
            timeout: 10_000,
            maxBuffer: 32 * 1024 * 1024,
        }
    );
    if (r.status !== 0)
        throw new Error(
            (r.error?.message ?? r.stderr ?? '').trim() || `code ${r.status}`
        );
    return r.stdout;
}

module.exports = { changesOf, cutsBetween, say };

// Never process.exit here: node 26 can stay open after it (window 1, 26 Dec 2026), and pass.sh would wait for ever.
if (require.main === module) {
    const [from, to] = process.argv.slice(2).map(Number);
    if (Number.isFinite(from) && Number.isFinite(to)) {
        try {
            const changes = changesOf(readJournal());
            const cuts = cutsBetween(changes, from, to);
            if (cuts.length) console.log(say(cuts));
            else if (
                !changes.some(
                    ({ at, level }) => level === INTERNET && at <= from
                )
            )
                throw new Error(
                    'internet pas vu avant, depuis le démarrage du PC'
                );
        } catch (e) {
            console.error(`internet : personne ne peut le dire (${e.message})`);
            process.exitCode = 3;
        }
    } else {
        console.error('usage : node internet-coupe.cjs <de, en ms> <à, en ms>');
        process.exitCode = 2;
    }
}
