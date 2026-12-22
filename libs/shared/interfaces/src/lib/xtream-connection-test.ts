export interface XtreamConnectionFailure {
    kind: 'http' | 'tls' | 'connection' | 'unknown';
    status?: number;
}

interface TransportFailureLike {
    code?: unknown;
    status?: unknown;
    response?: { status?: unknown };
    errors?: unknown;
    cause?: unknown;
}

const unknownFailure = (): XtreamConnectionFailure => ({ kind: 'unknown' });
const TLS_VERIFY_CODES = new Set([
    'EPROTO',
    'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    'INVALID_CA',
    'PATH_LENGTH_EXCEEDED',
    'HOSTNAME_MISMATCH',
    'INVALID_PURPOSE',
]);

/** Small, credential-free evidence produced by the transport, never by a panel. */
export function describeXtreamConnectionFailure(
    error: unknown
): XtreamConnectionFailure {
    const active = new WeakSet<object>();
    const memo = new WeakMap<object, XtreamConnectionFailure>();
    let remaining = 64;
    const visit = (value: unknown): XtreamConnectionFailure => {
        if (!value || typeof value !== 'object') return unknownFailure();
        const cached = memo.get(value);
        if (cached) return cached;
        if (active.has(value) || --remaining < 0) return unknownFailure();
        active.add(value);
        const candidate = value as TransportFailureLike;
        const own = describeSingleFailure(candidate);
        const evidence: XtreamConnectionFailure[] = own ? [own] : [];
        // Node may summarize mixed IPv4/IPv6 failures with the first error's
        // code: the clearest evidence of any address or nested cause wins.
        if (Array.isArray(candidate.errors))
            evidence.push(...candidate.errors.slice(0, 64).map(visit));
        if (candidate.cause !== undefined)
            evidence.push(visit(candidate.cause));
        const result =
            evidence.find((e) => e.kind === 'http') ??
            evidence.find((e) => e.kind === 'tls') ??
            evidence.find((e) => e.kind === 'connection') ??
            unknownFailure();
        active.delete(value);
        memo.set(value, result);
        return result;
    };
    return visit(error);
}

function describeSingleFailure(
    candidate: TransportFailureLike
): XtreamConnectionFailure | null {
    const status = candidate.response?.status ?? candidate.status;
    if (typeof status === 'number' && status >= 100 && status <= 599)
        return { kind: 'http', status };
    const code = typeof candidate.code === 'string' ? candidate.code : '';
    if (!code) return null;
    const tls = /CERT|TLS|SSL|CRL/.test(code) || TLS_VERIFY_CODES.has(code);
    return { kind: tls ? 'tls' : 'connection' };
}
