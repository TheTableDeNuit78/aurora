import { normalizeXtreamServerUrl } from './xtream-portal.utils';

/**
 * C96-2 B (Hugo, 20 Nov 2026 at 14:07): an Xtream account may list backup
 * addresses of the same provider — « le principal répond · 2 de secours » on
 * the Comptes poster (`notes/maquettes-validees/comptes.html:100`). If the
 * principal stops answering, the app tries the next one. The principal stays
 * the account's identity (its catalogue, its clock, its source key); the
 * backups only ever serve requests.
 */

/** Entries are split by lines, commas and semicolons, then by spaces. */
const ENTRY_SEPARATORS = /[,;\r\n]+/;
const WORD_SEPARATORS = /\s+/;
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
/** `host:port` written out, before any path (`nas:8080`, `nas:8080/x`). */
const TYPED_PORT = /^[^/?#@]+:\d+(?:[/?#]|$)/;

/** A typed address, `http://` added when it has no scheme, normalized. */
function normalizeTyped(value: string): string | null {
    const typed = value.trim();
    if (!typed) return null;
    try {
        return normalizeXtreamServerUrl(
            HAS_SCHEME.test(typed) ? typed : `http://${typed}`
        );
    } catch {
        return null;
    }
}

/**
 * Defect #21 (seen by window 5 on 20 Nov 2026 at 22:32, case « Comptes » 4):
 * typed without a scheme, a lone word is text, not a server — « pas une
 * adresse » made three false backups (http://pas, http://une,
 * http://adresse). Without a scheme, an address must look like a host: a
 * dot (a domain, an IPv4), a written port, localhost, or a bracketed IPv6.
 * With a scheme, the person said it is an address: `http://nas` stays.
 */
function normalizeBackup(typed: string): string | null {
    const url = normalizeTyped(typed);
    if (!url || HAS_SCHEME.test(typed)) return url;
    const host = new URL(url).hostname;
    return host.includes('.') ||
        host === 'localhost' ||
        host.startsWith('[') ||
        TYPED_PORT.test(typed)
        ? url
        : null;
}

/**
 * The backup addresses typed in the account form: one per line, or split by
 * commas, semicolons or spaces, as the old Aurora read its mirrors. Each one
 * is normalized like the principal; the principal itself and the doubles
 * drop out, and what cannot be an Xtream server is handed back in `invalid`
 * — the words of one phrase together (« pas une adresse »), so the error
 * quotes what was typed.
 */
export function parseXtreamBackupServerUrls(
    text: string | null | undefined,
    principal?: string | null
): { urls: string[]; invalid: string[] } {
    const seen = new Set<string>();
    const principalUrl = principal ? normalizeTyped(principal) : null;
    if (principalUrl) seen.add(principalUrl);
    const urls: string[] = [];
    const invalid: string[] = [];
    for (const entry of (text ?? '').split(ENTRY_SEPARATORS)) {
        let phrase: string[] = [];
        const endPhrase = () => {
            if (phrase.length) invalid.push(phrase.join(' '));
            phrase = [];
        };
        for (const typed of entry.split(WORD_SEPARATORS)) {
            if (!typed) continue;
            const url = normalizeBackup(typed);
            if (!url) {
                if (HAS_SCHEME.test(typed)) {
                    endPhrase();
                    invalid.push(typed);
                } else {
                    phrase.push(typed);
                }
                continue;
            }
            endPhrase();
            if (seen.has(url)) continue;
            seen.add(url);
            urls.push(url);
        }
        endPhrase();
    }
    return { urls, invalid };
}

/**
 * Form validator for the backups field (typed structurally: the main process
 * loads this library too). An empty field is valid; each entry that cannot
 * be an Xtream server is named, so the error can list it.
 */
export function validateXtreamBackupServerUrlsControl(control: {
    value: unknown;
}): { xtreamBackupServerUrls: { invalid: string } } | null {
    if (typeof control.value !== 'string') return null;
    const { invalid } = parseXtreamBackupServerUrls(control.value);
    return invalid.length
        ? { xtreamBackupServerUrls: { invalid: invalid.join(', ') } }
        : null;
}

/** The form's text for saved backups: one address per line. */
export function formatXtreamBackupServerUrls(
    urls: readonly string[] | null | undefined
): string {
    return (urls ?? []).join('\n');
}

/**
 * The addresses a request may go to, in order: the principal, then each
 * backup once. A saved value that no longer reads as a server is skipped.
 */
export function xtreamServerCandidates(
    principal: string,
    backups?: readonly string[] | null
): string[] {
    const first = normalizeTyped(principal);
    const candidates = first ? [first] : [];
    for (const backup of backups ?? []) {
        const url = normalizeTyped(backup);
        if (url && !candidates.includes(url)) candidates.push(url);
    }
    return candidates;
}
