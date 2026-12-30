// The phone's server switched on in the copy of the profile a pass is about to open (window 4, 25 Dec 2026,
// 5-LANCEMENT-SERVEUR-TELEPHONE-SANS-ATTENDRE-F4). It is on at Hugo's and in no copy: before ed074c3afe every launch waited for it before its page,
// and no measure could see it. pass.sh runs this before the exe (SPEED_BEFORE_EXE), for the part « lancement-serveur » of run-speed-locks.sh.
// No address to share is left in the copy: the server then listens on 127.0.0.1 alone (web-backend/src/main.ts) — Windows' firewall asks nothing,
// and no phone reaches it.
// Usage: node phone-server-on.cjs <the pass's copy of the profile>     0: on; 4: refused, nothing changed, nothing must open
// Its test: node --test tools/aurora-speed/run-speed-locks.test.cjs (« the launch with the phone's server »)
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { refuser } = require('./lecteur-brancher.cjs');

/** The app's own names and port (store.service.ts, hosted-server.interface.ts): the test reads them there. */
const ENABLED = 'HOSTED_SERVER_ENABLED';
const SHARED = [
    'HOSTED_SERVER_LAN_ADDRESS',
    'HOSTED_SERVER_PREVIOUS_LAN_ADDRESS',
];
const ADDRESS = 'http://127.0.0.1:4334/';

const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const ask = (url) => fetch(url, { signal: AbortSignal.timeout(2000) });

/** Whether a server answers there within `ms`. A refusal is an answer: it listens only once its base is open. */
async function answers(url, ms) {
    const end = Date.now() + ms;
    for (;;) {
        try {
            await ask(url);
            return true;
        } catch {
            if (Date.now() >= end) return false;
        }
        await pause(50);
    }
}

/** Whether nobody listens there within `ms`: the server of the pass before may still be closing. Only a refused connection says so. */
async function free(url, ms) {
    const end = Date.now() + ms;
    for (;;) {
        try {
            await ask(url);
        } catch (error) {
            if (error.cause?.code === 'ECONNREFUSED') return true;
        }
        if (Date.now() >= end) return false;
        await pause(100);
    }
}

/** Switches it on in a measure's own copy, never in his data nor in the reference copy. */
function switchOn(profile) {
    const refusal = refuser(profile);
    if (refusal) throw new Error(refusal);
    // The settings a measured app reads (path-utils.ts, getElectronConfigDirectory): never those of « user-data », copied from his and read by none.
    const file = path.join(profile, 'config', 'config.json');
    const settings = JSON.parse(fs.readFileSync(file, 'utf8'));
    settings[ENABLED] = true;
    for (const name of SHARED) delete settings[name];
    fs.writeFileSync(file, JSON.stringify(settings, null, '\t'));
}

module.exports = { ADDRESS, answers, free, switchOn };

if (require.main === module) {
    (async () => {
        const [profile] = process.argv.slice(2);
        if (!profile)
            throw new Error(
                'usage : node phone-server-on.cjs <copie du profil>'
            );
        if (!(await free(ADDRESS, 10_000)))
            throw new Error(
                `quelqu'un répond déjà sur ${ADDRESS} : une autre Aurora, ou le passage d'avant`
            );
        switchOn(profile);
        console.log(
            'le serveur du téléphone est activé dans la copie de ce passage'
        );
    })().catch((error) => {
        console.error(`REFUS : ${error.message}`);
        process.exit(4);
    });
}
