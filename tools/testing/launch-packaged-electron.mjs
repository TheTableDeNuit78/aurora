import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { packagedExecutableName } from '../packaging/packaged-executable.mjs';

const workspaceRoot = process.cwd();
const executablesRoot = path.join(workspaceRoot, 'dist', 'executables');
const remoteDebuggingPort = '9222';

function ensureFile(filePath) {
    return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
}

function findUnpackedExecutable(executableName) {
    if (!fs.existsSync(executablesRoot)) {
        return undefined;
    }

    const unpackedDirs = fs
        .readdirSync(executablesRoot, { withFileTypes: true })
        .filter(
            (entry) =>
                entry.isDirectory() &&
                entry.name.startsWith('win') &&
                entry.name.endsWith('-unpacked')
        )
        .map((entry) => path.join(executablesRoot, entry.name));

    for (const unpackedDir of unpackedDirs) {
        const executablePath = path.join(unpackedDir, executableName);
        if (ensureFile(executablePath)) {
            return executablePath;
        }
    }

    return undefined;
}

// The executable is named after electron-builder.json (« Aurora » since
// choice C31), never written here: the old name outlived the rename.
const builderConfig = JSON.parse(
    fs.readFileSync(path.join(workspaceRoot, 'electron-builder.json'), 'utf8')
);

const executable = findUnpackedExecutable(
    packagedExecutableName(builderConfig)
);

if (!executable) {
    console.error('Unable to find the packaged Windows executable.');
    process.exit(1);
}

console.log(`Launching packaged app: ${executable}`);
console.log(
    `After the window opens, connect with: agent-browser --cdp ${remoteDebuggingPort} tab list`
);

const child = spawn(
    executable,
    [`--remote-debugging-port=${remoteDebuggingPort}`],
    {
        stdio: 'inherit',
        detached: false,
    }
);

child.on('exit', (code) => {
    process.exit(code ?? 0);
});
