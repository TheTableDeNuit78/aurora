import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { packagedExecutableName } from '../packaging/packaged-executable.mjs';

const args = process.argv.slice(2);
const normalizedArgs = args[0] === '--' ? args.slice(1) : args;
const [platformArg, arch = ''] = normalizedArgs;
const currentPlatform =
    platformArg ??
    (process.platform === 'darwin'
        ? 'macos'
        : process.platform === 'win32'
          ? 'windows'
          : 'linux');

const workspaceRoot = process.cwd();
const executablesRoot = path.join(workspaceRoot, 'dist', 'executables');
const remoteDebuggingPort = '9222';

function ensureFile(filePath) {
    return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
}

function findUnpackedExecutable(prefix, executableNames) {
    if (!fs.existsSync(executablesRoot)) {
        return undefined;
    }

    const unpackedDirs = fs
        .readdirSync(executablesRoot, { withFileTypes: true })
        .filter(
            (entry) =>
                entry.isDirectory() &&
                entry.name.startsWith(prefix) &&
                entry.name.endsWith('-unpacked')
        )
        .map((entry) => path.join(executablesRoot, entry.name));

    for (const unpackedDir of unpackedDirs) {
        for (const executableName of executableNames) {
            const executablePath = path.join(unpackedDir, executableName);
            if (ensureFile(executablePath)) {
                return executablePath;
            }
        }
    }

    return undefined;
}

// The executable is named after electron-builder.json (« Aurora » since
// choice C31), never written here: the old name outlived the rename.
const builderConfig = JSON.parse(
    fs.readFileSync(path.join(workspaceRoot, 'electron-builder.json'), 'utf8')
);

function resolvePackagedExecutable() {
    if (currentPlatform === 'macos') {
        const executableName = packagedExecutableName(builderConfig, 'macos');
        const candidates = [
            {
                arch: 'x64',
                executable: path.join(executablesRoot, 'mac', executableName),
            },
            {
                arch: 'arm64',
                executable: path.join(
                    executablesRoot,
                    'mac-arm64',
                    executableName
                ),
            },
        ];

        const match = candidates.find(
            (candidate) => (!arch || candidate.arch === arch) && ensureFile(candidate.executable)
        );
        return match?.executable;
    }

    if (currentPlatform === 'windows') {
        return findUnpackedExecutable('win', [
            packagedExecutableName(builderConfig, 'windows'),
        ]);
    }

    if (currentPlatform === 'linux') {
        return findUnpackedExecutable('linux', [
            packagedExecutableName(builderConfig, 'linux'),
        ]);
    }

    return undefined;
}

const executable = resolvePackagedExecutable();

if (!executable) {
    console.error(
        `Unable to resolve a packaged executable for ${currentPlatform}${arch ? ` (${arch})` : ''}.`
    );
    process.exit(1);
}

console.log(`Launching packaged app: ${executable}`);
console.log(
    `After the window opens, connect with: agent-browser --cdp ${remoteDebuggingPort} tab list`
);

const child = spawn(executable, [`--remote-debugging-port=${remoteDebuggingPort}`], {
    stdio: 'inherit',
    detached: false,
});

child.on('exit', (code) => {
    process.exit(code ?? 0);
});
