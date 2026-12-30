import { inject, Injectable, Injector, signal } from '@angular/core';
import type { XtreamUserDataEdit } from '@iptvnator/services';
import type { FirebaseSession } from '@iptvnator/shared/firebase-backup';
import type {
    FirebaseBackupFileConnection,
    FirebaseBackupFileRestore,
} from '@iptvnator/shared/interfaces';
import { connectionOfFile } from './phone-file-connection';
import type {
    MayTake,
    PhoneFirebaseAnswer,
    PhoneFirebaseConnection,
    PhoneFirebaseOutcome,
    PhoneFirebaseSignIn,
} from './phone-firebase';
import {
    forgetGestures,
    gesturesOwner,
    noteGestures,
    waitingGestures,
} from './phone-gestures';
import type { PhoneSender } from './phone-outgoing';
import { connectionInVault, keepInVault } from './phone-vault';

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

const NO_PROJECT: PhoneFirebaseProject = {
    apiKey: '',
    databaseUrl: '',
    email: '',
    readAt: 0,
    held: false,
};

/** After these, only the password opens the backup again. */
const ASKS_PASSWORD = ['signed-out', 'unreadable', 'denied', 'vault-lost'];

/** He goes from one app to another: not read again at each return. */
const REREAD_MS = 60_000;

/**
 * The phone app's own Firebase backup (the mobile app, 4.2 and 4.3): connected
 * once, it stays so from one start to the next, through the phone's vault.
 * Settings can be left during a reading. The reading itself loads at the
 * first press, or a few seconds after the start (4.65); the sending, with the
 * first thing he does on this phone (5.1).
 */
@Injectable({ providedIn: 'root' })
export class PhoneFirebaseService {
    private readonly injector = inject(Injector);
    private connection: PhoneFirebaseConnection | null = null;
    /** `rereadQuietly` is at work, its wait included. */
    private looking = false;
    /** `null`: nothing left this phone since it is connected. */
    private sender: PhoneSender | null = null;

    readonly project = signal(readProject());
    readonly connected = signal(this.project().held);
    readonly reading = signal(false);
    /** The last reading's end; `null`: none, or it failed. */
    readonly outcome = signal<PhoneFirebaseOutcome | null>(null);
    /** Why it failed, by its code; `null`: it did not. */
    readonly error = signal<string | null>(null);

    /** The connection of the last start, asked of the vault at once. */
    private readonly woken = this.wake();

    connect(signIn: PhoneFirebaseSignIn): Promise<void> {
        const { apiKey, databaseUrl, email, password } = signIn;
        if (![apiKey, databaseUrl, email, password].every((it) => it.trim())) {
            this.outcome.set(null);
            this.error.set('missing-fields');
            return Promise.resolve();
        }
        const { readAt, held } = NO_PROJECT;
        return this.read(
            async () =>
                (await import('./phone-firebase')).connectPhoneFirebase(
                    this.injector,
                    signIn
                ),
            { apiKey, databaseUrl, email, readAt, held }
        );
    }

    async reread(): Promise<void> {
        await this.woken;
        if (!this.connected()) return;
        const project = this.project();
        await this.read(() => this.askAgain(project), project);
    }

    /**
     * At each opening (4.65), with nothing to press: what a PC changed since is
     * here. As « Relire », but the app takes it once nothing plays and no
     * finger is on the page, and only what asks for the password again is said:
     * without the internet, the next opening tries again.
     */
    async rereadQuietly(): Promise<void> {
        await this.woken;
        const project = this.project();
        if (
            this.looking ||
            !this.connected() ||
            Math.abs(Date.now() - project.readAt) < REREAD_MS
        )
            return;
        this.looking = true;
        // « Relire » pressed meanwhile, or signed out: his press wins.
        const overtaken = () => this.reading() || this.project() !== project;
        let taking = false;
        let old = false;
        try {
            const { quietMoment } = await import('./phone-firebase');
            const mayTake = async () => {
                const arrived = Date.now();
                await quietMoment(this.injector);
                // The app left meanwhile: its return asks again.
                if (document.hidden || overtaken()) return false;
                // After a whole film, or a night in his pocket: read anew.
                old = Date.now() - arrived >= REREAD_MS;
                taking = !old;
                if (taking) this.reading.set(true);
                return taking;
            };
            let answer: PhoneFirebaseAnswer;
            do {
                old = false;
                answer = await this.askAgain(project, mayTake);
            } while (old);
            if (answer.ok) {
                this.outcome.set(null);
                this.error.set(null);
                this.keepRead(answer.connection, project);
            } else if (ASKS_PASSWORD.includes(answer.error) && !overtaken()) {
                this.outcome.set(null);
                this.refused(answer.error);
            }
        } catch {
            // The vault, or the code, did not come: the next opening asks again.
        } finally {
            if (taking) this.reading.set(false);
            this.looking = false;
        }
    }

