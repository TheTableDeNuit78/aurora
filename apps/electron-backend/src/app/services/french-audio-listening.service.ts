import {
    HEARD_FRENCH_PREFIX,
    XTREAM_CLIENT_USER_AGENT,
    frenchAudioVerdict,
    heardFrenchKey,
    normalizeXtreamServerUrl,
    sheetAudio,
    shownAsFrench,
    type HeardFrenchEntry,
} from '@iptvnator/shared/interfaces';
import type {
    FrenchAudioAccount,
    FrenchAudioCandidate,
} from '../database/operations/french-audio-candidates.operations';

/**
 * The French-sound listening (C142 a, Hugo, 25 Nov 2026 at 16:22; « je ne
 * veux pas cacher un film en fr »; 16:06: no stream ever opened): while "Show
 * French content only" is on, the films and series it hides are checked
 * against their provider sheet — one `get_vod_info` / `get_series_info` at a
 * time, 400 ms apart, as the old Aurora's `pistes-francaises.ts` did — and
 * those that carry a French track come back (under « Aussi en français »
 * when their category stays hidden). A name that says French shows at once,
 * before its sheet is read, unless that sheet then says one other track.
 *
 * A first pass a minute after the start, then every hour and whenever the
 * option is ticked again; nothing while it is off. Never the connectivity
 * guard of the catalog requests: a sheet failing in the background must not
 * stop Hugo's browsing. Five failures in a row end a source's pass.
 */
export interface FrenchAudioListeningDeps {
    readonly candidates: (now: number) => Promise<FrenchAudioAccount[]>;
    readonly writeHeard: (key: string, value: string) => Promise<unknown>;
    readonly readSheet: (url: string, userAgent: string) => Promise<unknown>;
    readonly frenchOnly: () => boolean;
    readonly notifyChanged: () => void;
    readonly now: () => number;
    readonly sleep: (ms: number) => Promise<void>;
}

export const FRENCH_AUDIO_PAUSE_MS = 400;
export const FRENCH_AUDIO_WRITE_EVERY = 25;
export const FRENCH_AUDIO_MAX_FAILURES = 5;
/** A sheet that said French in a sample opens its whole category: so many rounds at most. */
export const FRENCH_AUDIO_MAX_ROUNDS = 5;

export function sheetUrl(
    account: Pick<FrenchAudioAccount, 'serverUrl' | 'username' | 'password'>,
    candidate: Pick<FrenchAudioCandidate, 'type' | 'xtreamId'>
): string {
    const url = new URL(
        `${normalizeXtreamServerUrl(account.serverUrl)}/player_api.php`
    );
    url.searchParams.append('username', account.username.trim());
    url.searchParams.append('password', account.password.trim());
    const movie = candidate.type === 'movie';
    url.searchParams.append(
        'action',
        movie ? 'get_vod_info' : 'get_series_info'
    );
    url.searchParams.append(
        movie ? 'vod_id' : 'series_id',
        String(candidate.xtreamId)
    );
    return url.toString();
}

export class FrenchAudioListening {
    private running: Promise<void> | null = null;
    private again = false;
    private stopped = false;

    constructor(private readonly deps: FrenchAudioListeningDeps) {}

    stop(): void {
        this.stopped = true;
    }

    /**
     * One pass. Asked while one runs, never a second at once: one more pass
     * follows it, for the titles an import added meanwhile.
     */
    run(): Promise<void> {
        if (this.stopped || !this.deps.frenchOnly()) return Promise.resolve();
        if (this.running) {
            this.again = true;
            return this.running;
        }
        const pass = this.passes();
        this.running = pass;
        return pass;
    }

    private async passes(): Promise<void> {
        try {
            do {
                this.again = false;
                await this.pass();
            } while (this.again && this.active());
        } finally {
            this.running = null;
            this.again = false;
        }
    }

    private active(): boolean {
        return !this.stopped && this.deps.frenchOnly();
    }

    private async pass(): Promise<void> {
        for (let round = 0; round < FRENCH_AUDIO_MAX_ROUNDS; round++) {
            if (!this.active()) return;
            const accounts = await this.deps.candidates(this.deps.now());
            let openedCategory = false;
            let changed = false;
            for (const account of accounts) {
                if (!this.active()) break;
                const result = await this.listen(account);
                openedCategory ||= result.openedCategory;
                changed ||= result.changed;
            }
            if (changed) this.deps.notifyChanged();
            if (!openedCategory) return;
        }
    }

    private async listen(
        account: FrenchAudioAccount
    ): Promise<{ openedCategory: boolean; changed: boolean }> {
        const key = `${HEARD_FRENCH_PREFIX}${account.playlistId}`;
        const heard: Record<string, HeardFrenchEntry> = { ...account.heard };
        const write = () => this.deps.writeHeard(key, JSON.stringify(heard));
        let changed = false;

        // 1. A name that says French shows at once (not read yet: t = 0).
        let named = false;
        for (const candidate of account.candidates) {
            if (candidate.step !== 1) continue;
            const id = heardFrenchKey(candidate.type, candidate.xtreamId);
            const entry = heard[id];
            if (entry && entry.n === candidate.title) continue;
            heard[id] = { f: true, v: 'unknown', n: candidate.title, t: 0 };
            named = true;
        }
        if (named) {
            await write();
            this.deps.notifyChanged();
        }

        let openedCategory = false;
        let failures = 0;
        let unwritten = 0;
        const userAgent = account.userAgent || XTREAM_CLIENT_USER_AGENT;
        for (const candidate of account.candidates) {
            if (!this.active()) break;
            let sheet: unknown;
            try {
                sheet = await this.deps.readSheet(
                    sheetUrl(account, candidate),
                    userAgent
                );
                failures = 0;
            } catch {
                if (++failures >= FRENCH_AUDIO_MAX_FAILURES) break;
                await this.deps.sleep(FRENCH_AUDIO_PAUSE_MS);
                continue;
            }
            const id = heardFrenchKey(candidate.type, candidate.xtreamId);
            const verdict = frenchAudioVerdict(
                sheetAudio(sheet, candidate.type)
            );
            const shown = shownAsFrench(verdict, candidate.step === 1);
            if ((heard[id]?.f ?? false) !== shown) changed = true;
            heard[id] = {
                f: shown,
                v: verdict,
                n: candidate.title,
                t: this.deps.now(),
            };
            if (verdict === 'french' && candidate.step === 3)
                openedCategory = true;
            if (++unwritten >= FRENCH_AUDIO_WRITE_EVERY) {
                await write();
                unwritten = 0;
            }
            await this.deps.sleep(FRENCH_AUDIO_PAUSE_MS);
        }
        if (unwritten > 0) await write();
        return { openedCategory, changed };
    }
}
