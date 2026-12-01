import { PREDEFINED_RULE_SETS, UNIFIED_RULES } from '../config/rules.js';

const STREAMING_PRESET = [
    'Streaming',
    'Youtube',
    'Bilibili',
    'AI Services',
    'Non-China',
    'Location:CN',
    'Private'
];

const DOWNLOAD_PRESET = [
    'Github',
    'Cloud Services',
    'Telegram',
    'Non-China',
    'Location:CN',
    'Private'
];

const RULE_HINTS = {
    'Ad Block': '广告拦截',
    'AI Services': 'AI 服务',
    Bilibili: '哔哩哔哩',
    Youtube: 'YouTube',
    Google: 'Google',
    Private: '私有地址直连',
    'Location:CN': '国内地址直连',
    Telegram: 'Telegram',
    Github: 'GitHub / GitLab',
    Microsoft: '微软服务',
    Apple: 'Apple 服务',
    'Social Media': '社交媒体',
    Streaming: '流媒体（Netflix / Disney+ 等）',
    Gaming: '游戏平台',
    Education: '教育网站',
    Financial: '金融支付',
    'Cloud Services': '云服务',
    'Non-China': '非中国地址走代理'
};

function escapeHtml(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function serializeForScript(value) {
    return JSON.stringify(value).replace(/</g, '\\u003c');
}

export function renderCombinedProfilePage() {
    const ruleCheckboxes = UNIFIED_RULES.map(rule => `
        <label class="rule">
            <input type="checkbox" value="${escapeHtml(rule.name)}">
            <span>
                <strong>${escapeHtml(rule.name)}</strong>
                <small>${escapeHtml(RULE_HINTS[rule.name] || '')}</small>
            </span>
        </label>`).join('');

    const presets = {
        streaming: STREAMING_PRESET,
        download: DOWNLOAD_PRESET,
        all: UNIFIED_RULES.map(rule => rule.name),
        minimal: PREDEFINED_RULE_SETS.minimal
    };

    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>聚合订阅配置 · Sublink Worker</title>
    <style>
        :root { color-scheme: dark; --bg: #0b1220; --panel: #131c2e; --line: #263247; --text: #e6edf7; --muted: #8ea0b8; --accent: #4f8cff; }
        * { box-sizing: border-box; }
        body { margin: 0; background: radial-gradient(circle at top, #17233a 0, var(--bg) 55%); color: var(--text); font: 15px/1.6 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
        main { width: min(960px, calc(100% - 32px)); margin: 0 auto; padding: 40px 0 72px; }
        h1 { font-size: 26px; margin: 0 0 8px; }
        h2 { font-size: 17px; margin: 0 0 14px; }
        p { margin: 0; color: var(--muted); }
        .hero { margin-bottom: 24px; }
        .hero p { max-width: 720px; }
        .panel { background: var(--panel); border: 1px solid var(--line); border-radius: 14px; padding: 20px; margin-bottom: 18px; }
        .preset-row { display: flex; flex-wrap: wrap; gap: 10px; }
        button { border: 1px solid var(--line); background: #1b273d; color: var(--text); border-radius: 9px; padding: 9px 14px; font: inherit; cursor: pointer; }
        button:hover { border-color: var(--accent); }
        button.primary { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
        button.copy { padding: 7px 11px; font-size: 13px; }
        .rules { display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 8px; margin: 16px 0; }
        .rule { display: flex; gap: 10px; align-items: flex-start; padding: 9px 10px; border: 1px solid var(--line); border-radius: 9px; background: #101a2b; cursor: pointer; }
        .rule:hover { border-color: #3f5c88; }
        .rule input { margin-top: 4px; accent-color: var(--accent); }
        .rule span { display: flex; flex-direction: column; }
        .rule small { color: var(--muted); font-size: 12px; }
        .name-row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 8px; }
        .name-row label { color: var(--muted); }
        input[type="text"] { width: min(280px, 100%); border: 1px solid var(--line); border-radius: 9px; background: #0d1626; color: var(--text); padding: 9px 11px; font: inherit; }
        .result { border: 1px solid var(--line); border-radius: 10px; padding: 12px; margin-top: 12px; background: #0d1626; }
        .result-head { display: flex; justify-content: space-between; gap: 12px; align-items: center; margin-bottom: 8px; }
        .result-head strong { font-size: 14px; }
        code { display: block; overflow-wrap: anywhere; color: #bcd3ff; font: 12px/1.5 ui-monospace, SFMono-Regular, Consolas, monospace; }
        .hint { color: var(--muted); font-size: 13px; margin-top: 10px; }
        .toast { position: fixed; right: 20px; bottom: 20px; background: #1f7a4d; color: #fff; padding: 9px 14px; border-radius: 8px; opacity: 0; transition: opacity .2s; pointer-events: none; }
        .toast.show { opacity: 1; }
    </style>
</head>
<body>
<main>
    <header class="hero">
        <h1>聚合订阅 · 场景配置</h1>
        <p>节点固定为 50 个 VMess 优选 IP + 1 个 VLESS REALITY + 1 个 Hysteria2。下面只改变分流规则，不会复制或改动节点。</p>
    </header>

    <section class="panel">
        <h2>快速生成</h2>
        <div class="preset-row">
            <button class="primary" data-quick="streaming">看视频订阅</button>
            <button data-quick="download">下载订阅</button>
            <button data-preset="all">全部分类</button>
            <button data-preset="minimal">最小规则</button>
        </div>
        <p class="hint">“看视频”包含流媒体、YouTube、Bilibili、AI 服务；“下载”包含 GitHub、云服务、Telegram。生成后复制链接到 Clash Verge 即可。</p>
        <div id="quick-results"></div>
    </section>

    <section class="panel">
        <h2>自定义规则</h2>
        <div class="name-row">
            <label for="profileName">配置名称</label>
            <input id="profileName" type="text" value="聚合订阅" maxlength="60" placeholder="例如：看视频">
        </div>
        <div class="rules" id="rules">${ruleCheckboxes}</div>
        <button class="primary" id="generate">生成自定义订阅链接</button>
        <div id="custom-result"></div>
    </section>
</main>
<div class="toast" id="toast">已复制</div>
<script>
(() => {
    const PRESETS = ${serializeForScript(presets)};
    const RULE_NAMES = ${serializeForScript(UNIFIED_RULES.map(rule => rule.name))};
    const basePath = location.pathname.replace(/\\/ui$/, '');
    const checkboxes = [...document.querySelectorAll('#rules input[type="checkbox"]')];
    const nameInput = document.getElementById('profileName');
    const quickResults = document.getElementById('quick-results');
    const customResult = document.getElementById('custom-result');

    function selectedNames() {
        return checkboxes.filter(box => box.checked).map(box => box.value);
    }

    function setRules(names) {
        const wanted = new Set(names);
        checkboxes.forEach(box => { box.checked = wanted.has(box.value); });
    }

    function buildUrl(rules, name) {
        const params = new URLSearchParams();
        params.set('selectedRules', JSON.stringify(rules));
        const trimmed = (name || '').trim();
        if (trimmed) params.set('name', trimmed);
        return location.origin + basePath + '?' + params.toString();
    }

    function copyText(text) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            return navigator.clipboard.writeText(text);
        }
        const area = document.createElement('textarea');
        area.value = text;
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        area.remove();
        return Promise.resolve();
    }

    function toast() {
        const node = document.getElementById('toast');
        node.classList.add('show');
        setTimeout(() => node.classList.remove('show'), 1400);
    }

    function renderResult(container, title, url) {
        const card = document.createElement('div');
        card.className = 'result';
        const head = document.createElement('div');
        head.className = 'result-head';
        const label = document.createElement('strong');
        label.textContent = title;
        const button = document.createElement('button');
        button.className = 'copy';
        button.textContent = '复制链接';
        button.addEventListener('click', () => copyText(url).then(toast));
        head.append(label, button);
        const code = document.createElement('code');
        code.textContent = url;
        card.append(head, code);
        container.append(card);
    }

    function quick(kind) {
        const names = PRESETS[kind] || PRESETS.streaming;
        const title = kind === 'download' ? '聚合-下载' : '聚合-看视频';
        renderResult(quickResults, title, buildUrl(names, title));
    }

    document.querySelectorAll('[data-quick]').forEach(button => {
        button.addEventListener('click', () => quick(button.dataset.quick));
    });

    document.querySelectorAll('[data-preset]').forEach(button => {
        button.addEventListener('click', () => {
            setRules(PRESETS[button.dataset.preset] || PRESETS.minimal);
            nameInput.focus();
        });
    });

    document.getElementById('generate').addEventListener('click', () => {
        const rules = selectedNames();
        if (rules.length === 0) {
            alert('至少选择一个规则分类');
            return;
        }
        customResult.innerHTML = '';
        renderResult(customResult, nameInput.value.trim() || '聚合订阅', buildUrl(rules, nameInput.value));
    });

    setRules(PRESETS.streaming);
    quick('streaming');
    quick('download');
})();
</script>
</body>
</html>`;
}
