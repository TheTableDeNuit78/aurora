import express, { Router } from 'express';
import {
    AURORA_PLAYING_EXCEPT_QUERY,
    AURORA_PLAYING_MAX_STOPPED,
    AURORA_PLAYING_MAX_STREAMS,
    AURORA_PLAYING_MAX_URL,
    AURORA_PLAYING_PC_DEVICE,
    AURORA_PLAYING_STOPPED_MS,
    AURORA_PLAYING_TTL_MS,
    hearOthersSeen,
    latestOthersSeen,
    sayOthersSeen,
    type AuroraElsewhereStop,
    type AuroraOthersSeen,
    type AuroraPlayingReport,
    type AuroraPlayingState,
} from '@iptvnator/shared/interfaces';
import {
    parseAuroraPlayingFilm,
    type AuroraPlayingFilm,
    type AuroraPhoneFilm,
} from '@iptvnator/shared/interfaces/aurora-playing-film';
import { isPhoneDevice } from './aurora-phone-film-router';
import type { ServerStorage } from './server-storage';
import { StorageRequestError } from './storage-route-errors';

/** At most this many devices at once (a family's phones, not a crowd). */
const MAX_DEVICES = 16;

/**
 * T3, step 5: what each device reads now, in memory only — never written to
 * the database, gone with the server — and each report a while
 * (`AURORA_PLAYING_TTL_MS`): a phone that dies stops counting by itself.
 *
 * C407 D (Hugo, 8 Dec 2026 at 13:04: « tu fais le D »): and what a device
 * SAID it stopped, a while (`AURORA_PLAYING_STOPPED_MS`) — the provider keeps
 * a closed stream's place ~5 min, which « Compte plein » then counts as
 * Hugo's own, as it does its own stops. Never a report that ran out: a phone
 * out of reach may still read. The PC's own stops come from its page
 * (`pcStops`, the same machine's clock), under `AURORA_PLAYING_PC_DEVICE`;
 * a reader leaves its own out (`?except=`), counting them itself.
 * 4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1 (2/2, C560 point 1 B, Hugo,
 * 16 Dec 2026 at 16:38: « 5 oui »): and what the PC reads now (`pcPlaying`,
 * from its page with its stops), as `pc` — for its phone's « Compte plein »
 * to say « ton PC »; never to the PC (`?except=pc`).
 * 3R-TEL-PLACE-PERDUE-DITE-AU-PC-F1 (22 Dec 2026): a stream a device says
 * holds no place (`lost`: cut for somebody else, or refused) gives none back
 * when it goes — never one of the stops, which the PC takes for Hugo's.
 * 3R-TEL-IGNORE-PLACE-PERDUE-DU-PC-F1 (23 Dec 2026): and the other way, the
 * places the PC lost (`pcLost`, from its page with its stops).
 * DEFAUT-PARENT-COUPE-SIX-MINUTES (24 Dec 2026): and who a device saw on an
 * account this evening, for the others — the PC's (`pcSeen`) to the phones,
 * a phone's to all; the PC hears none of its own (`aurora-others-seen.ts`).
 * Idea 174: and the film the PC plays (`pcFilm`), for its phone's Home; as
 * `pc`, never to the PC. And the other way: the film a phone plays, to the
 * PC alone (`phoneFilm`).
 */
