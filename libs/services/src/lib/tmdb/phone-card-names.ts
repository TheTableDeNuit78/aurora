import {
    CARD_TITLE_LANGUAGE,
    type TmdbCardPosterAnswer,
    type TmdbCardTitleCandidate,
    type TmdbCardTitleVerdict,
} from '@iptvnator/shared/interfaces';
import type { TmdbCacheService } from './tmdb-cache.service';
import type {
    TmdbCardDrawn,
    TmdbCardPostersService,
} from './tmdb-card-posters.service';
import type { CardTitlesBridge } from './tmdb-card-titles-bridge';

const DAY_MS = 24 * 60 * 60 * 1000;
/** As the PC's (`tmdb-card-titles.operations`): a match, then a miss. */
const PHONE_NAME_FOUND_MS = 30 * DAY_MS;
const PHONE_NAME_MISSED_MS = 7 * DAY_MS;
/** The names kept, the oldest gone first: about 100 bytes each. */
const PHONE_NAMES_KEPT = 5_000;
/** The app opens first; then as soon as a screen of cards is drawn. */
const PHONE_FIRST_NAMES_MS = 2_500;
const PHONE_NAMES_AFTER_DRAWN_MS = 700;
/** Asked together: whatever is drawn meanwhile goes before the rest. */
const ASKED_AT_ONCE = 8;
/** One request at a time all the same: under ten a second. */
const PAUSE_MS = 40;
/**
 * Cards drawn and not asked yet: what a phone draws at once, the screen and the
 * rows beside it. Those gone past are dropped, and wait again once back.
 */
const WAITING_AT_MOST = 40;
/** TMDB's own file on a provider's row: it parts namesakes (S2-17). */
const TMDB_POSTER = /^https?:\/\/image\.tmdb\.org\/t\/p\//;
const WRITE_AFTER_MS = 2_000;
/** Their one row among the phone's TMDB sheets (`PhoneTmdbSheets`). */
const ROW = {
    mediaType: 'movie',
    lookupKey: 'cardNames',
    language: CARD_TITLE_LANGUAGE,
} as const;

type CardType = TmdbCardTitleCandidate['type'];

/** What TMDB said of a card's name. */
interface HeardName {
    readonly type: CardType;
    readonly title: string;
    readonly at: number;
    readonly tmdbId: number | null;
    readonly name: string | null;
    /** `undefined`: never asked; null: TMDB has none. */
    readonly poster?: string | null;
}

const keyOf = ({ type, title }: Pick<HeardName, 'type' | 'title'>): string =>
    `${type}\n${title}`;

const isFresh = ({ at, tmdbId }: HeardName): boolean =>
    Math.abs(Date.now() - at) <
    (tmdbId === null ? PHONE_NAME_MISSED_MS : PHONE_NAME_FOUND_MS);

/**
 * The French names and the TMDB posters of the cards in the phone app without
 * a PC (the mobile app, 4.32): what the PC's database is to
 * `TmdbCardTitlesService`, whose rules stay the only ones. The PC asks TMDB
 * for its whole catalog, hour after hour; a phone asks for the cards it draws,
 * the latest drawn first, and keeps the answers from one opening to the next.
 *
 * Nothing is asked while the screen is off, without a network, with Android's
 * data saver on, or when the phone is calm (hot, short of battery).
 */
export class PhoneCardNames implements CardTitlesBridge {
    readonly tmdbCardTitlesStartMs = PHONE_FIRST_NAMES_MS;
    readonly afterKickMs = PHONE_NAMES_AFTER_DRAWN_MS;
    readonly pauseMs = PAUSE_MS;

    /** The oldest first. */
    private readonly heard = new Map<string, HeardName>();
    /** Cards drawn, not asked yet: the longest ago first. */
    private readonly waiting = new Map<
        string,
        { readonly card: TmdbCardTitleCandidate; readonly turn: number }
    >();
    /** One per render: its cards are asked in the screen's order. */
    private turn = 0;
    private told = false;
    private kick: (() => void) | null = null;
    private writing: ReturnType<typeof setTimeout> | null = null;
    private readonly read: Promise<void>;

    constructor(
        private readonly cache: Pick<TmdbCacheService, 'get' | 'set'>,
        posters: Pick<TmdbCardPostersService, 'phone'>,
        private readonly calm: () => boolean
    ) {
        this.read = this.readKept();
        posters.phone.set(this.drawn);
    }

    /** A card is on the screen, or right beside it. */
    private readonly drawn: TmdbCardDrawn = (title, type, poster) => {
        if (!title) return;
        const providerPoster =
            poster && TMDB_POSTER.test(poster) ? poster : null;
        const card = { title, type, providerPoster };
        const key = keyOf(card);
        const known = this.heard.get(key);
        if (known && isFresh(known)) return;
        // Drawn again, it is among the latest again.
        this.waiting.delete(key);
        this.waiting.set(key, { card, turn: this.turn });
        if (this.waiting.size > WAITING_AT_MOST) {
            const [[oldest, { turn }]] = this.waiting;
            // A long list drawn at once: its top is what the screen shows.
            this.waiting.delete(turn === this.turn ? key : oldest);
        }
        if (this.told) return;
        this.told = true;
        queueMicrotask(() => {
            this.told = false;
            this.turn += 1;
            this.kick?.();
        });
    };