    async disconnect(): Promise<void> {
        await this.woken;
        if (this.reading() || !this.connected()) return;
        const { connection } = this;
        this.leave();
        this.outcome.set(null);
        this.error.set(null);
        this.keepProject(NO_PROJECT);
        forgetGestures();
        if (connection !== null)
            (await import('./phone-firebase')).forgetPhoneFirebase(connection);
    }

    /**
     * What he just did here, at `at` (5.1). Noted while his password is asked
     * again too: it leaves once he typed it.
     */
    async gesture(edit: XtreamUserDataEdit, at: number): Promise<void> {
        const project = this.project();
        if (project.email === '') return;
        if (!noteGestures(gesturesOwner(project), edit, at)) return;
        const sender = await this.outgoing();
        // Behind, Android may stop the app before the 30 s are over: the last
        // place in a film would wait for the next opening.
        if (document.hidden) await sender?.flush();
        else sender?.changed();
    }

    /** All that waits, now: the app opens, or goes behind. */
    async send(): Promise<void> {
        await (await this.outgoing())?.flush();
    }

    /** The internet is back. */
    async retrySend(): Promise<void> {
        (await this.outgoing())?.retry();
    }

    /**
     * The titles his PCs heard in French (4.7): once a day, when the moment is
     * right (`readHeardOfTheDay`); nothing says it, no screen waits for it.
     */
    async hear(): Promise<void> {
        await this.woken;
        const { connection } = this;
        if (connection === null) return;
        try {
            const { readHeardOfTheDay } = await import('./phone-heard');
            await readHeardOfTheDay(this.injector, this.project(), connection);
        } catch {
            // Its code did not load: the next look asks again.
        }
    }

    /**
     * For the backup file this phone writes (4.36). `undefined`: not connected,
     * or the vault does not answer; the file is written without it.
     */
    async connectionForFile(): Promise<
        FirebaseBackupFileConnection | undefined
    > {
        await this.woken;
        if (!this.connected()) return undefined;
        try {
            const held = this.connection ?? (await connectionInVault(window));
            if (held === null) return undefined;
            const { apiKey, databaseUrl, email } = this.project();
            return { apiKey, databaseUrl, email, ...held };
        } catch {
            return undefined;
        }
    }

    /**
     * The connection of a backup file taken back (4.2). As on the PC, a phone
     * already connected keeps its own, and one waiting for its password takes
     * it only for the same backup. `undefined`: none in the file. The reading
     * is not waited for: it takes its turn after this restore.
     */
    async takeFromFile(
        value: unknown
    ): Promise<FirebaseBackupFileRestore | undefined> {
        if (value === undefined) return undefined;
        await this.woken;
        if (this.reading() || this.connected()) return 'kept';
        const file = connectionOfFile(value);
        if (file === null) return 'invalid';
        const { session, key, ...project } = file;
        const { email, databaseUrl, readAt } = this.project();
        const another =
            email !== project.email || databaseUrl !== project.databaseUrl;
        if (email !== '' && another) return 'kept';
        this.keepProject({ ...project, readAt, held: false });
        this.stay({ session, key });
        void this.reread();
        return 'restored';
    }

