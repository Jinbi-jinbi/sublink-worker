import yaml from 'js-yaml';
import { ProxyParser } from '../parsers/index.js';
import { convertYamlProxyToObject } from '../parsers/convertYamlProxyToObject.js';
import { tryDecodeSubscriptionLines } from '../utils.js';
import { ClashConfigBuilder } from '../builders/ClashConfigBuilder.js';
import { PREDEFINED_RULE_SETS, UNIFIED_RULES } from '../config/rules.js';
import { ServiceError } from './errors.js';
import { assertCombinedConfigured, resolveCombinedSettings } from './combinedSettings.js';

export {
    readCombinedEnv,
    resolveCombinedSettings,
    verifyCombinedToken,
    assertCombinedConfigured
} from './combinedSettings.js';

const CACHE_KEY_VERSION = 'combined-v1';

const BUILDER_USER_AGENT = 'mihomo/1.19.0';
const SUBSCRIPTION_REQUEST_USER_AGENT = 'sublink-worker-combined/1.0';
const BUILDER_LANG = 'zh-CN';

const SUPPORTED_URI_PATTERN = /^(vmess|vless|hysteria2?|hy2):\/\//i;
const YAML_PROXIES_PATTERN = /^[ \t]*proxies[ \t]*:/m;

const VMESS_GROUP_NAME = 'VMess 优选 IP';
const VLESS_GROUP_NAME = 'VLESS Reality';
const HYSTERIA2_GROUP_NAME = 'Hysteria2 UDP';

let combinedCache = null;

export class CombinedSubscriptionError extends ServiceError {
    constructor(message, status = 502) {
        super(message, status);
        this.name = 'CombinedSubscriptionError';
    }
}

/**
 * Return a cached merged subscription when possible. The in-flight promise is cached
 * so concurrent requests do not stampede both upstream sources.
 */
export async function getCombinedSubscription(settings, deps = {}) {
    const resolved = resolveCombinedSettings(settings);
    assertCombinedConfigured(resolved);
    const selectedRules = normalizeSelectedRules(deps.selectedRules);
    const requestDeps = { ...deps, selectedRules };

    if (resolved.cacheTtlSeconds === 0) {
        // Await here so a synchronous config error is observed by this call instead of
        // surfacing as a transient unhandled rejection from the adopted promise.
        return await buildCombinedConfig(resolved, requestDeps);
    }

    const now = Date.now();
    const key = createCacheKey(resolved, selectedRules);
    if (combinedCache && combinedCache.key === key && combinedCache.expiresAt > now) {
        return await combinedCache.promise;
    }

    const promise = buildCombinedConfig(resolved, requestDeps);
    combinedCache = {
        key,
        expiresAt: now + resolved.cacheTtlSeconds * 1000,
        promise
    };

    try {
        return await promise;
    } catch (error) {
        if (combinedCache && combinedCache.key === key) {
            combinedCache = null;
        }
        throw error;
    }
}

export function clearCombinedSubscriptionCache() {
    combinedCache = null;
}

