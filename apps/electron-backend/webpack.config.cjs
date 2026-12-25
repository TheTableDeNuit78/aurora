/**
 * nx-electron build hook (project.json `webpackConfig`).
 *
 * The backend compiles with TypeScript's NodeNext resolution, which spells a
 * relative dynamic import with a `.js` extension (main.ts loads
 * `./app/startup/deferred-events.js`). webpack must map that back onto the
 * `.ts` source, which is what `resolve.extensionAlias` does.
 *
 * The packages written in plain JavaScript are built into the bundle: left
 * beside it, axios and drizzle-orm alone were 200 small files read one by one
 * at every launch, on the thread that opens the window. project.json's
 * `externalDependencies` names the ones that stay outside: a native file or
 * a binary of their own (better-sqlite3, koffi, ffmpeg-static), and the
 * settings (electron-conf). main.spec.ts holds that list.
 */
module.exports = (config) => {
    // Async chunks keep their webpackChunkName instead of a numeric id, so
    // packaging and the layout check can list them by name.
    config.output = { ...config.output, chunkFilename: '[name].js' };
    // One file for each: webpack would otherwise move the packages of a chunk
    // loaded later into a file of their own, which the packaging does not take
    // (project.json, `files`). The installed app would not open.
    config.optimization = { ...config.optimization, splitChunks: false };
    config.resolve = {
        ...config.resolve,
        extensionAlias: {
            ...config.resolve?.extensionAlias,
            '.js': ['.ts', '.js'],
        },
    };
    return config;
};
