import { setFlagsFromString } from 'node:v8';

/**
 * 5-CODE-JETE-APRES-3-MIN-F7: V8 compiles a function at its first call, then
 * throws that code away once it has not run for three minutes
 * (`flush_code_based_on_time` and `bytecode_old_time`, 180 s, in
 * flag-definitions.h). After a film, every screen of Aurora was compiled again
 * under the first click on it. Aurora is one page that lives for hours: it
 * keeps its code.
 */
const KEEP_CODE = '--no-flush-bytecode';

/**
 * 5-ACTEUR-1RE-FOIS-55MS-F3: a page starts with little memory, and V8 stops to
 * collect all of it each time that fills up. In 4 starts of 30, that fell under
 * the first click on an actor: 125 to 150 ms instead of 64. With this much
 * from the start, in none of 30, for 44 MB more kept by the page.
 */
const ROOM_FROM_THE_START = '--initial-old-space-size=256';

const JS_FLAGS_SWITCH = 'js-flags';

/** The slice of `Electron.CommandLine` this needs. */
export interface CompiledCodeCommandLine {
    getSwitchValue(name: string): string;
    appendSwitch(name: string, value: string): void;
}

/**
 * To call before the first window: its page reads the switch as it starts.
 * What the command line already asks of V8 stays (the benches: `--expose-gc`),
 * and comes last: of two sizes, V8 takes that one.
 */
export function keepCompiledCode(commandLine: CompiledCodeCommandLine): void {
    const asked = commandLine.getSwitchValue(JS_FLAGS_SWITCH);
    if (asked.includes('flush-bytecode')) return;
    // This process and its workers (the database), started already.
    setFlagsFromString(KEEP_CODE);
    commandLine.appendSwitch(
        JS_FLAGS_SWITCH,
        `${KEEP_CODE} ${ROOM_FROM_THE_START} ${asked}`.trim()
    );
}
