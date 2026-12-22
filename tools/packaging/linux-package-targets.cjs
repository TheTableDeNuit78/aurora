// The Linux package targets and architectures electron-builder works with.
// C318 c (3b3b2b): these helpers lived in embedded-mpv-packaging.cjs, but
// nothing in them is about the embedded MPV runtime; the afterPack hook and
// the package layout verifier read them from here, so they no longer load
// the runtime packaging module at all.

// electron-builder passes `arch` to afterPack as a builder-util Arch enum
// value; this table mirrors that enum's declaration order.
const ELECTRON_BUILDER_ARCH_NAMES = [
    'ia32',
    'x64',
    'armv7l',
    'arm64',
    'universal',
];

function resolveElectronBuilderArchName(arch) {
    if (typeof arch === 'string') {
        return ELECTRON_BUILDER_ARCH_NAMES.includes(arch) ? arch : null;
    }
    return ELECTRON_BUILDER_ARCH_NAMES[arch] ?? null;
}

function resolveConfiguredLinuxTargetNames(configuredTargets, targetArch) {
    if (!Array.isArray(configuredTargets)) {
        throw new TypeError('Electron Builder linux.target must be an array.');
    }
    const archName = resolveElectronBuilderArchName(targetArch);
    if (!archName) {
        throw new Error(
            `Unknown Electron Builder architecture: ${String(targetArch)}.`
        );
    }

    const targetNames = new Set();
    for (const target of configuredTargets) {
        const targetName =
            typeof target === 'string'
                ? target
                : target && typeof target === 'object'
                  ? target.target
                  : null;
        if (typeof targetName !== 'string' || targetName.trim() === '') {
            throw new Error(
                'Electron Builder Linux targets must have a non-empty target name.'
            );
        }

        if (target && typeof target === 'object' && target.arch !== undefined) {
            const configuredArches = Array.isArray(target.arch)
                ? target.arch
                : [target.arch];
            const configuredArchNames = configuredArches.map(
                (configuredArch) => {
                    const configuredArchName =
                        resolveElectronBuilderArchName(configuredArch);
                    if (!configuredArchName) {
                        throw new Error(
                            `Unknown Electron Builder architecture: ${String(
                                configuredArch
                            )}.`
                        );
                    }
                    return configuredArchName;
                }
            );
            if (!configuredArchNames.includes(archName)) {
                continue;
            }
        }
        targetNames.add(targetName.trim().toLowerCase());
    }

    if (targetNames.size === 0) {
        throw new Error(
            `Electron Builder has no Linux targets configured for ${archName}.`
        );
    }
    return [...targetNames].sort();
}

// Maps electron-builder Linux output directory names (`linux-unpacked`,
// `linux-arm64-unpacked`, ...) to the package architecture. `null` when the
// name is not a Linux unpacked directory.
function linuxUnpackedDirArch(unpackedDirName) {
    const match = /^linux-(?:([a-z0-9_]+)-)?unpacked$/.exec(unpackedDirName);
    if (!match) {
        return null;
    }
    return match[1] ?? 'x64';
}

module.exports = {
    ELECTRON_BUILDER_ARCH_NAMES,
    linuxUnpackedDirArch,
    resolveConfiguredLinuxTargetNames,
    resolveElectronBuilderArchName,
};
