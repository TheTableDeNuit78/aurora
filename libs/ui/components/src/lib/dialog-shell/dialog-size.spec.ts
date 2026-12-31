import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import {
    DIALOG_CLOSES_AT_ONCE,
    DIALOG_WIDTHS,
    dialogSize,
} from './dialog-size';

@Component({ template: '<button>Fermer</button>' })
class AnyDialogComponent {}

/** The arguments of every `dialog.open(…)` of a source file. */
function openings(source: string): string[] {
    const open =
        /(?<!trailer|programme)\b(?:mat)?dialogs?\)?\s*\.open\b\s*(?:<[^()]*?>)?\s*\(/gi;
    return [...source.matchAll(open)].map((match) => {
        const start = match.index + match[0].length;
        let depth = 1;
        let end = start;
        for (; depth && end < source.length; end++) {
            if (source[end] === '(') depth++;
            if (source[end] === ')') depth--;
        }
        return source.slice(start, end - 1);
    });
}

/** What closes a dialog at once: the option, or a config that has it. */
const CLOSES_AT_ONCE =
    /dialogSize\(|DIALOG_CLOSES_AT_ONCE|exitAnimationDuration: '0ms'/;
const NAMED_CONFIG = /\b(\w*DIALOG_CONFIG|\w+(?:Dialog|Sheet)Config)\b/;

function sources(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        if (entry.name === 'node_modules' || entry.name.startsWith('.')) {
            return [];
        }
        const path = join(directory, entry.name);
        if (entry.isDirectory()) return sources(path);
        return /(?<!\.(?:spec|stub|d))\.ts$/.test(entry.name) ? [path] : [];
    });
}

/** A file without its comments: naming the option there closes nothing. */
function codeOf(file: string): string {
    return readFileSync(file, 'utf8').replace(
        /(^|\s)(?:\/\*[\s\S]*?\*\/|\/\/.*$)/gm,
        '$1'
    );
}

describe('dialogSize', () => {
    it.each(['sm', 'md', 'lg'] as const)(
        'owns the width and the viewport limits of the %s preset',
        (size) => {
            expect(dialogSize(size)).toEqual({
                ...DIALOG_CLOSES_AT_ONCE,
                width: DIALOG_WIDTHS[size],
                maxWidth: 'calc(100vw - 32px)',
                maxHeight: 'calc(100vh - 32px)',
                exitAnimationDuration: '0ms',
            });
        }
    );

    it('lets the call site override a limit by spreading the preset first', () => {
        expect({ ...dialogSize('md'), maxHeight: '90vh' }).toMatchObject({
            width: '560px',
            maxHeight: '90vh',
        });
    });

    // Material keeps a closed dialog 75 ms for its fade, and what follows
    // the answer with it; the old Aurora closed at once.
    // And it lays the page out to ask whether the window scrolls: never here.
    it('closes a dialog at once, and leaves its opening animated and the window alone', () => {
        jest.useFakeTimers();
        const laidOut = jest.spyOn(Element.prototype, 'scrollHeight', 'get');
        try {
            const ref = TestBed.inject(MatDialog).open(
                AnyDialogComponent,
                dialogSize('sm')
            );
            const closed = jest.fn();
            ref.afterClosed().subscribe(closed);
            jest.advanceTimersByTime(200);
            const veil = document.querySelector('.cdk-overlay-backdrop');
            expect(veil?.classList).not.toContain(
                'cdk-overlay-backdrop-noop-animation'
            );
            expect(laidOut.mock.contexts).not.toContain(
                document.documentElement
            );

            ref.close();
            jest.advanceTimersByTime(20);
            expect(closed).toHaveBeenCalledTimes(1);
            // The veil with it, no fade of its own to wait for.
            expect(document.querySelector('.cdk-overlay-backdrop')).toBeNull();
        } finally {
            laidOut.mockRestore();
            jest.useRealTimers();
        }
    });

    it('closes every dialog of the app at once', () => {
        const files = ['apps/web/src', 'libs']
            .flatMap((root) => sources(join(process.cwd(), root)))
            .map((file) => ({ file, source: codeOf(file) }));
        const declared = (name: string) =>
            files.some(({ source }) => {
                const at = source.search(
                    new RegExp(`(?:function|const) ${name}\\b`)
                );
                return (
                    at >= 0 && CLOSES_AT_ONCE.test(source.slice(at, at + 900))
                );
            });
        const found = files.flatMap(({ file, source }) =>
            openings(source).map((args) => {
                const name = NAMED_CONFIG.exec(args)?.[1];
                return {
                    file,
                    atOnce:
                        CLOSES_AT_ONCE.test(args) || (!!name && declared(name)),
                };
            })
        );

        expect(found.length).toBeGreaterThan(20);
        expect(
            found.filter(({ atOnce }) => !atOnce).map(({ file }) => file)
        ).toEqual([]);
    });
});
