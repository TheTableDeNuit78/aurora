import { inject, Injectable, Injector, signal } from '@angular/core';
import type { XtreamUserDataEdit } from '@iptvnator/services';
import type { FirebaseSession } from '@iptvnator/shared/firebase-backup';
import {
    AURORA_HOME_HIDDEN_EVENT,
    AURORA_OWN_LISTS_EVENT,
    AURORA_TITLE_LISTS_EVENT,
    type FirebaseBackupFileConnection,
    type FirebaseBackupFileRestore,
} from '@iptvnator/shared/interfaces';
import { connectionOfFile } from './phone-file-connection';
import type {
    MayTake,
    PhoneFirebaseAnswer,
    PhoneFirebaseConnection,
    PhoneFirebaseOutcome,
    PhoneFirebaseSignIn,
    ReadThrough,
} from './phone-firebase';
import {
    forgetGestures,
    gesturesOwner,
    isPlace,
    noteGestures,
    noteLists,
    waitingGestures,
} from './phone-gestures';
import type { PhoneListening } from './phone-listening';
import type { PhoneSender } from './phone-outgoing';
import {
    NO_PROJECT,
    readProject,
    writeProject,
    type PhoneFirebaseProject,
} from './phone-project';
import { connectionInVault, keepInVault } from './phone-vault';

/** After these, only the password opens the backup again. */
const ASKS_PASSWORD = ['signed-out', 'unreadable', 'denied', 'vault-lost'];

/** He goes from one app to another: not read again at each return. */
const REREAD_MS = 60_000;

/** What the app sends when his lists change, and which (`phone-lists`). */
const LIST_EVENTS: readonly (readonly [string, readonly string[]])[] = [
    [AURORA_HOME_HIDDEN_EVENT, ['homeHidden']],
    [AURORA_TITLE_LISTS_EVENT, ['titleLists']],
    [
        AURORA_OWN_LISTS_EVENT,
        ['hiddenTitles', 'liveVersions', 'waitedSearches', 'sheetChoices'],
    ],
];

/**
 * The phone app's own Firebase backup (the mobile app, 4.2 and 4.3): connected
 * once, it stays so from one start to the next, through the phone's vault.
 * Settings can be left during a reading. The reading itself loads at the
 * first press, or a few seconds after the start (4.65), and so does the
 * listening to his PCs; the sending, with the first thing he does on this
 * phone (5.1).
 */
@Injectable({ providedIn: 'root' })
export class PhoneFirebaseService {
    private readonly injector = inject(Injector);
    /** Read, with {@link keepSession}, by `phone-playing.service.ts` too. */
    connection: PhoneFirebaseConnection | null = null;
    /** `takeQuietly` is at work, its wait included. */
    private looking = false;
    /** `null`: nothing left this phone since it is connected. */
    private sender: PhoneSender | null = null;
    /** `null`: the app was not on screen since it is connected. */
    private listening: PhoneListening | null = null;

    readonly project = signal(readProject());
    readonly connected = signal(this.project().held);
    readonly reading = signal(false);
    /** The last reading's end; `null`: none, or it failed. */
    readonly outcome = signal<PhoneFirebaseOutcome | null>(null);
    /** Why it failed, by its code; `null`: it did not. */
    readonly error = signal<string | null>(null);