export function createAuroraPlayingRouter(
    storage: ServerStorage,
    now: () => number = Date.now,
    pcStops: () => readonly AuroraElsewhereStop[] = () => [],
    pcPlaying: () => readonly string[] = () => [],
    pcLost: () => readonly AuroraElsewhereStop[] = () => [],
    pcFilm: () => AuroraPlayingFilm | null = () => null,
    pcSeen: () => readonly AuroraOthersSeen[] = () => []
): Router {
    const router = Router();
    const json = express.json({ limit: '32kb' });
    const devices = new Map<
        string,
        {
            urls: string[];
            lost: string[];
            film: AuroraPlayingFilm | null;
            until: number;
        }
    >();
    /**
     * What devices said they stopped, oldest first, one per stop (this
     * server's clock): the same film stopped twice held two places.
     */
    let stopped: { url: string; at: number; device: string }[] = [];
    /** Who the phones saw this evening, whichever did. */
    let seen: readonly AuroraOthersSeen[] = [];

    /** Everything kept now, or what `except` did not read nor stop. */
    const state = (except?: string): AuroraPlayingState => {
        const at = now();
        const urls = new Set<string>();
        const held = new Set<string>();
        let first: number | null = null;
        // Of two phones, the last one started: the card never goes from one
        // to the other as each says its own again.
        let phoneFilm: AuroraPhoneFilm | null = null;
        for (const [device, report] of devices) {
            if (report.until <= at) {
                devices.delete(device);
                continue;
            }
            if (device === except) continue;
            if (report.film) phoneFilm = { ...report.film, device };
            for (const url of report.urls) {
                urls.add(url);
                if (!report.lost.includes(url)) held.add(url);
            }
            first =
                first === null ? report.until : Math.min(first, report.until);
        }
        const fresh = (stop: { at: number }) =>
            at - stop.at < AURORA_PLAYING_STOPPED_MS;
        stopped = stopped.filter(fresh);
        const stops = [
            ...stopped.filter((stop) => stop.device !== except),
            ...(except === AURORA_PLAYING_PC_DEVICE
                ? []
                : pcStops().filter(fresh)),
        ]
            // Oldest first, the newest kept when there are too many.
            .sort((a, b) => a.at - b.at)
            .slice(-AURORA_PLAYING_MAX_STOPPED);
        const pc =
            except === AURORA_PLAYING_PC_DEVICE
                ? []
                : [...new Set(pcPlaying())];
        const film = except === AURORA_PLAYING_PC_DEVICE ? null : pcFilm();
        const lost = [...urls].filter((url) => !held.has(url));
        const pcLosses =
            except === AURORA_PLAYING_PC_DEVICE ? [] : pcLost().filter(fresh);
        const othersSeen = sayOthersSeen(
            except === AURORA_PLAYING_PC_DEVICE ? seen : [...seen, ...pcSeen()],
            at
        );
        const ago = ({ url, at: then }: AuroraElsewhereStop) => ({
            url,
            agoMs: Math.max(0, at - then),
        });
        return {
            urls: [...urls],
            expiresInMs: first === null ? null : first - at,
            ...(lost.length > 0 ? { lost } : {}),
            // None: the answer an older server gave.
            ...(stops.length > 0 ? { stopped: stops.map(ago) } : {}),
            ...(pcLosses.length > 0 ? { pcLost: pcLosses.map(ago) } : {}),
            // None: the PC reads nothing, or the answer an older server gave.
            ...(pc.length > 0 ? { pc } : {}),
            ...(othersSeen.length > 0 ? { othersSeen } : {}),
            ...(film ? { pcFilm: film } : {}),
            ...(phoneFilm && except === AURORA_PLAYING_PC_DEVICE
                ? { phoneFilm }
                : {}),
        };
    };

    router.use('/aurora/playing', (req, res, next) => {
        res.set('Cache-Control', 'no-store');
        if (req.get('x-iptvnator-instance-id') !== storage.database.instanceId)
            throw new StorageRequestError(
                409,
                'instance_changed',
                'Verify the server identity before saying what plays.'
            );
        next();
    });

    router.get('/aurora/playing', (req, res) => {
        const except = req.query[AURORA_PLAYING_EXCEPT_QUERY];
        // Any text: one that is no device's name leaves nothing out.
        res.json(state(typeof except === 'string' ? except : undefined));
    });

    router.put('/aurora/playing', json, (req, res) => {
        const { device, urls, lost, film } = requireReport(req.body);
        // The run-out ones leave first: their streams were never said stopped.
        state();
        const at = now();
        const before = devices.get(device);
        for (const url of before?.urls ?? [])
            if (!urls.includes(url) && !before?.lost.includes(url))
                stopped.push({ url, at, device });
        // Full: the oldest go, the newest matter.
        stopped = stopped.slice(-AURORA_PLAYING_MAX_STOPPED);
        const said = hearOthersSeen((req.body as ReportBody).seen, at);
        seen = latestOthersSeen([...seen, ...said], at);
        if (!urls.length && !film) devices.delete(device);
        else {
            if (!devices.has(device) && devices.size >= MAX_DEVICES)
                throw new StorageRequestError(
                    429,
                    'too_many_devices',
                    'Too many devices say they play.'
                );
            // Its film starts: the last one of several phones'.
            if (film && !before?.film) devices.delete(device);
            devices.set(device, {
                urls,
                lost,
                film,
                until: at + AURORA_PLAYING_TTL_MS,
            });
        }
        res.json(state());
    });

    return router;
}

interface ReportBody {
    device?: unknown;
    urls?: unknown;
    lost?: unknown;
    seen?: unknown;
    film?: unknown;
}

function requireReport(body: unknown): Required<
    Omit<AuroraPlayingReport, 'film' | 'seen'>
> & {
    film: AuroraPlayingFilm | null;
} {
    const invalid = () =>
        new StorageRequestError(
            400,
            'invalid_body',
            'Expected { device, urls: [address], lost?: [one of urls], film?: { title, image? } }.'
        );
    const value = body as ReportBody | undefined;
    const device = value?.device;
    // The PC's name is its page's alone (C407 D): no report takes it.
    if (!isPhoneDevice(device)) throw invalid();
    if (
        !Array.isArray(value?.urls) ||
        value.urls.length > AURORA_PLAYING_MAX_STREAMS
    )
        throw invalid();
    const urls = new Set<string>();
    for (const url of value.urls) {
        if (
            typeof url !== 'string' ||
            url.length > AURORA_PLAYING_MAX_URL ||
            !/^https?:\/\//i.test(url)
        )
            throw invalid();
        urls.add(url);
    }
    // An older phone says none.
    const lost: unknown = value.lost ?? [];
    if (!Array.isArray(lost) || !lost.every((url) => urls.has(url)))
        throw invalid();
    return {
        device,
        urls: [...urls],
        lost,
        film: parseAuroraPlayingFilm(value.film),
    };
}
