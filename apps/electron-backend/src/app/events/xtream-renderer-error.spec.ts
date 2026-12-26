import { AxiosError, AxiosResponse } from 'axios';
import { HOST_UNREACHABLE_MESSAGE } from '@iptvnator/shared/interfaces/host-unreachable';
import { PROVIDER_HTTP_ERROR_MESSAGE } from '@iptvnator/shared/interfaces/provider-http-error';
import { toXtreamRendererError } from './xtream-renderer-error';

type XtreamAxiosError = AxiosError<{ message?: string } | undefined>;

function failure(
    message: string,
    code?: string,
    response?: { status: number; data?: { message?: string } }
): XtreamAxiosError {
    return new AxiosError(
        message,
        code,
        undefined,
        undefined,
        response as AxiosResponse<{ message?: string } | undefined> | undefined
    );
}

const ownToString = (value: object) =>
    Object.prototype.hasOwnProperty.call(value, 'toString');

describe('toXtreamRendererError', () => {
    it.each(['ECONNREFUSED', 'ECONNABORTED', 'ETIMEDOUT'])(
        'reads the host-unreachable message when %s came before any connection',
        (code) => {
            const rejection = toXtreamRendererError(
                failure('connect failed', code),
                false
            );

            expect(String(rejection)).toBe(HOST_UNREACHABLE_MESSAGE);
            expect(rejection).toMatchObject({
                type: 'ERROR',
                message: 'connect failed',
                status: 500,
            });
        }
    );

    it.each([
        ['axios’s budget', 'ECONNABORTED', 'timeout of 30000ms exceeded'],
        ['the system’s', 'ETIMEDOUT', 'read ETIMEDOUT'],
    ])(
        'reads axios’s own words when %s ran out after the connection',
        (_label, code, message) => {
            const rejection = toXtreamRendererError(
                failure(message, code),
                true
            );

            expect(String(rejection)).toBe(message);
            expect(String(rejection)).not.toBe(HOST_UNREACHABLE_MESSAGE);
            expect(rejection).toMatchObject({
                type: 'ERROR',
                message,
                status: 500,
            });
        }
    );

    // DEFAUT-FICHE-COUPURE-FRANCHE-PC-F1: the sheet stopped asking for good.
    it.each([
        ['reset before the connection', failure('read', 'ECONNRESET'), false],
        ['reset after it', failure('socket hang up', 'ECONNRESET'), true],
        ['closed as it was written to', failure('write', 'EPIPE'), true],
        [
            'cut in the middle of its answer',
            failure('stream has been aborted', 'ERR_BAD_RESPONSE', {
                status: 200,
            }),
            true,
        ],
    ] as const)(
        'reads the host-unreachable message for a connection %s — its fields as before',
        (_label, error, connected) => {
            const rejection = toXtreamRendererError(error, connected);

            expect(String(rejection)).toBe(HOST_UNREACHABLE_MESSAGE);
            expect(rejection).toEqual({
                type: 'ERROR',
                message: error.message,
                status: error.response?.status ?? 500,
            });
        }
    );

    it('keeps the default toString for a code that is neither a timeout nor a cut', () => {
        const rejection = toXtreamRendererError(
            failure('certificate has expired', 'CERT_HAS_EXPIRED'),
            true
        );

        expect(ownToString(rejection)).toBe(false);
        expect(String(rejection)).toBe('[object Object]');
    });

    it('keeps the default toString for a failure without a code', () => {
        const rejection = toXtreamRendererError(failure('something odd'), true);

        expect(ownToString(rejection)).toBe(false);
    });

    // 3R-PC-XTREAM-5XX-DIT-CONNEXION-F5: it read `[object Object]`, and the
    // toast blamed the connection, which had worked.
    it.each([
        [502, 'ERR_BAD_RESPONSE', false],
        [503, 'ERR_BAD_RESPONSE', true],
        [404, 'ERR_BAD_REQUEST', true],
    ])(
        'says the provider answered with an error (%s) where Electron reads it — its fields as before',
        (status, code, connected) => {
            const message = `Request failed with status code ${status}`;
            const rejection = toXtreamRendererError(
                failure(message, code, { status }),
                connected
            );

            expect(String(rejection)).toBe(
                `${PROVIDER_HTTP_ERROR_MESSAGE} (${status})`
            );
            expect(String(rejection)).not.toBe(HOST_UNREACHABLE_MESSAGE);
            // Its fields exactly the plain envelope's: what Electron reads is
            // its own toString(), never one field more (the 401 below).
            expect(ownToString(rejection)).toBe(true);
            expect(rejection).toEqual({ type: 'ERROR', message, status });
        }
    );

    it.each([
        ['no connection', failure('connect failed', 'ECONNREFUSED'), false],
        ['out of time', failure('read ETIMEDOUT', 'ETIMEDOUT'), true],
        [
            'an error status',
            failure('Request failed with status code 503', 'ERR_BAD_RESPONSE', {
                status: 503,
            }),
            true,
        ],
    ] as const)(
        'adds no field of its own to the rejection when %s gives it its words',
        (_label, error, connected) => {
            const rejection = toXtreamRendererError(error, connected);

            expect(ownToString(rejection)).toBe(true);
            expect(Object.keys(rejection).sort()).toEqual([
                'message',
                'status',
                'type',
            ]);
        }
    );

    it('prefers the panel’s own message, then axios’s, then a fallback', () => {
        const fromPanel = toXtreamRendererError(
            failure('Request failed', 'ERR_BAD_REQUEST', {
                status: 401,
                data: { message: 'Invalid credentials' },
            }),
            true
        );
        const fromAxios = toXtreamRendererError(
            failure('Request failed', 'ERR_BAD_REQUEST', {
                status: 401,
                data: {},
            }),
            true
        );
        const fallback = toXtreamRendererError(failure(''), true);

        expect(fromPanel).toEqual({
            type: 'ERROR',
            message: 'Invalid credentials',
            status: 401,
        });
        expect(fromAxios.message).toBe('Request failed');
        expect(fallback).toEqual({
            type: 'ERROR',
            message: 'Failed to fetch data from Xtream server',
            status: 500,
        });
    });
});
