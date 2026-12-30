const esbuild = require('esbuild');
const path = require('path');

// Node.js built-in modules that should be externalized
const nodeBuiltins = [
    'assert',
    'async_hooks',
    'buffer',
    'child_process',
    'cluster',
    'console',
    'constants',
    'crypto',
    'dgram',
    'dns',
    'domain',
    'events',
    'fs',
    'http',
    'http2',
    'https',
    'inspector',
    'module',
    'net',
    'os',
    'path',
    'perf_hooks',
    'process',
    'punycode',
    'querystring',
    'readline',
    'repl',
    'stream',
    'string_decoder',
    'sys',
    'timers',
    'tls',
    'trace_events',
    'tty',
    'url',
    'util',
    'v8',
    'vm',
    'worker_threads',
    'zlib',
];

// Native modules that must be externalized (loaded at runtime)
const nativeModules = ['better-sqlite3'];

const isProduction = process.env.NODE_ENV === 'production';
const isPerformance = process.argv.includes('--performance');
const buildMode = isPerformance
    ? 'performance'
    : isProduction
      ? 'production'
      : 'development';

async function buildWorker() {
    try {
        const workers = [
            {
                label: 'EPG parser worker',
                entry: path.join(
                    __dirname,
                    'src/app/workers/epg-parser.worker.ts'
                ),
                outfile: path.join(
                    __dirname,
                    '../../dist/apps/electron-backend/workers/epg-parser.worker.js'
                ),
            },
            {
                label: 'database worker',
                entry: path.join(
                    __dirname,
                    'src/app/workers/database.worker.ts'
                ),
                outfile: path.join(
                    __dirname,
                    '../../dist/apps/electron-backend/workers/database.worker.js'
                ),
            },
            {
                label: 'playlist refresh worker',
                entry: path.join(
                    __dirname,
                    'src/app/workers/playlist-refresh.worker.ts'
                ),
                outfile: path.join(
                    __dirname,
                    '../../dist/apps/electron-backend/workers/playlist-refresh.worker.js'
                ),
            },
        ];

        for (const worker of workers) {
            console.log(
                `Building ${worker.label} with esbuild (${buildMode})...`
            );

            await esbuild.build({
                entryPoints: [worker.entry],
                bundle: true,
                platform: 'node',
                target: 'node18',
                format: 'cjs',
                outfile: worker.outfile,
                external: [
                    ...nodeBuiltins.map((m) => `node:${m}`),
                    ...nodeBuiltins,
                    ...nativeModules,
                ],
                sourcemap: isPerformance || !isProduction,
                minify: isProduction || isPerformance,
                alias: {
                    '@iptvnator/shared/interfaces/history-sync': path.join(
                        __dirname,
                        '../../libs/shared/interfaces/src/history-sync.ts'
                    ),
                    '@iptvnator/shared/database/history-sync': path.join(
                        __dirname,
                        '../../libs/shared/database/src/history-sync.ts'
                    ),
                    '@iptvnator/shared/interfaces/favorites-sync': path.join(
                        __dirname,
                        '../../libs/shared/interfaces/src/favorites-sync.ts'
                    ),
                    '@iptvnator/shared/database/favorites-sync': path.join(
                        __dirname,
                        '../../libs/shared/database/src/favorites-sync.ts'
                    ),
                    '@iptvnator/shared/interfaces/activity-sync': path.join(
                        __dirname,
                        '../../libs/shared/interfaces/src/activity-sync.ts'
                    ),
                    '@iptvnator/shared/database/activity-sync': path.join(
                        __dirname,
                        '../../libs/shared/database/src/activity-sync.ts'
                    ),
                    // The Home list merged between two PCs
                    // (backup-setting-merge.ts, 3R-FIREBASE-VIDER-ACCUEIL-F5).
                    '@iptvnator/shared/interfaces/aurora-sync': path.join(
                        __dirname,
                        '../../libs/shared/interfaces/src/aurora-sync.ts'
                    ),
                    '@iptvnator/shared/interfaces/xtream-category-visibility':
                        path.join(
                            __dirname,
                            '../../libs/shared/interfaces/src/lib/xtream-category-visibility.ts'
                        ),
                    '@iptvnator/shared/interfaces/xtream-category-language-exceptions':
                        path.join(
                            __dirname,
                            '../../libs/shared/interfaces/src/lib/xtream-category-language-exceptions.ts'
                        ),
                    // How a typed term finds a title (content-search.util.ts).
                    '@iptvnator/shared/interfaces/title-search': path.join(
                        __dirname,
                        '../../libs/shared/interfaces/src/lib/title-search.util.ts'
                    ),
                    // The sites of the pictures (picture-sites.operations.ts).
                    '@iptvnator/shared/interfaces/moved-picture-sites':
                        path.join(
                            __dirname,
                            '../../libs/shared/interfaces/src/lib/moved-picture-sites.ts'
                        ),
                    // A title under another number (xtream-replaced-titles.ts).
                    '@iptvnator/shared/interfaces/replaced-titles': path.join(
                        __dirname,
                        '../../libs/shared/interfaces/src/lib/replaced-titles.ts'
                    ),
                    // Another account's titles (account-takeover.operations.ts).
                    '@iptvnator/shared/interfaces/account-takeover-match':
                        path.join(
                            __dirname,
                            '../../libs/shared/interfaces/src/lib/account-takeover-match.ts'
                        ),
                    '@iptvnator/shared/interfaces': path.join(
                        __dirname,
                        '../../libs/shared/interfaces/src/index.ts'
                    ),
                    // The backup's places, read in the titles heard worker
                    // (backup-restore-children.ts).
                    '@iptvnator/shared/firebase-backup': path.join(
                        __dirname,
                        '../../libs/shared/firebase-backup/src/index.ts'
                    ),
                    // The film handed over to his phone (live-places.ts, there).
                    '@iptvnator/shared/interfaces/aurora-playing-film':
                        path.join(
                            __dirname,
                            '../../libs/shared/interfaces/src/lib/aurora-playing-film.ts'
                        ),
                    '@iptvnator/shared/m3u-utils': path.join(
                        __dirname,
                        '../../libs/shared/m3u-utils/src/index.ts'
                    ),
                    '@iptvnator/shared/database': path.join(
                        __dirname,
                        '../../libs/shared/database/src/index.ts'
                    ),
                    '@iptvnator/shared/database/schema': path.join(
                        __dirname,
                        '../../libs/shared/database/src/lib/schema.ts'
                    ),
                    '@iptvnator/shared/database/path-utils': path.join(
                        __dirname,
                        '../../libs/shared/database/src/lib/path-utils.ts'
                    ),
                    '@iptvnator/shared/database/app-playlist': path.join(
                        __dirname,
                        '../../libs/shared/database/src/lib/app-playlist.ts'
                    ),
                },
            });
        }

        console.log('✅ Workers built successfully!');
    } catch (error) {
        console.error('❌ Worker build failed:', error);
        process.exit(1);
    }
}

buildWorker();
