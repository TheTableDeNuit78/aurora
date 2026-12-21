/**
 * The packaged app's executable, by app-builder-lib 26's rule for Windows:
 * `win.executableName ?? executableName ?? productName` (`appInfo.js:56-57`;
 * `electron/ElectronFramework.js:48-49` renames electron.exe to it). Read
 * from electron-builder.json, so a rename (« IPTVnator » → « Aurora », choice
 * C31) cannot leave a launcher looking for a file no longer built.
 */
export function packagedExecutableName(builderConfig) {
    const name =
        builderConfig.win?.executableName ??
        builderConfig.executableName ??
        builderConfig.productName;
    return `${name}.exe`;
}
