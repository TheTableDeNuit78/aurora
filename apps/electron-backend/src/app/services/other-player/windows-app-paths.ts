/** The path Windows kept for a program (`vlc.exe`); `null` when it has none. */
export type AppPathOf = (program: string) => string | null;

const HKEY_CURRENT_USER = -2147483647;
const HKEY_LOCAL_MACHINE = -2147483646;
const RRF_RT_REG_SZ = 0x2;
/** The longest path Windows gives, in UTF-16 units. */
const PATH_UNITS = 32_768;
/** Where each program installed says how to start it. */
const APP_PATHS = 'Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\';

/**
 * Windows is asked itself, through koffi (MIT), as `openWindowsScreen` does:
 * no command is run, and nothing is searched on his disks.
 */
export async function openAppPaths(): Promise<AppPathOf> {
    const koffi = await import('koffi');
    const readValue = koffi
        .load('advapi32.dll')
        .func(
            'int32_t __stdcall RegGetValueW(intptr_t key, str16 name, str16 value, uint32_t flags, void *type, _Out_ uint16_t *data, _Inout_ uint32_t *bytes)'
        );

    return (program) => {
        // His own installs first: they are the ones he chose for himself.
        for (const root of [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE]) {
            const path = new Uint16Array(PATH_UNITS);
            const bytes = [path.byteLength];
            const missing = readValue(
                root,
                APP_PATHS + program,
                null,
                RRF_RT_REG_SZ,
                null,
                path,
                bytes
            );
            if (missing) continue;
            // Its size counts the zero that ends it; some write it in quotes.
            const text = Buffer.from(path.buffer, 0, Math.max(bytes[0] - 2, 0))
                .toString('utf16le')
                .replace(/^"|"$/g, '')
                .trim();
            if (text) return text;
        }
        return null;
    };
}