    /** `null`: not connected, or nothing waits; its code is not loaded then. */
    private async outgoing(): Promise<PhoneSender | null> {
        await this.woken;
        const project = this.project();
        const owner = gesturesOwner(project);
        if (this.connection === null || waitingGestures(owner).length === 0)
            return null;
        if (this.sender?.owner === owner) return this.sender;
        try {
            const { PhoneSender } = await import('./phone-outgoing');
            // Another call was quicker, or he left meanwhile.
            if (this.sender?.owner === owner) return this.sender;
            if (
                this.connection === null ||
                gesturesOwner(this.project()) !== owner
            )
                return null;
            this.forgetSender();
            const sender: PhoneSender = new PhoneSender(
                owner,
                this.injector,
                project,
                {
                    connection: () =>
                        this.sender === sender ? this.connection : null,
                    onSession: (session) => this.keepSession(session),
                    onRefused: (error) => {
                        if (this.sender !== sender) return;
                        this.forgetSender();
                        // A reading under way finds it out by itself.
                        if (!ASKS_PASSWORD.includes(error) || this.reading())
                            return;
                        this.outcome.set(null);
                        this.refused(error);
                    },
                }
            );
            this.sender = sender;
            return sender;
        } catch {
            // Its code did not load: the next gesture asks again.
            return null;
        }
    }

    private forgetSender(): void {
        this.sender?.stop();
        this.sender = null;
    }

    /** Renewed by a send. Kept, or each start would renew it again. */
    private keepSession(session: FirebaseSession): void {
        if (this.connection?.session.uid === session.uid)
            this.stay({ ...this.connection, session });
    }

    private async wake(): Promise<void> {
        if (!this.connected()) return;
        try {
            this.connection = await connectionInVault(window);
            if (this.connection !== null) return;
            this.leave();
            this.error.set('vault-lost');
        } catch {
            // The app did not answer: « Relire » asks it again.
        }
    }

    private async read(
        run: () => Promise<PhoneFirebaseAnswer>,
        project: PhoneFirebaseProject
    ): Promise<void> {
        if (this.reading()) return;
        this.reading.set(true);
        this.outcome.set(null);
        this.error.set(null);
        const again = this.connected();
        try {
            const answer = await run();
            if (answer.ok) {
                this.outcome.set(answer.outcome);
                this.keepRead(answer.connection, project);
            } else if (again) this.refused(answer.error);
            else this.error.set(answer.error);
        } catch {
            this.error.set('unknown');
        } finally {
            this.reading.set(false);
        }
    }

    /** @param mayTake asked once it is read, before the app takes it. */
    private async askAgain(
        project: PhoneFirebaseProject,
        mayTake?: MayTake
    ): Promise<PhoneFirebaseAnswer> {
        const connection = this.connection ?? (await connectionInVault(window));
        if (connection === null) return { ok: false, error: 'vault-lost' };
        return (await import('./phone-firebase')).rereadPhoneFirebase(
            this.injector,
            project,
            connection,
            mayTake
        );
    }

    /** The app holds what was read. */
    private keepRead(
        connection: PhoneFirebaseConnection,
        project: PhoneFirebaseProject
    ): void {
        this.keepProject({ ...project, readAt: Date.now() });
        this.stay(connection);
        void this.hear();
        // What this reading found newer on the phone.
        void this.send();
    }

    /** Connected until then. */
    private refused(error: string): void {
        if (ASKS_PASSWORD.includes(error)) this.leave();
        // The key of before no longer opens it: changed on a PC.
        this.error.set(error === 'unreadable' ? 'needs-backup-key' : error);
    }

    /** Connected; the vault takes it meanwhile, and nothing waits for it. */
    private stay(connection: PhoneFirebaseConnection): void {
        this.connection = connection;
        this.connected.set(true);
        keepInVault(window, connection).then(
            (held) => {
                // The same project, the same object: a quiet reading waiting
                // for a film to end is not taken for overtaken.
                if (
                    this.connection === connection &&
                    this.project().held !== held
                )
                    this.keepProject({ ...this.project(), held });
            },
            () => {
                // An app with no vault: the password is asked at each start.
            }
        );
    }

    private leave(): void {
        this.forgetSender();
        this.connection = null;
        this.connected.set(false);
        this.keepProject({ ...this.project(), held: false });
        keepInVault(window, null).catch(() => {
            // Nothing was in it, then.
        });
    }

    private keepProject(project: PhoneFirebaseProject): void {
        this.project.set(project);
        try {
            if (project === NO_PROJECT) localStorage.removeItem(PROJECT_KEY);
            else localStorage.setItem(PROJECT_KEY, JSON.stringify(project));
        } catch {
            // Not kept: the fields are typed again after the next start.
        }
    }
}

function readProject(): PhoneFirebaseProject {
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
