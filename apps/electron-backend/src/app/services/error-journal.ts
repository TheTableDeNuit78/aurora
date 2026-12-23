/**
 * IDEE-199 (« Un journal des erreurs, gardé sur ton PC », Hugo's choice of
 * 22 Dec 2026): what fails is written in a small file of his profile, that
 * nobody receives. « Copier le rapport » gives its last lines, to be pasted
 * in a conversation.
 *
 * It must cost nothing: no file touched before the first packet, three
 * seconds after the start; then one write every three seconds at most, never
 * waited for. A megabyte at most, the oldest half thrown away by itself.
 * Nothing here may throw, nor write to the console: the console is what it
 * listens to.
 */
import {
    appendFileSync,
    closeSync,
    fstatSync,
    openSync,
    readSync,
    renameSync,
} from 'node:fs';
import { appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { hideForReport } from '@iptvnator/shared/logging/describe-for-report';

export type ErrorJournalLevel = 'erreur' | 'attention';

const FILE = 'journal-des-erreurs.log';
const FILE_BEFORE = 'journal-des-erreurs.avant.log';
/** Of each of the two files. */
const MAX_BYTES = 512 * 1024;
const MAX_PACKET_BYTES = 64 * 1024;
const PACKET_WAIT_MS = 3_000;
/** Put in words in a packet, then only counted: an error may loop. */
const MAX_HEARD = 500;
const MAX_DIFFERENT = 100;
const MAX_TEXT_LENGTH = 40_000;
const REPORT_LINES = 200;

const CLOSES = 'Aurora se ferme';
const STOPPED = 'La fois d’avant, Aurora s’est arrêtée sans se fermer';
/** `2026-12-23 06:31:05 `, before the words of each entry. */
const STAMP_LENGTH = 20;
const ENTRY = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d /;

interface Noted {
    readonly at: Date;
    readonly level: ErrorJournalLevel;
    readonly from: string;
    readonly text: string;
    times: number;
}

export class ErrorJournal {
    private readonly file: string;
    private readonly fileBefore: string;
    private readonly startedAt = new Date();
    private readonly noted = new Map<string, Noted>();
    private heard = 0;
    private left = 0;
    /** Of the file; null until the first packet reads it. */
    private size: number | null = null;
    private timer: ReturnType<typeof setTimeout> | null = null;
    private writing: Promise<void> = Promise.resolve();
    private closed = false;

    /** `app`: which Aurora this is, asked for at the first packet. */
    constructor(
        folder: string,
        private readonly app: () => string
    ) {
        this.file = join(folder, FILE);
        this.fileBefore = join(folder, FILE_BEFORE);
        this.later();
    }

    /**
     * `from`: which part of the app. `say` is called only when the packet
     * still has room for it; what it says is hidden here, whoever says it.
     */
    note(level: ErrorJournalLevel, from: string, say: () => string): void {
        if (this.closed) return;
        this.later();
        if (this.heard++ >= MAX_HEARD) {
            this.left++;
            return;
        }
        const text = bounded(say);
        const key = `${level} ${from} ${text}`;
        const known = this.noted.get(key);
        if (known) known.times++;
        else if (this.noted.size >= MAX_DIFFERENT) this.left++;
        else
            this.noted.set(key, {
                at: new Date(),
                level,
                from,
                text,
                times: 1,
            });
    }

    /** At once: the app may not live three more seconds. */
    flushSync(): void {
        if (!this.closed) this.writeSync();
    }

    /** Aurora closes: its next start knows it was not stopped in full run. */
    close(): void {
        if (this.closed) return;
        this.closed = true;
        this.writeSync();
    }

    /** The last lines, from the first whole entry. */
    async lastLines(): Promise<string[]> {
        this.flushSync();
        await this.writing;
        const texts = await Promise.all(
            [this.fileBefore, this.file].map((file) =>
                readFile(file, 'utf8').catch(() => '')
            )
        );
        const lines = texts
            .join('')
            .split('\n')
            .filter((line) => line !== '')
            .slice(-REPORT_LINES);
        const first = lines.findIndex((line) => ENTRY.test(line));
        return first < 0 ? [] : lines.slice(first);
    }

    private later(): void {
        if (this.timer) return;
        this.timer = setTimeout(() => {
            this.timer = null;
            const packet = this.take();
            if (packet)
                this.writing = this.writing
                    .then(() => appendFile(this.file, packet))
                    .catch(() => undefined);
        }, PACKET_WAIT_MS);
        // Never what keeps the app alive.
        this.timer.unref();
    }

    private writeSync(): void {
        const packet = this.take();
        if (!packet) return;
        try {
            appendFileSync(this.file, packet);
        } catch {
            // A full disk, a folder gone: the app goes on without its journal.
        }
    }

    /** What waits to be written, the file ready to receive it. */
    private take(): string {
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
        const lines = this.size === null ? this.firstWords() : [];
        let bytes = 0;
        for (const noted of this.noted.values()) {
            const entry = bytes < MAX_PACKET_BYTES ? inWords(noted) : null;
            bytes += entry ? Buffer.byteLength(entry) : 0;
            if (entry && bytes < MAX_PACKET_BYTES) lines.push(entry);
            else this.left += noted.times;
        }
        if (this.left)
            lines.push(
                `${stamp(new Date())}… et ${this.left} de plus, pas gardées`
            );
        if (this.closed) lines.push(`${stamp(new Date())}${CLOSES}`);
        this.noted.clear();
        this.heard = 0;
        this.left = 0;
        const packet = lines.map((line) => `${line}\n`).join('');
        return this.makeRoom(Buffer.byteLength(packet)) ? packet : '';
    }

    private makeRoom(bytes: number): boolean {
        const size = this.size ?? 0;
        this.size = size + bytes;
        if (size === 0 || this.size <= MAX_BYTES) return true;
        try {
            renameSync(this.file, this.fileBefore);
            this.size = bytes;
            return true;
        } catch {
            // Held by another program: this packet is lost, the size is kept.
            this.size = size;
            return false;
        }
    }

    private firstWords(): string[] {
        let last = '';
        this.size = 0;
        try {
            const file = openSync(this.file, 'r');
            try {
                this.size = fstatSync(file).size;
                const end = Buffer.alloc(Math.min(200, this.size));
                readSync(file, end, 0, end.length, this.size - end.length);
                last = end.toString('utf8').trimEnd().split('\n').pop() ?? '';
            } finally {
                closeSync(file);
            }
        } catch {
            // No journal yet.
        }
        const starts = `${stamp(this.startedAt)}${this.app()} démarre`;
        return this.size > 0 && last.slice(STAMP_LENGTH) !== CLOSES
            ? [`${stamp(this.startedAt)}${STOPPED}`, starts]
            : [starts];
    }
}

function bounded(say: () => string): string {
    let text: string;
    try {
        text = say();
    } catch {
        return '[illisible]';
    }
    if (text.length <= MAX_TEXT_LENGTH) return text;
    // Whole lines only: a title cut before its end would not be known.
    const end = text.lastIndexOf('\n', MAX_TEXT_LENGTH);
    return end < 0 ? '[texte]' : text.slice(0, end);
}

function inWords({ at, level, from, text, times }: Noted): string {
    const often = times > 1 ? ` ×${times}` : '';
    // Every line but the first is set back: a stamp opens each entry.
    const words = hideForReport(text).replace(/\n(?=\S)/g, '\n  ');
    return `${stamp(at)}${from}, ${level}${often} : ${words}`;
}

function stamp(at: Date): string {
    const two = (part: number) => String(part).padStart(2, '0');
    const day = [at.getFullYear(), two(at.getMonth() + 1), two(at.getDate())];
    const hour = [at.getHours(), at.getMinutes(), at.getSeconds()].map(two);
    return `${day.join('-')} ${hour.join(':')} `;
}
