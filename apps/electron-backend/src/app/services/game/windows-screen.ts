/** What is in front of him, as Windows says it. */
export interface FrontApp {
    /**
     * `SHQueryUserNotificationState`: 2 when something fills the screen, 3
     * when a Direct3D program has it for itself; `null` when Windows does not
     * say.
     */
    readonly screen: number | null;
    readonly pid: number;
    /** Its program; `null` when Windows keeps it to itself. */
    readonly path: string | null;
}

export interface WindowsScreen {
    /** `null` while nothing is in front (the locked screen). */
    front(): FrontApp | null;
    /** The programs Windows itself took for games, in lower case. */
    games(): ReadonlySet<string>;
}

const ERROR_NO_MORE_ITEMS = 259;
const HKEY_CURRENT_USER = -2147483647;
const KEY_READ = 0x20019;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const RRF_RT_REG_SZ = 0x2;
/** The longest path Windows gives, in UTF-16 units. */
const PATH_UNITS = 32_768;
/** The longest name of a registry key, its end included. */
const KEY_UNITS = 256;
/** Where Windows keeps the programs it saw to be games (its Game Bar). */
const GAMES_KEY = 'System\\GameConfigStore\\Children';

/**
 * Idea 148: Electron does not say what is in front, nor whether it fills the
 * screen. Windows is asked itself, through koffi (MIT): 0.24 ms a look, 3.9 ms
 * for its 91 games, 13 ms to load koffi once (measured on 23 Dec 2026), where
 * PowerShell takes 2 to 4 s of a game's processor each time.
 */
export async function openWindowsScreen(): Promise<WindowsScreen> {
    const koffi = await import('koffi');
    const advapi32 = koffi.load('advapi32.dll');
    const kernel32 = koffi.load('kernel32.dll');
    const shell32 = koffi.load('shell32.dll');
    const user32 = koffi.load('user32.dll');

    const queryState = shell32.func(
        'int32_t __stdcall SHQueryUserNotificationState(_Out_ int32_t *state)'
    );
    const foregroundWindow = user32.func(
        'intptr_t __stdcall GetForegroundWindow()'
    );
    const windowProcess = user32.func(
        'uint32_t __stdcall GetWindowThreadProcessId(intptr_t window, _Out_ uint32_t *pid)'
    );
    const openProcess = kernel32.func(
        'intptr_t __stdcall OpenProcess(uint32_t access, int32_t inherit, uint32_t pid)'
    );
    const processPath = kernel32.func(
        'int32_t __stdcall QueryFullProcessImageNameW(intptr_t process, uint32_t flags, _Out_ uint16_t *path, _Inout_ uint32_t *units)'
    );
    const closeHandle = kernel32.func(
        'int32_t __stdcall CloseHandle(intptr_t handle)'
    );
    const openKey = advapi32.func(
        'int32_t __stdcall RegOpenKeyExW(intptr_t key, str16 name, uint32_t options, uint32_t access, _Out_ intptr_t *opened)'
    );
    const nextKey = advapi32.func(
        'int32_t __stdcall RegEnumKeyExW(intptr_t key, uint32_t index, _Out_ uint16_t *name, _Inout_ uint32_t *units, void *reserved, void *type, void *typeUnits, void *written)'
    );
    const readValue = advapi32.func(
        'int32_t __stdcall RegGetValueW(intptr_t key, str16 name, str16 value, uint32_t flags, void *type, _Out_ uint16_t *data, _Inout_ uint32_t *bytes)'
    );
    const closeKey = advapi32.func(
        'int32_t __stdcall RegCloseKey(intptr_t key)'
    );

    const pathOf = (pid: number): string | null => {
        const handle = openProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if (!handle) return null;
        try {
            const path = new Uint16Array(PATH_UNITS);
            const units = [path.length];
            return processPath(handle, 0, path, units)
                ? textOf(path, units[0])
                : null;
        } finally {
            closeHandle(handle);
        }
    };

    return {
        front: () => {
            const window = foregroundWindow();
            if (!window) return null;
            const pid = [0];
            windowProcess(window, pid);
            if (!pid[0]) return null;
            const state = [0];
            const said = queryState(state) === 0;
            return {
                path: pathOf(pid[0]),
                pid: pid[0],
                screen: said ? state[0] : null,
            };
        },
        games: () => {
            const games = new Set<string>();
            const key = [0];
            // Never made: no game was ever played on this PC.
            if (openKey(HKEY_CURRENT_USER, GAMES_KEY, 0, KEY_READ, key)) {
                return games;
            }
            try {
                for (let index = 0; ; index++) {
                    const name = new Uint16Array(KEY_UNITS);
                    const units = [name.length];
                    const ended = nextKey(
                        key[0],
                        index,
                        name,
                        units,
                        null,
                        null,
                        null,
                        null
                    );
                    if (ended === ERROR_NO_MORE_ITEMS) return games;
                    if (ended) throw new Error(`RegEnumKeyExW: ${ended}`);
                    const path = new Uint16Array(PATH_UNITS);
                    const bytes = [path.byteLength];
                    // Most have none: a game from the Store, or a removed one.
                    const missing = readValue(
                        key[0],
                        textOf(name, units[0]),
                        'MatchedExeFullPath',
                        RRF_RT_REG_SZ,
                        null,
                        path,
                        bytes
                    );
                    if (missing) continue;
                    // Its size counts the zero that ends it.
                    games.add(textOf(path, bytes[0] / 2 - 1).toLowerCase());
                }
            } finally {
                closeKey(key[0]);
            }
        },
    };
}

function textOf(units: Uint16Array, length: number): string {
    return Buffer.from(units.buffer, 0, length * 2).toString('utf16le');
}
