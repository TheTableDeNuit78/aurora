/**
 * Keys that alone never move the focus: the Alt of Alt+Tab, the Windows
 * key. The CDK's `InputModalityDetector` ignores nearly the same keys, by
 * key code (`ALT`, `CONTROL`, `MAC_META`, `META`, `SHIFT`; not the right
 * Windows key, 92, which `'Meta'` covers here).
 */
export const MODIFIER_KEYS: ReadonlySet<string> = new Set([
    'Alt',
    'AltGraph',
    'Control',
    'Meta',
    'OS',
    'Shift',
]);
