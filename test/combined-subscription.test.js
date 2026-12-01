import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import yaml from 'js-yaml';
import { createApp } from '../src/app/createApp.jsx';
import { MemoryKVAdapter } from '../src/adapters/kv/memoryKv.js';
import { clearCombinedSubscriptionCache } from '../src/services/combinedSubscriptionService.js';

const TOKEN = 'test-token';
const VMESS_URL = 'https://vmess.example.com/sub';
const XUI_URL = 'https://xui.example.com/mihomo';

const REALITY_UUID = '11111111-2222-3333-4444-555555555555';
const HY2_PASSWORD = 'hy2-secret';

function buildVmessProxies(count = 50) {
    return Array.from({ length: count }, (_, index) => {
        const number = String(index + 1).padStart(2, '0');
        const proxy = {
            name: `US-${number}`,
            type: 'vmess',
            server: `104.16.${Math.floor(index / 250)}.${(index % 250) + 1}`,
            port: 443,
            uuid: `00000000-0000-4000-8000-0000000000${number}`,
            alterId: 0,
            cipher: 'auto',
            tls: true,
            servername: 'cdn.example.com',
            network: 'ws',
            'ws-opts': {
                path: `/ws-${number}`,
                headers: { Host: 'cdn.example.com' }
            },
            udp: true
        };
        if (index % 2 === 0) {
            proxy['client-fingerprint'] = 'chrome';
        }
        return proxy;
    });
}

function buildXuiProxies() {
    return [
        {
            name: 'xui-vmess-duplicate',
            type: 'vmess',
            server: '203.0.113.99',
            port: 443,
            uuid: '99999999-9999-4999-8999-999999999999',
            alterId: 0,
            cipher: 'auto',
            tls: true,
            servername: 'vmess.example.com',
            network: 'ws',
            'ws-opts': { path: '/xui' }
        },
        {
            name: 'xui-vless-reality',
            type: 'vless',
            server: '203.0.113.10',
            port: 443,
            uuid: REALITY_UUID,
            tls: true,
            servername: 'www.example.com',
            network: 'tcp',
            flow: 'xtls-rprx-vision',
            'client-fingerprint': 'chrome',
            'reality-opts': {
                'public-key': 'reality-public-key',
                'short-id': 'abcd1234'
            },
            udp: true
        },
        {
            name: 'xui-hy2',
            type: 'hysteria2',
            server: '198.51.100.20',
            port: 443,
            password: HY2_PASSWORD,
            sni: 'hy2.example.com',
            obfs: 'salamander',
            'obfs-password': 'obfs-secret',
            up: '100 Mbps',
            down: '500 Mbps',
            'recv-window-conn': 1000000,
            alpn: ['h3']
        }
    ];
}

function buildSubscriptions({ vmessCount = 50, xuiProxies = buildXuiProxies() } = {}) {
    return {
        vmess: yaml.dump({ proxies: buildVmessProxies(vmessCount) }),
        xui: yaml.dump({ proxies: xuiProxies })
    };
}

function createFetchMock(subscriptions = buildSubscriptions()) {
    return vi.fn(async (url) => {
        const target = String(url);
        if (target === VMESS_URL) {
            return new Response(subscriptions.vmess, { status: 200, headers: { 'content-type': 'text/yaml' } });
        }
        if (target === XUI_URL) {
            return new Response(subscriptions.xui, { status: 200, headers: { 'content-type': 'text/yaml' } });
        }
        return new Response('not found', { status: 404 });
    });
}

function createTestApp(overrides = {}) {
    const logger = { error: vi.fn(), warn: vi.fn(), log: vi.fn() };
    const app = createApp({
        kv: new MemoryKVAdapter(),
        assetFetcher: null,
        logger,
        config: { configTtlSeconds: 60, shortLinkTtlSeconds: null },
        combined: {
            vmessUrl: VMESS_URL,
            xuiUrl: XUI_URL,
            token: TOKEN,
            expectedVmessCount: 50,
            cacheTtlSeconds: 0,
            ...overrides
        }
    });
    return { app, logger };
}

async function requestCombined(app, token = TOKEN) {
    return app.request(`http://localhost/combined/${token}`);
}

function loadConfig(response) {
    return yaml.load(response);
}

