import { ServiceError } from './errors.js';

const DEFAULT_EXPECTED_VMESS_COUNT = 50;
const DEFAULT_FETCH_TIMEOUT_MS = 10000;
const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const DEFAULT_CACHE_TTL_SECONDS = 300;

const MAX_EXPECTED_VMESS_COUNT = 1000;
const MIN_FETCH_TIMEOUT_MS = 1000;
const MAX_FETCH_TIMEOUT_MS = 60000;
const MIN_RESPONSE_BYTES = 1024;
const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
const MAX_CACHE_TTL_SECONDS = 3600;
const URL_SAFE_TOKEN_PATTERN = /^[A-Za-z0-9._~-]+$/;

/**
 * Read combined-subscription settings from a runtime env bag.
 * Only defined values are returned so they can be merged over lower-priority settings.
 */
export function readCombinedEnv(env) {
    if (!env || typeof env !== 'object') {
        return {};
    }

    const mapping = {
        vmessUrl: env.COMBINED_VMESS_SUB_URL,
        xuiUrl: env.COMBINED_XUI_SUB_URL,
        token: env.COMBINED_SUB_TOKEN,
        expectedVmessCount: env.EXPECTED_VMESS_COUNT,
        fetchTimeoutMs: env.COMBINED_FETCH_TIMEOUT_MS,
        maxResponseBytes: env.COMBINED_MAX_RESPONSE_BYTES,
        cacheTtlSeconds: env.COMBINED_CACHE_TTL_SECONDS
    };

    return Object.fromEntries(
        Object.entries(mapping).filter(([, value]) => value !== undefined && value !== null && value !== '')
    );
}

/**
 * Normalize settings and apply bounded defaults.
 * Accepts both camelCase settings and the exact environment variable names.
 */
export function resolveCombinedSettings(settings = {}) {
    const source = settings && typeof settings === 'object' ? settings : {};
    const pick = (...keys) => {
        for (const key of keys) {
            const value = source[key];
            if (value !== undefined && value !== null && value !== '') {
                return value;
            }
        }
        return undefined;
    };

    return {
        vmessUrl: trimString(pick('vmessUrl', 'COMBINED_VMESS_SUB_URL')),
        xuiUrl: trimString(pick('xuiUrl', 'COMBINED_XUI_SUB_URL')),
        token: trimString(pick('token', 'COMBINED_SUB_TOKEN')),
        expectedVmessCount: toBoundedInteger(
            pick('expectedVmessCount', 'EXPECTED_VMESS_COUNT'),
            DEFAULT_EXPECTED_VMESS_COUNT,
            1,
            MAX_EXPECTED_VMESS_COUNT
        ),
        fetchTimeoutMs: toBoundedInteger(
            pick('fetchTimeoutMs', 'COMBINED_FETCH_TIMEOUT_MS'),
            DEFAULT_FETCH_TIMEOUT_MS,
            MIN_FETCH_TIMEOUT_MS,
            MAX_FETCH_TIMEOUT_MS
        ),
        maxResponseBytes: toBoundedInteger(
            pick('maxResponseBytes', 'COMBINED_MAX_RESPONSE_BYTES'),
            DEFAULT_MAX_RESPONSE_BYTES,
            MIN_RESPONSE_BYTES,
            MAX_RESPONSE_BYTES
        ),
        cacheTtlSeconds: toBoundedInteger(
            pick('cacheTtlSeconds', 'COMBINED_CACHE_TTL_SECONDS'),
            DEFAULT_CACHE_TTL_SECONDS,
            0,
            MAX_CACHE_TTL_SECONDS
        )
    };
}

/**
 * Constant-time-ish comparison for subscription tokens.
 * Length is not secret here; the token contents are.
 */
export function verifyCombinedToken(expectedToken, providedToken) {
    if (typeof expectedToken !== 'string' || expectedToken === '') {
        return false;
    }
    const provided = typeof providedToken === 'string' ? providedToken : '';
    if (provided.length !== expectedToken.length) {
        return false;
    }

    let diff = 0;
    for (let i = 0; i < expectedToken.length; i += 1) {
        diff |= expectedToken.charCodeAt(i) ^ provided.charCodeAt(i);
    }
    return diff === 0;
}

export function assertCombinedConfigured(settings) {
    const missing = [];
    if (!settings.vmessUrl) missing.push('COMBINED_VMESS_SUB_URL');
    if (!settings.xuiUrl) missing.push('COMBINED_XUI_SUB_URL');
    if (!settings.token) missing.push('COMBINED_SUB_TOKEN');

    if (missing.length > 0) {
        throw new ServiceError(`Combined subscription is not configured (missing ${missing.join(', ')})`, 500);
    }
    if (!URL_SAFE_TOKEN_PATTERN.test(settings.token)) {
        throw new ServiceError('COMBINED_SUB_TOKEN must be URL-safe (letters, digits, dot, underscore, tilde, hyphen)', 500);
    }
}

function trimString(value) {
    return typeof value === 'string' ? value.trim() : value;
}

function toBoundedInteger(value, fallback, min, max) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
        return fallback;
    }
    return Math.min(max, Math.max(min, Math.trunc(parsed)));
}
