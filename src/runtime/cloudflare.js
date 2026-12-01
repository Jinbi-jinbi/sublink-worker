import { CloudflareKVAdapter } from '../adapters/kv/cloudflareKv.js';
import { readCombinedEnv } from '../services/combinedSettings.js';

export function createCloudflareRuntime(env) {
    return {
        kv: env?.SUBLINK_KV ? new CloudflareKVAdapter(env.SUBLINK_KV) : null,
        assetFetcher: env?.ASSETS ? (request) => env.ASSETS.fetch(request) : null,
        logger: console,
        config: {},
        combined: readCombinedEnv(env)
    };
}