describe('combined subscription', () => {
    beforeEach(() => {
        clearCombinedSubscriptionCache();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        clearCombinedSubscriptionCache();
    });

    it('merges both sources into 50 VMess, 1 VLESS and 1 Hysteria2 node', async () => {
        vi.stubGlobal('fetch', createFetchMock());
        const { app } = createTestApp();

        const response = await requestCombined(app);
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toContain('text/yaml');

        const config = loadConfig(await response.text());
        expect(config.proxies).toHaveLength(52);
        expect(config.proxies.filter(proxy => proxy.type === 'vmess')).toHaveLength(50);
        expect(config.proxies.filter(proxy => proxy.type === 'vless')).toHaveLength(1);
        expect(config.proxies.filter(proxy => proxy.type === 'hysteria2')).toHaveLength(1);
        expect(response.headers.get('x-combined-vmess-count')).toBe('50');
        expect(response.headers.get('x-combined-total-count')).toBe('52');
    });

    it('keeps every original VMess authentication and transport parameter', async () => {
        vi.stubGlobal('fetch', createFetchMock());
        const { app } = createTestApp();

        const config = loadConfig(await (await requestCombined(app)).text());
        const source = buildVmessProxies();

        for (let index = 0; index < source.length; index += 1) {
            const expected = source[index];
            const actual = config.proxies.find(proxy => proxy.name === `VMess-US-${String(index + 1).padStart(2, '0')}`);
            expect(actual).toBeTruthy();
            expect(actual.uuid).toBe(expected.uuid);
            expect(actual.alterId).toBe(expected.alterId);
            expect(actual.cipher).toBe(expected.cipher);
            expect(actual.tls).toBe(true);
            expect(actual.servername).toBe(expected.servername);
            expect(actual.network).toBe('ws');
            expect(actual['ws-opts'].path).toBe(expected['ws-opts'].path);
            expect(actual['ws-opts'].headers.Host).toBe('cdn.example.com');
        }
    });

    it('preserves VMess client-fingerprint from Clash YAML sources', async () => {
        vi.stubGlobal('fetch', createFetchMock());
        const { app } = createTestApp();

        const config = loadConfig(await (await requestCombined(app)).text());
        const withFingerprint = config.proxies.find(proxy => proxy.name === 'VMess-US-01');
        expect(withFingerprint['client-fingerprint']).toBe('chrome');
    });

    it('filters out the VMess node coming from the 3X-UI source', async () => {
        vi.stubGlobal('fetch', createFetchMock());
        const { app } = createTestApp();

        const config = loadConfig(await (await requestCombined(app)).text());
        expect(config.proxies.some(proxy => proxy.name.includes('xui-vmess'))).toBe(false);
        expect(config.proxies.some(proxy => proxy.server === '203.0.113.99')).toBe(false);
    });

    it('keeps a complete VLESS REALITY node', async () => {
        vi.stubGlobal('fetch', createFetchMock());
        const { app } = createTestApp();

        const config = loadConfig(await (await requestCombined(app)).text());
        const vless = config.proxies.find(proxy => proxy.type === 'vless');

        expect(vless.name).toBe('VLESS-LA-REALITY');
        expect(vless.server).toBe('203.0.113.10');
        expect(vless.port).toBe(443);
        expect(vless.uuid).toBe(REALITY_UUID);
        expect(vless.tls).toBe(true);
        expect(vless.servername).toBe('www.example.com');
        expect(vless.flow).toBe('xtls-rprx-vision');
        expect(vless['client-fingerprint']).toBe('chrome');
        expect(vless['reality-opts']).toEqual({
            'public-key': 'reality-public-key',
            'short-id': 'abcd1234'
        });
    });

    it('keeps a complete Hysteria2 node and does not turn it into TCP', async () => {
        vi.stubGlobal('fetch', createFetchMock());
        const { app } = createTestApp();

        const config = loadConfig(await (await requestCombined(app)).text());
        const hy2 = config.proxies.find(proxy => proxy.type === 'hysteria2');

        expect(hy2.name).toBe('HY2-LA-UDP');
        expect(hy2.server).toBe('198.51.100.20');
        expect(hy2.port).toBe(443);
        expect(hy2.password).toBe(HY2_PASSWORD);
        expect(hy2.sni).toBe('hy2.example.com');
        expect(hy2.obfs).toBe('salamander');
        expect(hy2['obfs-password']).toBe('obfs-secret');
        expect(hy2.up).toBe('100 Mbps');
        expect(hy2.down).toBe('500 Mbps');
        expect(hy2['recv-window-conn']).toBe(1000000);
        expect(hy2.alpn).toEqual(['h3']);
        expect(hy2.udp).toBeUndefined();
        expect(hy2.network).toBeUndefined();
    });

    it('produces unique node names', async () => {
        vi.stubGlobal('fetch', createFetchMock());
        const { app } = createTestApp();

        const config = loadConfig(await (await requestCombined(app)).text());
        const names = config.proxies.map(proxy => proxy.name);
        expect(new Set(names).size).toBe(names.length);
    });

    it('adds the automatic, manual and per-protocol groups with valid references', async () => {
        vi.stubGlobal('fetch', createFetchMock());
        const { app } = createTestApp();

        const config = loadConfig(await (await requestCombined(app)).text());
        const groups = config['proxy-groups'];
        const names = new Set(config.proxies.map(proxy => proxy.name));

        const auto = groups.find(group => group.type === 'url-test' && group.name === '⚡ 自动选择');
        expect(auto).toBeTruthy();
        expect(auto.proxies).toHaveLength(52);

        const manual = groups.find(group => group.type === 'select' && group.name === '🚀 节点选择');
        expect(manual).toBeTruthy();
        expect(manual.proxies.filter(name => names.has(name))).toHaveLength(52);

        const vmessGroup = groups.find(group => group.name === 'VMess 优选 IP');
        const vlessGroup = groups.find(group => group.name === 'VLESS Reality');
        const hy2Group = groups.find(group => group.name === 'Hysteria2 UDP');
        expect(vmessGroup.proxies).toHaveLength(50);
        expect(vlessGroup.proxies).toEqual(['VLESS-LA-REALITY']);
        expect(hy2Group.proxies).toEqual(['HY2-LA-UDP']);

        const groupNames = new Set(groups.map(group => group.name));
        groups.forEach(group => {
            (group.proxies || []).forEach(reference => {
                expect(
                    reference === 'DIRECT'
                    || reference === 'REJECT'
                    || names.has(reference)
                    || groupNames.has(reference)
                ).toBe(true);
            });
        });
    });

    it('keeps the existing /clash route working', async () => {
        const { app } = createTestApp();
        const vmessLink = `vmess://${btoa(JSON.stringify({
            v: '2',
            ps: 'legacy',
            add: '104.16.0.1',
            port: '443',
            id: REALITY_UUID,
            aid: '0',
            scy: 'auto',
            net: 'ws',
            host: 'cdn.example.com',
            path: '/ws',
            tls: 'tls',
            sni: 'cdn.example.com'
        }))}`;

        const response = await app.request(`http://localhost/clash?config=${encodeURIComponent(vmessLink)}`);
        expect(response.status).toBe(200);

        const config = loadConfig(await response.text());
        expect(config.proxies).toHaveLength(1);
        expect(config.proxies[0].name).toBe('legacy');
    });

    it('rejects an invalid token', async () => {
        vi.stubGlobal('fetch', createFetchMock());
        const { app } = createTestApp();

        const response = await requestCombined(app, 'wrong-token');
        expect(response.status).toBe(403);
        expect(await response.text()).toBe('Forbidden');
    });

    it('reports a configuration error when COMBINED_SUB_TOKEN is missing', async () => {
        vi.stubGlobal('fetch', createFetchMock());
        const { app } = createTestApp({ token: '' });

        const response = await requestCombined(app, 'any-token');
        expect(response.status).toBe(500);
        expect(await response.text()).toContain('COMBINED_SUB_TOKEN');
    });

    it('reports when the VMess source fails', async () => {
        vi.stubGlobal('fetch', vi.fn(async (url) => {
            if (String(url) === VMESS_URL) return new Response('boom', { status: 500 });
            return new Response(buildSubscriptions().xui, { status: 200 });
        }));
        const { app } = createTestApp();

        const response = await requestCombined(app);
        expect(response.status).toBe(502);
        expect(await response.text()).toContain('VMess');
    });

    it('reports when the 3X-UI source fails', async () => {
        vi.stubGlobal('fetch', vi.fn(async (url) => {
            if (String(url) === XUI_URL) return new Response('boom', { status: 503 });
            return new Response(buildSubscriptions().vmess, { status: 200 });
        }));
        const { app } = createTestApp();

        const response = await requestCombined(app);
        expect(response.status).toBe(502);
        expect(await response.text()).toContain('3X-UI');
    });

    it('reports network failures instead of returning a partial subscription', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => {
            throw new Error('getaddrinfo ENOTFOUND');
        }));
        const { app } = createTestApp();

        const response = await requestCombined(app);
        expect(response.status).toBe(502);
        expect(await response.text()).toContain('Failed to fetch');
    });

    it('reports invalid YAML from a source', async () => {
        vi.stubGlobal('fetch', vi.fn(async (url) => {
            if (String(url) === XUI_URL) return new Response('proxies: [oops', { status: 200 });
            return new Response(buildSubscriptions().vmess, { status: 200 });
        }));
        const { app } = createTestApp();

        const response = await requestCombined(app);
        expect(response.status).toBe(502);
        expect(await response.text()).toContain('Invalid YAML in 3X-UI subscription');
    });

    it('warns through headers when the VMess count does not match EXPECTED_VMESS_COUNT', async () => {
        vi.stubGlobal('fetch', createFetchMock(buildSubscriptions({ vmessCount: 49 })));
        const { app } = createTestApp();

        const response = await requestCombined(app);
        expect(response.status).toBe(200);
        expect(response.headers.get('x-combined-vmess-count')).toBe('49');
        expect(response.headers.get('warning')).toContain('expected 50');
    });

    it('rejects a VMess node without a UUID', async () => {
        const proxies = buildVmessProxies(50);
        delete proxies[3].uuid;
        vi.stubGlobal('fetch', createFetchMock({ vmess: yaml.dump({ proxies }), xui: yaml.dump({ proxies: buildXuiProxies() }) }));
        const { app } = createTestApp();

        const response = await requestCombined(app);
        expect(response.status).toBe(502);
        expect(await response.text()).toContain('missing a UUID');
    });

    it('rejects a VLESS REALITY node without a public key', async () => {
        const xuiProxies = buildXuiProxies();
        delete xuiProxies[1]['reality-opts']['public-key'];
        vi.stubGlobal('fetch', createFetchMock(buildSubscriptions({ xuiProxies })));
        const { app } = createTestApp();

        const response = await requestCombined(app);
        expect(response.status).toBe(502);
        expect(await response.text()).toContain('reality-opts.public-key');
    });

    it('rejects a Hysteria2 node without a password', async () => {
        const xuiProxies = buildXuiProxies();
        delete xuiProxies[2].password;
        vi.stubGlobal('fetch', createFetchMock(buildSubscriptions({ xuiProxies })));
        const { app } = createTestApp();

        const response = await requestCombined(app);
        expect(response.status).toBe(502);
        expect(await response.text()).toContain('missing a password');
    });

    it('rejects non-HTTPS subscription URLs to avoid SSRF', async () => {
        const { app } = createTestApp({ vmessUrl: 'http://127.0.0.1/sub' });
        const response = await requestCombined(app);
        expect(response.status).toBe(500);
        expect(await response.text()).toContain('must use HTTPS');
    });

    it('rejects private subscription hosts to avoid SSRF', async () => {
        const { app } = createTestApp({ xuiUrl: 'https://192.168.1.10/sub' });
        const response = await requestCombined(app);
        expect(response.status).toBe(500);
        expect(await response.text()).toContain('private or loopback');
    });

    it('caches the merged result between requests', async () => {
        const fetchMock = createFetchMock();
        vi.stubGlobal('fetch', fetchMock);
        const { app } = createTestApp({ cacheTtlSeconds: 300 });

        await requestCombined(app);
        await requestCombined(app);

        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('parses base64 encoded URI subscriptions', async () => {
        const links = Array.from({ length: 3 }, (_, index) => `vmess://${btoa(JSON.stringify({
            v: '2',
            ps: `node-${index + 1}`,
            add: `104.16.0.${index + 1}`,
            port: '443',
            id: REALITY_UUID,
            aid: '0',
            scy: 'auto',
            net: 'ws',
            host: 'cdn.example.com',
            path: `/ws-${index + 1}`,
            tls: 'tls',
            sni: 'cdn.example.com'
        }))}`).join('\n');
        const encoded = btoa(links);
        vi.stubGlobal('fetch', createFetchMock({ vmess: encoded, xui: buildSubscriptions().xui }));

        const { app } = createTestApp({ expectedVmessCount: 3 });
        const response = await requestCombined(app);
        expect(response.status).toBe(200);

        const config = loadConfig(await response.text());
        expect(config.proxies.filter(proxy => proxy.type === 'vmess')).toHaveLength(3);
    });

    it('reports an unusable base64 body instead of an empty subscription', async () => {
        vi.stubGlobal('fetch', createFetchMock({ vmess: btoa('this is not a subscription'), xui: buildSubscriptions().xui }));
        const { app } = createTestApp();

        const response = await requestCombined(app);
        expect(response.status).toBe(502);
        expect(await response.text()).toContain('does not contain any supported nodes');
    });

    it('applies selectedRules from the query string', async () => {
        vi.stubGlobal('fetch', createFetchMock());
        const { app } = createTestApp();
        const rules = encodeURIComponent(JSON.stringify(['Streaming']));

        const response = await app.request(`http://localhost/combined/${TOKEN}?selectedRules=${rules}`);
        expect(response.status).toBe(200);

        const text = await response.text();
        expect(text).toContain('netflix');
    });

    it('sets a content-disposition display name for imported profiles', async () => {
        vi.stubGlobal('fetch', createFetchMock());
        const { app } = createTestApp();
        const name = encodeURIComponent('看视频');

        const response = await app.request(`http://localhost/combined/${TOKEN}?name=${name}`);
        expect(response.status).toBe(200);

        const disposition = response.headers.get('content-disposition');
        expect(disposition).toContain('attachment;');
        expect(disposition).toContain(encodeURIComponent('看视频.yaml'));
    });

    it('serves the combined profile UI', async () => {
        vi.stubGlobal('fetch', createFetchMock());
        const { app } = createTestApp();

        const response = await app.request(`http://localhost/combined/${TOKEN}/ui`);
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toContain('text/html');

        const html = await response.text();
        expect(html).toContain('看视频订阅');
        expect(html).toContain('Streaming');
        expect(html).toContain('Hysteria2');
    });

    it('rejects the combined profile UI with a wrong token', async () => {
        vi.stubGlobal('fetch', createFetchMock());
        const { app } = createTestApp();

        const response = await app.request('http://localhost/combined/wrong-token/ui');
        expect(response.status).toBe(403);
    });

    it('keeps only the first VLESS and HY2 node and warns about extras', async () => {
        const xuiProxies = buildXuiProxies();
        xuiProxies.push(
            { ...xuiProxies[1], server: '203.0.113.11', uuid: 'aaaaaaaa-2222-4333-8444-555555555555' },
            { ...xuiProxies[2], server: '198.51.100.21', password: 'another-secret' }
        );
        vi.stubGlobal('fetch', createFetchMock(buildSubscriptions({ xuiProxies })));
        const { app } = createTestApp();

        const response = await requestCombined(app);
        expect(response.status).toBe(200);
        expect(response.headers.get('x-combined-total-count')).toBe('52');
        expect(response.headers.get('warning')).toContain('only the first was kept');
    });

    it('does not reuse a cached config across different rule sets', async () => {
        const fetchMock = createFetchMock();
        vi.stubGlobal('fetch', fetchMock);
        const { app } = createTestApp({ cacheTtlSeconds: 300 });
        const minimal = encodeURIComponent(JSON.stringify(['Location:CN', 'Private']));
        const streaming = encodeURIComponent(JSON.stringify(['Streaming']));

        await app.request(`http://localhost/combined/${TOKEN}?selectedRules=${minimal}`);
        await app.request(`http://localhost/combined/${TOKEN}?selectedRules=${streaming}`);
        await app.request(`http://localhost/combined/${TOKEN}?selectedRules=${streaming}`);

        expect(fetchMock).toHaveBeenCalledTimes(4);
    });
});