async function buildCombinedConfig(settings, { logger = console, fetchImpl = globalThis.fetch, selectedRules = PREDEFINED_RULE_SETS.minimal } = {}) {
    const vmessUrl = assertAllowedSubscriptionUrl(settings.vmessUrl, 'COMBINED_VMESS_SUB_URL');
    const xuiUrl = assertAllowedSubscriptionUrl(settings.xuiUrl, 'COMBINED_XUI_SUB_URL');
    const requestOptions = {
        fetchImpl,
        timeoutMs: settings.fetchTimeoutMs,
        maxBytes: settings.maxResponseBytes
    };

    const [vmessResult, xuiResult] = await Promise.allSettled([
        fetchSubscriptionText('VMess', vmessUrl, requestOptions),
        fetchSubscriptionText('3X-UI', xuiUrl, requestOptions)
    ]);

    const failures = [vmessResult, xuiResult].filter(result => result.status === 'rejected');
    if (failures.length > 0) {
        failures.forEach(result => {
            logger?.error?.(`[combined] ${result.reason.message}`);
        });
        if (failures.length === 1) {
            throw failures[0].reason;
        }
        const reasons = failures.map(result => result.reason.message).join('; ');
        throw new CombinedSubscriptionError(`Failed to fetch both subscriptions: ${reasons}`, 502);
    }

    const warnings = [];
    const vmessContent = vmessResult.value;
    const xuiContent = xuiResult.value;

    const vmessParsed = await parseSubscriptionNodes(vmessContent, 'VMess');
    const vmessNodes = vmessParsed.proxies.filter(proxy => proxy?.type === 'vmess');
    if (vmessNodes.length === 0) {
        throw new CombinedSubscriptionError('VMess subscription does not contain any VMess nodes', 502);
    }
    if (vmessParsed.failedLines > 0) {
        warnings.push(`VMess subscription contained ${vmessParsed.failedLines} line(s) that could not be parsed`);
    }
    if (vmessParsed.proxies.length > vmessNodes.length) {
        warnings.push(`VMess subscription contained ${vmessParsed.proxies.length - vmessNodes.length} non-VMess node(s) that were ignored`);
    }
    if (vmessNodes.length !== settings.expectedVmessCount) {
        warnings.push(`VMess subscription contains ${vmessNodes.length} nodes, expected ${settings.expectedVmessCount}`);
    }

    const xuiParsed = await parseSubscriptionNodes(xuiContent, '3X-UI');
    const vlessCandidates = xuiParsed.proxies.filter(proxy => proxy?.type === 'vless');
    const hysteria2Candidates = xuiParsed.proxies.filter(proxy => proxy?.type === 'hysteria2');
    if (vlessCandidates.length === 0 && hysteria2Candidates.length === 0) {
        throw new CombinedSubscriptionError('3X-UI subscription does not contain any VLESS or Hysteria2 nodes', 502);
    }
    if (vlessCandidates.length > 1) {
        warnings.push(`3X-UI subscription contained ${vlessCandidates.length} VLESS nodes; only the first was kept`);
    }
    if (hysteria2Candidates.length > 1) {
        warnings.push(`3X-UI subscription contained ${hysteria2Candidates.length} Hysteria2 nodes; only the first was kept`);
    }
    if (xuiParsed.failedLines > 0) {
        warnings.push(`3X-UI subscription contained ${xuiParsed.failedLines} line(s) that could not be parsed`);
    }

    // The combined feed is defined as 50 VMess + one VLESS + one HY2; extra XUI
    // entries would otherwise silently change the node count.
    const vlessNodes = vlessCandidates.slice(0, 1);
    const hysteria2Nodes = hysteria2Candidates.slice(0, 1);

    const usedNames = new Set();
    const vmessItems = vmessNodes.map((node, index) => ({
        ...normalizeVmessNode(node, index),
        tag: allocateName(`VMess-US-${padIndex(index + 1)}`, usedNames)
    }));

    const vlessItems = vlessNodes.map((node, index) => ({
        ...normalizeVlessNode(node, index, warnings),
        tag: allocateName('VLESS-LA-REALITY', usedNames)
    }));

    const hysteria2Items = hysteria2Nodes.map((node, index) => ({
        ...normalizeHysteria2Node(node, index, warnings),
        tag: allocateName('HY2-LA-UDP', usedNames)
    }));

    const items = [...vmessItems, ...vlessItems, ...hysteria2Items];
    const protocolGroups = [
        { name: VMESS_GROUP_NAME, proxies: vmessItems.map(item => item.tag) },
        { name: VLESS_GROUP_NAME, proxies: vlessItems.map(item => item.tag) },
        { name: HYSTERIA2_GROUP_NAME, proxies: hysteria2Items.map(item => item.tag) }
    ].filter(group => group.proxies.length > 0);

    const builder = new ClashConfigBuilder(
        '',
        selectedRules,
        [],
        null,
        BUILDER_LANG,
        BUILDER_USER_AGENT,
        false,
        false,
        undefined,
        undefined,
        true
    );
    builder.setExtraProxyGroups(protocolGroups);

    const yamlText = await builder.buildFromParsedItems(items);
    const config = inspectBuiltConfig(yamlText, items, protocolGroups, warnings);

    const counts = { vmess: 0, vless: 0, hysteria2: 0, total: config.proxies.length };
    config.proxies.forEach(proxy => {
        if (Object.prototype.hasOwnProperty.call(counts, proxy?.type)) {
            counts[proxy.type] += 1;
        }
    });

    if (warnings.length > 0) {
        logger?.warn?.(`[combined] ${warnings.join('; ')}`);
    }

    return {
        yaml: yamlText,
        counts,
        warnings,
        expectedVmessCount: settings.expectedVmessCount
    };
}

