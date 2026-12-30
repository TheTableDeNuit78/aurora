const esbuild = require('esbuild');
const path = require('path');

const root = path.join(__dirname, '../..');
const workers = path.join(__dirname, 'src/app/workers');

/**
 * What the PC's database worker takes from the PC, given by the phone's own
 * files. Anything else of Node stops the build here: the phone has none of it.
 */
const phonePieces = {
    name: 'phone-pieces',
    setup(build) {
        const give = (filter, file) =>
            build.onResolve({ filter }, () => ({
                path: path.join(workers, 'phone', file),
            }));
        give(/\/database\.worker-connection$/, 'phone-worker-connection.ts');
        give(
            /\/(database-check\.worker-ops|backup-heard-apart|legacy-profile-recovery|validated-axios|database-worker-of-its-own|xtream-catalog-sync-apart)$/,
            'phone-pc-only.ts'
        );
        give(
            /^(node:)?(crypto|perf_hooks|v8|worker_threads)$|^better-sqlite3$/,
            'phone-node.ts'
        );
        give(
            /^electron$|\/services\/database-worker-client$|\/database\/connection$/,
            'phone-main-process.ts'
        );
        // The shared schema's files also open, copy and check a file on the
        // PC's disk. Nothing of that is asked here: the app holds the file.
        build.onResolve({ filter: /^(node:)?(fs|os|path)$/ }, (asked) =>
            /[\\/]libs[\\/]shared[\\/]database[\\/]/.test(asked.importer)
                ? { path: asked.path, namespace: 'no-disk' }
                : undefined
        );
        build.onLoad({ filter: /.*/, namespace: 'no-disk' }, () => ({
            contents: 'module.exports = {};',
        }));
    },
};

/**
 * The PC's database worker for the page of the phone's app (4.12), with the
 * PC's handlers of the page's requests: the same operations, on the database
 * the app keeps. Apart from build-worker.js, so that a piece missing on the
 * phone never stops a build of the PC's app.
 */
function buildPhoneWorker(outfile) {
    return esbuild.build({
        entryPoints: [path.join(workers, 'phone/phone-worker.ts')],
        outfile,
        bundle: true,
        platform: 'browser',
        target: 'es2022',
        format: 'iife',
        minify: true,
        tsconfig: path.join(root, 'tsconfig.base.json'),
        inject: [path.join(workers, 'phone/phone-node-globals.ts')],
        plugins: [phonePieces],
        logLevel: 'error',
    });
}

module.exports = { buildPhoneWorker };

if (require.main === module) {
    const outfile = path.join(
        root,
        'dist/apps/phone-worker/phone-base.worker.js'
    );
    buildPhoneWorker(outfile).then(
        () => console.log(`✅ ${path.relative(root, outfile)}`),
        () => process.exit(1)
    );
}
