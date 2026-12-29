/**
 * « Copier le rapport » (IDEE-199): the last lines of the journal, under what
 * a cause often depends on — the version, Windows, the memory, since when
 * Aurora is open.
 *
 * Each line was hidden when written. Here the true values of his accounts are
 * looked for once more: a provider may answer them where no rule expects them.
 */
import { freemem, release, totalmem, version } from 'node:os';
import {
    decodeFully,
    findXtreamAccount,
    isSensitiveKey,
} from '@iptvnator/shared/logging';
import { getDatabase } from '../database/connection';
import { playlists } from '../database/schema';
import type { ErrorJournal } from './error-journal';

export interface ErrorReport {
    readonly text: string;
    /** How many errors it tells. */
    readonly errors: number;
}

/** It is pasted in a conversation: the oldest entries go past this. */
const MAX_LENGTH = 30_000;
/** A shorter value is a word like another. */
const MIN_VALUE_LENGTH = 4;
const ACCOUNTS_WAIT_MS = 2_000;
const HIDDEN = '[compte]';

const NOTED = /^[\d-]{10} [\d:]{8} [^:]+, (?:erreur|attention)(?: ×(\d+))? : /;
const STOPPED = /^[\d-]{10} [\d:]{8} La fois d’avant, /;

export async function errorReport(
    journal: Pick<ErrorJournal, 'lastLines'> | null,
    app: string
): Promise<ErrorReport> {
    const lines = (await journal?.lastLines()) ?? [];
    const errors = lines.reduce((sum, line) => sum + told(line), 0);
    const values = await valuesOfHisAccounts();
    const head = [
        `Rapport d’erreurs d’Aurora, ${new Date().toLocaleString('fr-FR')}`,
        `${app}, Electron ${process.versions['electron']}, ${version()} (${release()}), mémoire ${inGigabytes(totalmem())} Go dont ${inGigabytes(freemem())} libres, ouverte depuis ${inWords(process.uptime())}`,
        'Adresses, comptes, mots de passe et titres : cachés.',
        ...(values ? [] : ['Tes comptes n’ont pas pu être relus.']),
        '',
    ];
    const body = lastOf(hide(lines, values ?? []));
    return {
        text: [
            ...head,
            ...(errors === 0 ? ['Aucune erreur notée.'] : []),
            ...body,
        ].join('\n'),
        errors,
    };
}

function told(line: string): number {
    const noted = NOTED.exec(line);
    if (noted) return Number(noted[1] ?? 1);
    return STOPPED.test(line) ? 1 : 0;
}

/** Whole entries only: a line set back goes with the one it follows. */
function lastOf(lines: string[]): string[] {
    let length = 0;
    let first = lines.length;
    for (let index = lines.length - 1; index >= 0; index--) {
        length += lines[index].length + 1;
        if (length > MAX_LENGTH) return ['…', ...lines.slice(first)];
        if (/^\d/.test(lines[index])) first = index;
    }
    return lines;
}

function hide(lines: string[], values: readonly string[]): string[] {
    if (values.length === 0) return lines;
    const any = new RegExp(
        values
            .map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
            .join('|'),
        'gi'
    );
    return lines.map((line) => line.replace(any, HIDDEN));
}

/** Null when the database does not answer: the report goes without it. */
async function valuesOfHisAccounts(): Promise<string[] | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            readValues(),
            new Promise<null>((resolve) => {
                timer = setTimeout(() => resolve(null), ACCOUNTS_WAIT_MS);
            }),
        ]);
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

async function readValues(): Promise<string[]> {
    const db = await getDatabase();
    const rows = await db
        .select({
            name: playlists.name,
            username: playlists.username,
            password: playlists.password,
            macAddress: playlists.macAddress,
            serverUrl: playlists.serverUrl,
            url: playlists.url,
            portalUrl: playlists.portalUrl,
            epgUrls: playlists.epgUrls,
            manualEpgUrls: playlists.manualEpgUrls,
        })
        .from(playlists);
    const values = new Set<string>();
    for (const row of rows)
        for (const text of Object.values(row))
            for (const value of text ? valuesIn(text) : [])
                if (value.length >= MIN_VALUE_LENGTH) {
                    values.add(value);
                    values.add(encodeURIComponent(value));
                }
    // The longest first: a name may hold another one.
    return [...values].sort((a, b) => b.length - a.length);
}

/** A name as it is; of an address, its server and its account. */
function valuesIn(text: string): string[] {
    const addresses = text.match(/[a-z][a-z0-9+.-]*:\/\/[^\s"'<>\\]+/gi);
    if (!addresses) return [text.trim()];
    return addresses.flatMap((address) => {
        const url = readAddress(address);
        if (!url) return [];
        return [
            url.host,
            url.hostname,
            decodeFully(url.username),
            decodeFully(url.password),
            ...[...url.searchParams]
                .filter(([key]) => isSensitiveKey(key))
                .map(([, value]) => value),
            ...findXtreamAccount(url.pathname.split('/')).accounts.flat(),
        ];
    });
}

function readAddress(address: string): URL | null {
    try {
        return new URL(address);
    } catch {
        return null;
    }
}

function inGigabytes(bytes: number): number {
    return Math.round(bytes / 1024 ** 3);
}

function inWords(seconds: number): string {
    const minutes = Math.floor(seconds / 60);
    return minutes < 60
        ? `${minutes} min`
        : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
}