function inspectBuiltConfig(yamlText, items, protocolGroups, warnings) {
    let config;
    try {
        config = yaml.load(yamlText);
    } catch {
        throw new CombinedSubscriptionError('Generated combined configuration is not valid YAML', 500);
    }

    if (!config || typeof config !== 'object' || !Array.isArray(config.proxies) || config.proxies.length === 0) {
        throw new CombinedSubscriptionError('Generated combined configuration contains no proxies', 500);
    }

    const proxyNames = new Set(config.proxies.map(proxy => proxy?.name).filter(Boolean));
    const groups = Array.isArray(config['proxy-groups']) ? config['proxy-groups'] : [];
    const groupNames = new Set(groups.map(group => group?.name).filter(Boolean));

    groups.forEach(group => {
        if (!Array.isArray(group?.proxies)) return;
        group.proxies.forEach(reference => {
            const valid = reference === 'DIRECT'
                || reference === 'REJECT'
                || proxyNames.has(reference)
                || groupNames.has(reference);
            if (!valid) {
                throw new CombinedSubscriptionError(`Generated proxy group "${group.name}" references an unknown node`, 500);
            }
        });
    });

    protocolGroups.forEach(descriptor => {
        const group = groups.find(candidate => candidate?.name === descriptor.name);
        if (!group || !Array.isArray(group.proxies) || group.proxies.length === 0) {
            throw new CombinedSubscriptionError(`Generated configuration is missing the "${descriptor.name}" proxy group`, 500);
        }
    });

    const missingNames = items.filter(item => !proxyNames.has(item.tag));
    if (missingNames.length > 0) {
        warnings.push(`${missingNames.length} node(s) were removed as exact duplicates during conversion`);
    }

    return config;
}

async function fetchSubscriptionText(label, url, { fetchImpl, timeoutMs, maxBytes }) {
    if (typeof fetchImpl !== 'function') {
        throw new CombinedSubscriptionError('Fetch implementation is unavailable', 500);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const response = await fetchImpl(url, {
            method: 'GET',
            redirect: 'follow',
            headers: {
                'User-Agent': SUBSCRIPTION_REQUEST_USER_AGENT,
                Accept: '*/*'
            },
            signal: controller.signal
        });

        if (!response || !response.ok) {
            const status = Number(response?.status);
            throw new CombinedSubscriptionError(
                `Failed to fetch ${label} subscription${Number.isInteger(status) && status > 0 ? `: HTTP ${status}` : ''}`,
                502
            );
        }

        return await readResponseText(response, label, maxBytes);
    } catch (error) {
        if (error instanceof CombinedSubscriptionError) {
            throw error;
        }
        const reason = error?.name === 'AbortError' ? 'request timed out' : 'network error';
        throw new CombinedSubscriptionError(`Failed to fetch ${label} subscription: ${reason}`, 502);
    } finally {
        clearTimeout(timer);
    }
}

async function readResponseText(response, label, maxBytes) {
    const declaredLength = Number(response.headers?.get?.('content-length'));
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        throw new CombinedSubscriptionError(`${label} subscription exceeds the response size limit`, 502);
    }

    if (!response.body || typeof response.body.getReader !== 'function') {
        const buffer = await response.arrayBuffer();
        if (buffer.byteLength > maxBytes) {
            throw new CombinedSubscriptionError(`${label} subscription exceeds the response size limit`, 502);
        }
        return new TextDecoder().decode(buffer);
    }

    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;

    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
            try {
                await reader.cancel();
            } catch {
                // Cancellation failure must not hide the size error.
            }
            throw new CombinedSubscriptionError(`${label} subscription exceeds the response size limit`, 502);
        }
        chunks.push(value);
    }

    const merged = new Uint8Array(total);
    let offset = 0;
    chunks.forEach(chunk => {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
    });

    return new TextDecoder().decode(merged);
}

