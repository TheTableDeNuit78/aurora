/**
 * Which Firebase backup this phone reads (the mobile app, 4.2): what its card
 * in Settings asks for, kept from one start to the next.
 */

const PROJECT_KEY = 'aurora:phone-firebase';

/** What fills the fields again after a start; never the password. */
export interface PhoneFirebaseProject {
    readonly apiKey: string;
    readonly databaseUrl: string;
    readonly email: string;
    /** The last reading that worked, epoch ms; 0: none yet. */
    readonly readAt: number;
    /** The phone's vault holds the connection: nothing is to be typed. */
    readonly held: boolean;
}

export const NO_PROJECT: PhoneFirebaseProject = {
    apiKey: '',
    databaseUrl: '',
    email: '',
    readAt: 0,
    held: false,
};

export function readProject(): PhoneFirebaseProject {
    try {
        const kept = JSON.parse(
            localStorage.getItem(PROJECT_KEY) ?? '{}'
        ) as Partial<Record<keyof PhoneFirebaseProject, unknown>> | null;
        const text = (value: unknown): string =>
            typeof value === 'string' ? value : '';
        return {
            apiKey: text(kept?.apiKey),
            databaseUrl: text(kept?.databaseUrl),
            email: text(kept?.email),
            readAt: typeof kept?.readAt === 'number' ? kept.readAt : 0,
            held: kept?.held === true,
        };
    } catch {
        return NO_PROJECT;
    }
}

export function writeProject(project: PhoneFirebaseProject): void {
    try {
        if (project === NO_PROJECT) localStorage.removeItem(PROJECT_KEY);
        else localStorage.setItem(PROJECT_KEY, JSON.stringify(project));
    } catch {
        // Not kept: the fields are typed again after the next start.
    }
}

/**
 * The block « firebaseConfig » of the Firebase console, pasted whole in the
 * first field: 39 random characters and an address are not to be typed on a
 * phone. `null`: a plain key.
 */
export function pastedProject(
    text: string
): { readonly apiKey: string; readonly databaseUrl: string } | null {
    const valueOf = (name: string): string =>
        new RegExp(`${name}["']?\\s*:\\s*["']([^"']+)["']`, 'i').exec(
            text
        )?.[1] ?? '';
    const apiKey = valueOf('apiKey');
    return apiKey === ''
        ? null
        : { apiKey, databaseUrl: valueOf('databaseURL') };
}