    async dbGetTmdbCardTitles(): Promise<[string, string][]> {
        await this.read;
        const names: [string, string][] = [];
        for (const { title, name } of this.heard.values())
            if (name) names.push([title, name]);
        return names;
    }

    async dbGetTmdbCardTitleCandidates(): Promise<TmdbCardTitleCandidate[]> {
        await this.read;
        if (!this.mayAsk()) return [];
        // Drawn before the kept names were read: some are known.
        for (const key of [...this.waiting.keys()]) {
            const known = this.heard.get(key);
            if (known && isFresh(known)) this.waiting.delete(key);
        }
        return [...this.waiting.values()]
            .sort((a, b) => b.turn - a.turn)
            .slice(0, ASKED_AT_ONCE)
            .map(({ card }) => card);
    }

    async dbSetTmdbCardTitles(
        _language: string,
        verdicts: readonly TmdbCardTitleVerdict[]
    ): Promise<{ success: true; saved: number }> {
        await this.read;
        for (const { type, title, tmdbId, name, poster } of verdicts) {
            const key = keyOf({ type, title });
            const before = this.heard.get(key);
            this.waiting.delete(key);
            this.heard.delete(key);
            this.heard.set(key, {
                type,
                title,
                at: Date.now(),
                tmdbId,
                name,
                // Not asked this time: the one of the same match stays.
                poster:
                    poster === undefined && before?.tmdbId === tmdbId
                        ? before.poster
                        : poster,
            });
        }
        for (const oldest of this.heard.keys()) {
            if (this.heard.size <= PHONE_NAMES_KEPT) break;
            this.heard.delete(oldest);
        }
        this.writeLater();
        return { success: true, saved: verdicts.length };
    }

    async dbGetTmdbCardPosters(
        _language: string,
        titles: readonly TmdbCardTitleCandidate[]
    ): Promise<TmdbCardPosterAnswer[]> {
        await this.read;
        return titles.map((title) => {
            const known = this.heard.get(keyOf(title));
            if (!known) return { path: null, askId: null, judged: false };
            const { poster, tmdbId } = known;
            return {
                path: poster ?? null,
                askId: poster === undefined ? tmdbId : null,
                judged: true,
            };
        });
    }

    /** For the title he chooses on a sheet (C204 d). */
    async dbGetTmdbCardTitlesUnnamed(
        _language: string,
        type: CardType
    ): Promise<string[]> {
        await this.read;
        return this.unnamed((known) => known.type === type);
    }

    /** For the French name a sheet reads (C419 A): called on its own. */
    readonly dbGetTmdbCardTitlesOfMatch = async (
        _language: string,
        type: CardType,
        tmdbId: number
    ): Promise<string[]> => {
        await this.read;
        return this.unnamed(
            (known) => known.type === type && known.tmdbId === tmdbId
        );
    };

    onTmdbCardTitlesKick(kick: () => void): () => void {
        this.kick = kick;
        const back = () => {
            if (document.hidden) this.write();
            else this.kickAgain();
        };
        const online = () => this.kickAgain();
        document.addEventListener('visibilitychange', back);
        window.addEventListener('online', online);
        return () => {
            this.kick = null;
            this.write();
            document.removeEventListener('visibilitychange', back);
            window.removeEventListener('online', online);
        };
    }

    /** « Vider le cache TMDB »: the row went with the sheets. */
    forget(): void {
        this.heard.clear();
        if (this.writing !== null) clearTimeout(this.writing);
        this.writing = null;
    }

    private kickAgain(): void {
        if (this.waiting.size > 0) this.kick?.();
    }

    private mayAsk(): boolean {
        const { connection, onLine } = navigator as Navigator & {
            connection?: { saveData?: boolean };
        };
        return (
            !document.hidden &&
            onLine !== false &&
            connection?.saveData !== true &&
            !this.calm()
        );
    }

    private unnamed(which: (known: HeardName) => boolean): string[] {
        return [...this.heard.values()]
            .filter((known) => !known.name && which(known))
            .map(({ title }) => title);
    }

    private async readKept(): Promise<void> {
        const { mediaType, lookupKey, language } = ROW;
        try {
            const row = await this.cache.get(mediaType, lookupKey, language);
            const names: unknown[] = JSON.parse(row?.payload ?? '[]');
            for (const name of names)
                if (isHeardName(name)) this.heard.set(keyOf(name), name);
        } catch (error) {
            console.warn('[4.32] the kept card names were not read:', error);
        }
    }

    private writeLater(): void {
        if (this.writing !== null) clearTimeout(this.writing);
        this.writing = setTimeout(() => this.write(), WRITE_AFTER_MS);
    }

    private write(): void {
        if (this.writing === null) return;
        clearTimeout(this.writing);
        this.writing = null;
        const payload = JSON.stringify([...this.heard.values()]);
        void this.cache
            .set({ ...ROW, tmdbId: null, payload })
            .catch((error) =>
                console.warn('[4.32] the card names were not kept:', error)
            );
    }
}

function isHeardName(value: unknown): value is HeardName {
    const row = value as Partial<HeardName> | null;
    return (
        typeof row?.title === 'string' &&
        typeof row.at === 'number' &&
        (row.type === 'movie' || row.type === 'series')
    );
}