    /** The connection of the last start, asked of the vault at once. */
    readonly woken = this.wake();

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
        const since = Math.abs(Date.now() - this.project().readAt);
        if (since >= REREAD_MS || this.listening?.hasNews)
            await this.takeQuietly(false);
    }

    /**
     * @param kept what a PC just changed is wanted alone: the accounts and the
     * settings are as the last reading found them (`PhoneListen.reading`).
     */
    private async takeQuietly(kept: boolean): Promise<void> {
        const project = this.project();
        if (this.looking || !this.connected()) return;
        this.looking = true;
        // « Relire » pressed meanwhile, or signed out: his press wins.
        const overtaken = () => this.reading() || this.project() !== project;
        let taking = false;
        let old = false;
        let taken = false;
        const heard = this.heardOf(gesturesOwner(project));
        const through: ReadThrough | undefined =
            heard && ((client) => heard.reading(client, kept));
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
                answer = await this.askAgain(project, mayTake, through);
            } while (old);
            taken = answer.ok;
            if (answer.ok) {
                // Its streams open right after « Se connecter », and say all
                // the backup again: what the card just said stays.
                if (!kept || answer.outcome === 'taken') this.outcome.set(null);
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
            this.listening?.readingEnded(taken);
        }
    }

    /**
     * What he does on his PCs and his tablet comes as he does it, while the
     * app is on screen (5.1).
     *
     * @param anew the internet is back.
     */
    async listen(anew = false): Promise<void> {
        await this.woken;
        const project = this.project();
        const owner = gesturesOwner(project);
        if (this.connection === null || document.hidden) return;
        if (!this.heardOf(owner)) {
            try {
                const { PhoneListening } = await import('./phone-listening');
                if (!this.heardOf(owner)) this.listenTo(PhoneListening, owner);
            } catch {
                // Its code did not load: the next opening asks again.
            }
        }
        // It went behind, or he left, while the code loaded.
        if (!document.hidden) this.heardOf(owner)?.start(anew);
    }

    /** The app goes behind. */
    deafen(): void {
        this.listening?.pause();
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
    gesture(edit: XtreamUserDataEdit, at: number): Promise<void> {
        const playing = isPlace(edit);
        return this.noted((owner) => noteGestures(owner, edit, at), playing);
    }

    /**
     * His lists leave as they change too (5.1). Called once, a few seconds
     * after the start: what he changed before that, the first reading finds
     * (`listsSayingMore`).
     */
    followLists(): void {
        for (const [event, names] of LIST_EVENTS)
            window.addEventListener(
                event,
                () =>
                    void this.noted((owner) =>
                        noteLists(owner, names, Date.now())
                    )
            );
    }

    /** As on the PC (`BACKUP_CADENCE_KINDS`): his own gestures never wait. */
    private async noted(
        note: (owner: string) => boolean,
        playing = false
    ): Promise<void> {
        const project = this.project();
        if (project.email === '' || !note(gesturesOwner(project))) return;
        const sender = await this.outgoing();
        // Behind, Android may stop the app before the 30 s are over: the last
        // place in a film would wait for the next opening.
        if (playing && !document.hidden) sender?.changed();
        else await sender?.flush();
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
                        this.refusedAside(error);
                    },
                    heard: (client) =>
                        this.heardOf(owner)?.reading(client).client,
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

    /** What the app hears of that backup, if it does. */
    private heardOf(owner: string): PhoneListening | undefined {
        return this.listening?.owner === owner ? this.listening : undefined;
    }

    private listenTo(Listening: typeof PhoneListening, owner: string): void {
        const project = this.project();
        // He left meanwhile.
        if (this.connection === null || gesturesOwner(project) !== owner)
            return;
        this.forgetListening();
        const listening: PhoneListening = new Listening(owner, project, {
            connection: () =>
                this.listening === listening ? this.connection : null,
            onSession: (session) => this.keepSession(session),
            onRefused: (error) => {
                if (this.listening !== listening) return;
                this.forgetListening();
                this.refusedAside(error);
            },
            app: { injector: this.injector, reading: this.reading },
            onNews: () => void this.takeQuietly(true),
        });
        this.listening = listening;
    }

    private forgetListening(): void {
        this.listening?.stop();
        this.listening = null;
    }

    /** By a send, or the listening. */
    private refusedAside(error: string): void {
        // A reading under way finds it out by itself.
        if (!ASKS_PASSWORD.includes(error) || this.reading()) return;
        this.outcome.set(null);
        this.refused(error);
    }

    /** Renewed aside. Kept, or each start would renew it again. */
    keepSession(session: FirebaseSession): void {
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

    /**
     * @param mayTake asked once it is read, before the app takes it.
     * @param through what was heard; « Relire » asks Firebase for it all.
     */
    private async askAgain(
        project: PhoneFirebaseProject,
        mayTake?: MayTake,
        through?: ReadThrough
    ): Promise<PhoneFirebaseAnswer> {
        const connection = this.connection ?? (await connectionInVault(window));
        if (connection === null) return { ok: false, error: 'vault-lost' };
        return (await import('./phone-firebase')).rereadPhoneFirebase(
            this.injector,
            project,
            connection,
            mayTake,
            through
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
        void this.listen();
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
        this.forgetListening();
        this.connection = null;
        this.connected.set(false);
        this.keepProject({ ...this.project(), held: false });
        keepInVault(window, null).catch(() => {
            // Nothing was in it, then.
        });
    }

    private keepProject(project: PhoneFirebaseProject): void {
        this.project.set(project);
        writeProject(project);
    }
}
