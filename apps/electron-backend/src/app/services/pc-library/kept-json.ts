import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * A small file of this PC's alone, read once. Written whole under another
 * name first: a cut leaves the one before.
 */
export class KeptJson<T> {
    private value: Promise<T> | null = null;
    private writing: Promise<void> = Promise.resolve();

    constructor(
        private readonly path: () => string,
        /** Of anything read, or of `undefined` when there is no file yet. */
        private readonly parse: (value: unknown) => T
    ) {}

    /**
     * Rejects when a file is there and the disk refuses it: taken for an empty
     * one, the next write would lose what it holds.
     */
    read(): Promise<T> {
        this.value ??= this.load().catch((error: unknown) => {
            this.value = null;
            throw error;
        });
        return this.value;
    }

    /** From what is kept now; the writes follow one another. */
    update(change: (value: T) => T): Promise<T> {
        const done = this.writing.then(async () => {
            const before = await this.read();
            const next = change(before);
            if (next === before) return next;
            await this.save(next);
            this.value = Promise.resolve(next);
            return next;
        });
        this.writing = done.then(
            () => undefined,
            () => undefined
        );
        return done;
    }

    private async load(): Promise<T> {
        let text: string;
        try {
            text = await readFile(this.path(), 'utf-8');
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
            return this.parse(undefined);
        }
        try {
            return this.parse(JSON.parse(text));
        } catch {
            // Not JSON: nothing in it can be read again.
            return this.parse(undefined);
        }
    }

    private async save(value: T): Promise<void> {
        const path = this.path();
        const partial = `${path}.${process.pid}.tmp`;
        await mkdir(dirname(path), { recursive: true });
        await writeFile(partial, JSON.stringify(value), 'utf-8');
        await rename(partial, path);
    }
}
