import path from 'node:path';

const PLATFORM_KEYS = { windows: 'win', macos: 'mac', linux: 'linux' };

/**
 * The packaged app's executable, relative to its unpacked folder, by
 * app-builder-lib 26's rules: Windows and macOS take
 * `<platform>.executableName ?? executableName ?? productName`
 * (`appInfo.js:56-57`; `electron/ElectronFramework.js:48-49` renames
 * electron.exe to it), Linux `<linux>.executableName ?? executableName`,
 * else the package name in lower case (`linuxPackager.js:15-16`). Read from
 * electron-builder.json, so a rename (« IPTVnator » → « Aurora », choice C31)
 * cannot leave a launcher looking for a file no longer built.
 */
export function packagedExecutableName(builderConfig, platform) {
    const platformKey = PLATFORM_KEYS[platform];
    if (!platformKey) {
        throw new Error(`Unknown platform "${platform}".`);
    }
    const configured =
        builderConfig[platformKey]?.executableName ??
        builderConfig.executableName;
    if (platform === 'linux') {
        return configured ?? builderConfig.extraMetadata?.name?.toLowerCase();
    }
    const productFilename = configured ?? builderConfig.productName;
    if (platform === 'windows') {
        return `${productFilename}.exe`;
    }
    return path.join(
        `${productFilename}.app`,
        'Contents',
        'MacOS',
        productFilename
    );
}