async function parseSubscriptionNodes(content, label) {
    const raw = typeof content === 'string' ? content.trim() : '';
    if (raw === '') {
        throw new CombinedSubscriptionError(`${label} subscription returned an empty body`, 502);
    }

    if (YAML_PROXIES_PATTERN.test(raw)) {
        return parseYamlNodes(raw, label);
    }

    const decoded = tryDecodeSubscriptionLines(raw);
    if (typeof decoded === 'string' && YAML_PROXIES_PATTERN.test(decoded)) {
        return parseYamlNodes(decoded, label);
    }

    const lines = Array.isArray(decoded) ? decoded : [decoded];
    const proxies = [];
    let failedLines = 0;

    for (const line of lines) {
        const trimmed = typeof line === 'string' ? line.trim() : '';
        if (trimmed === '' || trimmed.startsWith('#')) {
            continue;
        }
        if (!SUPPORTED_URI_PATTERN.test(trimmed)) {
            failedLines += 1;
            continue;
        }

        const proxy = await ProxyParser.parse(trimmed);
        if (proxy) {
            proxies.push(proxy);
        } else {
            failedLines += 1;
        }
    }

    if (proxies.length === 0) {
        throw new CombinedSubscriptionError(
            `${label} subscription does not contain any supported nodes (base64 decoding or format may be invalid)`,
            502
        );
    }

    return { proxies, failedLines };
}

function parseYamlNodes(source, label) {
    let parsed;
    try {
        parsed = yaml.load(source);
    } catch {
        throw new CombinedSubscriptionError(`Invalid YAML in ${label} subscription`, 502);
    }

    if (!parsed || typeof parsed !== 'object') {
        throw new CombinedSubscriptionError(`${label} subscription is missing a proxies list`, 502);
    }
    if (!Array.isArray(parsed.proxies)) {
        throw new CombinedSubscriptionError(`${label} subscription is missing a proxies list`, 502);
    }

    const proxies = parsed.proxies.map(convertYamlProxyToObject).filter(Boolean);
    if (proxies.length === 0) {
        throw new CombinedSubscriptionError(`${label} subscription does not contain any supported nodes`, 502);
    }

    return { proxies, failedLines: parsed.proxies.length - proxies.length };
}

function normalizeVmessNode(node, index) {
    const label = `VMess node #${index + 1}`;
    const tls = node.tls?.enabled
        ? { ...node.tls, enabled: true }
        : { enabled: false };
    const transport = node.transport
        ? {
            ...node.transport,
            ...(node.transport.type === 'ws' ? { path: node.transport.path || '/' } : {})
        }
        : undefined;

    return {
        ...node,
        server: requireServer(node, label),
        server_port: requirePort(node, label),
        uuid: requireString(node.uuid, `${label} is missing a UUID`),
        alter_id: Number.isInteger(node.alter_id) ? node.alter_id : 0,
        security: node.security || 'auto',
        network: transport?.type || node.network || 'tcp',
        transport,
        tls
    };
}

function normalizeVlessNode(node, index, warnings) {
    const label = `VLESS node #${index + 1}`;
    const reality = node.tls?.reality;

    if (!node.tls?.enabled) {
        throw new CombinedSubscriptionError(`${label} is not using TLS`, 502);
    }
    if (!reality?.enabled) {
        throw new CombinedSubscriptionError(`${label} is missing REALITY settings`, 502);
    }
    if (!reality.public_key) {
        throw new CombinedSubscriptionError(`${label} is missing reality-opts.public-key`, 502);
    }
    if (!node.tls.server_name) {
        throw new CombinedSubscriptionError(`${label} is missing a TLS server name (servername/SNI)`, 502);
    }
    if (!node.tls.utls?.fingerprint) {
        warnings.push(`${label} has no client-fingerprint; mihomo will use its default`);
    }
    if (!reality.short_id) {
        warnings.push(`${label} has an empty reality short-id`);
    }

    return {
        ...node,
        server: requireServer(node, label),
        server_port: requirePort(node, label),
        uuid: requireString(node.uuid, `${label} is missing a UUID`),
        network: node.transport?.type || node.network || 'tcp',
        tls: {
            ...node.tls,
            enabled: true,
            reality: { ...reality, enabled: true }
        }
    };
}

function normalizeHysteria2Node(node, index, warnings) {
    const label = `Hysteria2 node #${index + 1}`;
    const password = node.password || node.auth;

    if (!password) {
        throw new CombinedSubscriptionError(`${label} is missing a password`, 502);
    }
    if (node.obfs?.type && !node.obfs.password) {
        throw new CombinedSubscriptionError(`${label} has obfs enabled but no obfs-password`, 502);
    }
    if (!node.tls?.server_name) {
        warnings.push(`${label} has no SNI`);
    }

    // HY2 is UDP-based; never inherit a stale TCP network field from the source.
    return {
        ...node,
        server: requireServer(node, label),
        server_port: requirePort(node, label),
        tls: { ...(node.tls || {}), enabled: true },
        network: undefined,
        udp: undefined
    };
}

function requireServer(node, label) {
    if (typeof node.server !== 'string' || node.server.trim() === '') {
        throw new CombinedSubscriptionError(`${label} is missing a server address`, 502);
    }
    return node.server.trim();
}

function requirePort(node, label) {
    const port = Number(node.server_port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new CombinedSubscriptionError(`${label} has an invalid port`, 502);
    }
    return port;
}

function requireString(value, message) {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new CombinedSubscriptionError(message, 502);
    }
    return value.trim();
}

function assertAllowedSubscriptionUrl(url, envName) {
    let parsed;
    try {
        parsed = new URL(url);
    } catch {
        throw new ServiceError(`${envName} must be a valid HTTPS URL`, 500);
    }

    if (parsed.protocol !== 'https:') {
        throw new ServiceError(`${envName} must use HTTPS`, 500);
    }
    if (isPrivateHostname(parsed.hostname)) {
        throw new ServiceError(`${envName} must not target a private or loopback address`, 500);
    }

    return parsed.toString();
}

function isPrivateHostname(hostname) {
    const host = String(hostname).toLowerCase().replace(/^\[|\]$/g, '');
    if (host === 'localhost' || host.endsWith('.localhost')) {
        return true;
    }
    if (host.includes(':')) {
        if (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) {
            return true;
        }
    }

    const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!ipv4) {
        return false;
    }

    const octets = ipv4.slice(1).map(Number);
    if (octets.some(octet => octet > 255)) {
        return true;
    }
    const [a, b] = octets;
    return a === 0
        || a === 10
        || a === 127
        || (a === 100 && b >= 64 && b <= 127)
        || (a === 169 && b === 254)
        || (a === 172 && b >= 16 && b <= 31)
        || (a === 192 && b === 168);
}

function normalizeSelectedRules(value) {
    let requested;

    if (Array.isArray(value)) {
        requested = value;
    } else if (typeof value === 'string' && value.trim()) {
        const trimmed = value.trim();
        if (PREDEFINED_RULE_SETS[trimmed]) {
            requested = PREDEFINED_RULE_SETS[trimmed];
        } else {
            try {
                const parsed = JSON.parse(trimmed);
                requested = Array.isArray(parsed) ? parsed : trimmed.split(',');
            } catch {
                requested = trimmed.split(',');
            }
        }
    } else {
        requested = PREDEFINED_RULE_SETS.minimal;
    }

    const knownNames = new Set(UNIFIED_RULES.map(rule => rule.name));
    const names = requested
        .map(name => (typeof name === 'string' ? name.trim() : ''))
        .filter(name => knownNames.has(name));

    const uniqueNames = [...new Set(names)];
    return uniqueNames.length > 0 ? uniqueNames : PREDEFINED_RULE_SETS.minimal.slice();
}

function createCacheKey(settings, selectedRules) {
    const source = [
        CACHE_KEY_VERSION,
        settings.vmessUrl,
        settings.xuiUrl,
        settings.expectedVmessCount,
        settings.fetchTimeoutMs,
        settings.maxResponseBytes,
        [...selectedRules].sort().join(',')
    ].join('|');

    let hash = 0x811c9dc5;
    for (let i = 0; i < source.length; i += 1) {
        hash ^= source.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(36);
}

function allocateName(base, usedNames) {
    if (!usedNames.has(base)) {
        usedNames.add(base);
        return base;
    }

    let suffix = 2;
    while (usedNames.has(`${base}-${padIndex(suffix)}`)) {
        suffix += 1;
    }
    const name = `${base}-${padIndex(suffix)}`;
    usedNames.add(name);
    return name;
}

function padIndex(value) {
    return String(value).padStart(2, '0');
}
