// ==UserScript==
// @name         Codes To CPH
// @license      Apache License 2.0
// @author       HuoTian
// @copyright    Copyright (c) 2026 HuoTian
// @namespace    https://hydro-cph.local
// @version      6.0.7a
// @description  一键抓取 HydroOJ、Codeforces、AtCoder、洛谷题目并导入 VS Code / Sublime Text 的 CPH-NG
// @match        *://*/p/*
// @match        https://codeforces.com/problemset/problem/*
// @match        https://codeforces.com/contest/*/problem/*
// @match        https://codeforces.com/gym/*/problem/*
// @match        https://atcoder.jp/contests/*/tasks/*
// @match        https://www.luogu.com.cn/problem/*
// @match        https://luogu.com.cn/problem/*
// @grant        GM_xmlhttpRequest
// @connect      127.0.0.1
// @run-at       document-idle
// ==/UserScript==

(() => {
    'use strict';

    const CPH_TARGETS = {
        vscode: { name: 'VS Code', url: 'http://127.0.0.1:27122/' },
        sublime: { name: 'Sublime Text', url: 'http://127.0.0.1:27121/' }
    };

    const SITE = detectSite();

    function detectSite() {
        const host = location.hostname;
        if (host.includes('codeforces.com')) return 'codeforces';
        if (host === 'atcoder.jp') return 'atcoder';
        if (host.endsWith('luogu.com.cn')) return 'luogu';
        return 'hydro';
    }

    function log(message) {
        const el = document.querySelector('#hydro-cph-log');
        if (el) {
            el.textContent += message + '\n';
            el.scrollTop = el.scrollHeight;
        }
        console.log('[Hydro CPH-NG]', message);
    }

    function cleanText(value) {
        return String(value ?? '')
            .replace(/\r/g, '')
            .replace(/\u00a0/g, ' ')
            .replace(/[ \t]+\n/g, '\n')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
    }

    function nodeText(node) {
        if (node.nodeType === 3) return node.nodeValue || '';
        if (node.nodeType !== 1) return '';
        const tag = node.nodeName.toLowerCase();
        if (tag === 'br') return '\n';
        if (tag === 'script' || tag === 'style') return '';
        let text = '';
        for (const child of node.childNodes) text += nodeText(child);
        // Detached nodes (DOMParser documents) have no innerText, so restore
        // line breaks from <br> and block-level elements explicitly.
        if (/^(div|p|li|tr|h[1-6]|section|article|header|footer|blockquote|pre|table)$/.test(tag)) {
            text += '\n';
        }
        return text;
    }

    function textOf(element) {
        if (!element) return '';
        if (typeof element.innerText === 'string' && element.innerText.trim()) {
            return cleanText(element.innerText);
        }
        return cleanText(nodeText(element));
    }

    function preText(pre) {
        if (!pre) return '';
        // Modern Codeforces keeps the exact sample text in data-content while
        // rendering each line as a <div class="test-example-line">.
        const raw = pre.getAttribute?.('data-content');
        if (raw !== null && raw !== undefined && cleanText(raw)) return cleanText(raw);
        return textOf(pre);
    }

    function unique(elements) {
        return [...new Set(elements)];
    }

    function parseConfig(config) {
        if (typeof config === 'string') {
            try { return JSON.parse(config); } catch { return {}; }
        }
        return config || {};
    }

    function findProblemData(obj, depth = 0, seen = new Set()) {
        if (!obj || typeof obj !== 'object' || depth > 12 || seen.has(obj)) return null;
        seen.add(obj);
        if (obj.pdoc && typeof obj.pdoc === 'object') return obj;
        for (const value of Object.values(obj)) {
            if (value && typeof value === 'object') {
                const found = findProblemData(value, depth + 1, seen);
                if (found) return found;
            }
        }
        return null;
    }

    async function getHydroData() {
        try {
            const response = await fetch(location.href, {
                credentials: 'include',
                headers: { Accept: 'application/json' }
            });
            if (!response.ok || !(response.headers.get('content-type') || '').includes('application/json')) return null;
            return await response.json();
        } catch { return null; }
    }

    function getLuoguData() {
        // Luogu embeds all samples, title and limits in this JSON script.
        const script = document.querySelector('script#lentille-context[type="application/json"]');
        if (!script) return null;
        try {
            const ctx = JSON.parse(script.textContent || '');
            return ctx?.data?.problem || null;
        } catch { return null; }
    }

    function getLuoguSamples(problem) {
        const samples = problem?.samples;
        if (!Array.isArray(samples)) return [];
        return samples
            .filter(item => Array.isArray(item) && item.length >= 2)
            .map(item => ({ input: cleanText(item[0]), output: cleanText(item[1]) }))
            .filter(item => item.input || item.output);
    }

    function getHydroStatement(result) {
        const statements = result?.statements || [];
        if (Array.isArray(statements) && statements.length) {
            const preferred = result.activeLang || result.preferredLang || '';
            const statement = statements.find(s => s.lang === preferred && s.content)
                || statements.find(s => s.content) || statements[0];
            if (statement?.content) return statement.content;
        }
        const pdoc = result?.pdoc;
        for (const key of ['content', 'html', 'statement', 'description']) {
            if (typeof pdoc?.[key] === 'string' && pdoc[key].trim()) return pdoc[key];
        }
        return getStatementRoot().innerHTML;
    }

    function getStatementRoot() {
        const selectors = [
            '#problem-content', '.problem-content', '.problem__content',
            '.problem-body', '.problem__body', '.problem-main',
            '.problem-statement', '#task-statement', '.lg-article',
            'article'
        ];
        for (const selector of selectors) {
            const nodes = [...document.querySelectorAll(selector)];
            const found = nodes.find(node => node.querySelectorAll('pre, .sample, .sample-test, .sample-tests').length);
            if (found) return found;
        }
        const mains = [...document.querySelectorAll('main, .main, #main, #pageContent')];
        for (const node of mains) {
            if (/样例|sample|example/i.test(textOf(node)) && node.querySelector('pre')) return node;
        }
        return document.body;
    }

    function pairPres(pres) {
        const result = [];
        for (let i = 0; i + 1 < pres.length; i += 2) {
            const input = preText(pres[i]);
            const output = preText(pres[i + 1]);
            if (input || output) result.push({ input, output });
        }
        return result;
    }

    function isInputPre(pre) {
        const cls = [pre.className, pre.id, pre.parentElement?.className, pre.parentElement?.id]
            .filter(Boolean).join(' ');
        return /\b(input|stdin|sample-input|input-content)\b/i.test(cls)
            || /sample-input/i.test(cls);
    }

    function isOutputPre(pre) {
        const cls = [pre.className, pre.id, pre.parentElement?.className, pre.parentElement?.id]
            .filter(Boolean).join(' ');
        return /\b(output|stdout|sample-output|output-content|answer)\b/i.test(cls)
            || /sample-output/i.test(cls);
    }

    function extractCodeforces(root) {
        const statement = root.querySelector('.problem-statement') || root;
        // Each .sample-test block is exactly one sample; take its <pre> once
        // (overlapping selectors such as ".input pre, .input" would double it).
        const blocks = [...statement.querySelectorAll('.sample-test')];
        const samples = [];
        for (const block of blocks) {
            const input = block.querySelector('.input pre, pre.input');
            const output = block.querySelector('.output pre, pre.output');
            if (input || output) samples.push({ input: preText(input), output: preText(output) });
        }
        if (samples.length) return samples;
        const inputs = unique([...statement.querySelectorAll('.sample-tests .input pre, .sample-tests pre.input')]);
        const outputs = unique([...statement.querySelectorAll('.sample-tests .output pre, .sample-tests pre.output')]);
        if (inputs.length && outputs.length) {
            return Array.from({ length: Math.min(inputs.length, outputs.length) }, (_, i) => ({
                input: preText(inputs[i]), output: preText(outputs[i])
            }));
        }
        return [];
    }

    function extractAtCoder(root) {
        const statement = root.querySelector('#task-statement') || root;
        const languages = [...statement.querySelectorAll('.lang-en, .lang-ja')];
        const scopes = languages.length ? languages : [statement];

        // AtCoder's statement contains more <pre> elements than just samples
        // (for example, explanatory code). Never pair all <pre>s by position:
        // pair only the blocks headed by "Sample Input n" / "Sample Output n".
        const getSamplePre = heading => {
            let node = heading.nextElementSibling;
            while (node && !/^H[1-6]$/.test(node.tagName)) {
                if (node.matches('pre')) return node;
                const nested = node.querySelector && node.querySelector('pre');
                if (nested) return nested;
                node = node.nextElementSibling;
            }
            return null;
        };

        for (const scope of scopes) {
            const inputs = new Map();
            const outputs = new Map();
            let nextInput = 1;
            let nextOutput = 1;
            const headings = [...scope.querySelectorAll('h1,h2,h3,h4,h5,h6')];

            for (const heading of headings) {
                const label = textOf(heading).replace(/[：:]/g, ' ').trim();
                // Allow AtCoder's title to contain visually-hidden text or a
                // copy-control label, rather than requiring an exact string.
                const inputMatch = label.match(/(?:Sample\s+Input|Input\s+Example|入力例)\s*(\d+)?/i);
                const outputMatch = label.match(/(?:Sample\s+Output|Output\s+Example|出力例)\s*(\d+)?/i);
                if (!inputMatch && !outputMatch) continue;
                const pre = getSamplePre(heading);
                if (!pre) continue;
                if (inputMatch) {
                    const id = Number(inputMatch[1]) || nextInput++;
                    inputs.set(id, preText(pre));
                } else {
                    const id = Number(outputMatch[1]) || nextOutput++;
                    outputs.set(id, preText(pre));
                }
            }

            const samples = [...inputs.keys()].sort((a, b) => a - b)
                .filter(id => outputs.has(id))
                .map(id => ({ input: inputs.get(id), output: outputs.get(id) }));
            if (samples.length) return samples;

            // AtCoder assigns its sample blocks IDs such as pre-sample0.
            // This robust fallback deliberately excludes ordinary <pre> blocks
            // used by the statement, constraints, and explanations.
            const markedPres = [...scope.querySelectorAll('pre[id^="pre-sample"], pre[id*="sample-"]')]
                .filter(pre => preText(pre));
            if (markedPres.length >= 2) return pairPres(markedPres);
        }
        return [];
    }

    function extractLabeledSamples(root) {
        const samples = [];
        const headings = [...root.querySelectorAll('h1,h2,h3,h4,h5,h6,strong,b,p,div,span')];
        const usedPres = new Set();
        let pendingInput = null;
        for (const heading of headings) {
            const label = textOf(heading).replace(/复制|copy/gi, '')
                .replace(/[\s:：#0-9]/g, '').toLowerCase();
            const isInput = /^(样例输入|输入样例|输入数据|输入|sampleinput|input)$/.test(label);
            const isOutput = /^(样例输出|输出样例|输出数据|输出|sampleoutput|output)$/.test(label);
            if (!isInput && !isOutput) continue;
            let block = heading.nextElementSibling;
            let pre = block?.matches('pre') ? block : block?.querySelector('pre');
            if (!pre && heading.parentElement) pre = heading.parentElement.querySelector('pre');
            if (!pre || usedPres.has(pre)) continue;
            if (isInput) {
                pendingInput = preText(pre);
                usedPres.add(pre);
            } else if (pendingInput !== null) {
                samples.push({ input: pendingInput, output: preText(pre) });
                usedPres.add(pre);
                pendingInput = null;
            }
        }
        return samples;
    }

    function extractGeneric(root) {
        const pres = [...root.querySelectorAll('pre')].filter(pre => preText(pre));
        if (pres.length < 2) return [];

        // 1) Explicit input/output marked <pre> elements (each node used once).
        const inputs = pres.filter(isInputPre);
        const outputs = pres.filter(isOutputPre);
        if (inputs.length && outputs.length) {
            return Array.from({ length: Math.min(inputs.length, outputs.length) }, (_, i) => ({
                input: preText(inputs[i]), output: preText(outputs[i])
            }));
        }

        // 2) Individual sample blocks, each holding one input and one output.
        const blockSelectors = ['.sample-test', '.sampleTest', '.problem-sample', '.sample'];
        const blocks = unique(blockSelectors.flatMap(selector => [...root.querySelectorAll(selector)]));
        const fromBlocks = [];
        const used = new Set();
        for (const block of blocks) {
            const blockPres = [...block.querySelectorAll('pre')].filter(pre => preText(pre) && !used.has(pre));
            if (blockPres.length < 2) continue;
            const input = blockPres.find(isInputPre) || blockPres[0];
            const output = blockPres.find(isOutputPre) || blockPres[blockPres.indexOf(input) + 1];
            if (!output || output === input) continue;
            fromBlocks.push({ input: preText(input), output: preText(output) });
            blockPres.forEach(pre => used.add(pre));
        }
        if (fromBlocks.length) return fromBlocks;

        // 3) Outermost sample container holding all input/output <pre> blocks.
        const containers = unique(
            ['.sample-tests', '.samples', '.problem-samples', '[class*="sample"]']
                .flatMap(selector => [...root.querySelectorAll(selector)])
        ).filter(container => container.querySelectorAll('pre').length >= 2);
        const outermost = containers.filter(container =>
            !containers.some(other => other !== container && container.contains(other)));
        for (const container of outermost) {
            const containerPres = [...container.querySelectorAll('pre')].filter(pre => preText(pre));
            if (containerPres.length >= 2) return pairPres(containerPres);
        }
        return [];
    }

    function extractSamples(html = '') {
        const roots = [];
        if (html) roots.push(new DOMParser().parseFromString(html, 'text/html'));
        const liveRoot = getStatementRoot();
        if (liveRoot) roots.push(liveRoot);
        for (const root of roots) {
            let samples = [];
            if (SITE === 'codeforces') samples = extractCodeforces(root);
            if (SITE === 'atcoder') samples = extractAtCoder(root);
            if (samples.length) return samples;
            samples = extractGeneric(root);
            if (samples.length) return samples;
            samples = extractLabeledSamples(root);
            if (samples.length) return samples;
        }
        return [];
    }

    function getTitle(result, luogu = null) {
        if (SITE === 'hydro') {
            const title = result?.pdoc?.title || document.querySelector('h1')?.textContent || document.title;
            return cleanText(title).replace(/^#?\s*[^.。\s]+\s*[.。]\s*/, '');
        }
        if (SITE === 'luogu' && luogu?.name) return cleanText(luogu.name);
        const selectors = SITE === 'codeforces'
            ? ['.problem-statement .title', '.title']
            : SITE === 'atcoder'
                ? ['#task-statement h2', '#main-container h2']
                : ['.problem-content h1', '.lg-article h1', 'h1'];
        for (const selector of selectors) {
            const el = document.querySelector(selector);
            if (el && textOf(el)) return textOf(el);
        }
        return document.title.replace(/\s*[-|｜].*$/, '').trim();
    }

    function getLimits(config = {}, luogu = null) {
        let timeLimit = Number(config.timeMax) || 1000;
        let memoryLimit = Number(config.memoryMax) || 512;
        const text = document.body.innerText || '';
        let match;
        if (SITE === 'codeforces') {
            match = text.match(/time limit per test\s*([\d.]+)\s*(second|seconds|sec|ms)/i);
            if (match) timeLimit = Number(match[1]) * (/second|sec/i.test(match[2]) ? 1000 : 1);
            match = text.match(/memory limit per test\s*([\d.]+)\s*(megabyte|megabytes|mb)/i);
            if (match) memoryLimit = Number(match[1]);
        } else if (SITE === 'atcoder') {
            match = text.match(/実行時間制限\s*[:：]?\s*([\d.]+)\s*秒|Time Limit\s*[:：]?\s*([\d.]+)\s*sec/i);
            if (match) timeLimit = Number(match[1] || match[2]) * 1000;
            match = text.match(/メモリ制限\s*[:：]?\s*(\d+)\s*MB|Memory Limit\s*[:：]?\s*(\d+)\s*MB/i);
            if (match) memoryLimit = Number(match[1] || match[2]);
        } else if (SITE === 'luogu' && luogu?.limits) {
            const t = Array.isArray(luogu.limits.time) ? luogu.limits.time[0] : luogu.limits.time;
            const m = Array.isArray(luogu.limits.memory) ? luogu.limits.memory[0] : luogu.limits.memory;
            if (Number(t)) timeLimit = Number(t);
            if (Number(m)) memoryLimit = Math.round(Number(m) / 1024);
        } else {
            match = text.match(/(\d+(?:\.\d+)?)\s*(?:ms|毫秒)/i);
            if (match) timeLimit = Number(match[1]);
            match = text.match(/(\d+(?:\.\d+)?)\s*(?:MiB|MB|M|兆)/i);
            if (match) memoryLimit = Number(match[1]);
        }
        return { timeLimit, memoryLimit };
    }

    function makeBatchId() {
        if (crypto.randomUUID) return crypto.randomUUID();
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
            const r = Math.random() * 16 | 0;
            return (c === 'x' ? r : (r & 3 | 8)).toString(16);
        });
    }

    function postToCPH(problem, target) {
        const endpoint = CPH_TARGETS[target];
        if (!endpoint) return Promise.reject(new Error('未知的 CPH-NG 目标：' + target));
        return new Promise((resolve, reject) => {
            GM_xmlhttpRequest({
                method: 'POST', url: endpoint.url,
                headers: { 'Content-Type': 'application/json' },
                data: JSON.stringify(problem), timeout: 10000,
                onload(response) {
                    if (response.status >= 200 && response.status < 300) resolve(response.responseText);
                    else reject(new Error('HTTP ' + response.status + '：' + (response.responseText || '无错误详情')));
                },
                onerror() { reject(new Error('无法连接本地接收服务，请检查 ' + endpoint.name + ' 插件和端口')); },
                ontimeout() { reject(new Error('连接 CPH-NG 超时')); }
            });
        });
    }

    function getProblemId() {
        const path = location.pathname;
        if (SITE === 'codeforces') {
            const match = path.match(/\/(?:contest|gym)\/(\d+)\/problem\/([A-Za-z0-9]+)/)
                || path.match(/\/problemset\/problem\/(\d+)\/([A-Za-z0-9]+)/);
            return match ? match[1] + match[2] : path;
        }
        if (SITE === 'atcoder') return path.split('/tasks/')[1] || path;
        if (SITE === 'luogu') return path.split('/problem/')[1] || path;
        return path.match(/^\/p\/([^/]+)/)?.[1] || path;
    }

    async function importCurrent(target = 'both') {
        const pid = getProblemId();
        log('正在读取 ' + SITE.toUpperCase() + ' 题目：' + pid);

        let result = null;
        if (SITE === 'hydro') result = findProblemData(await getHydroData());
        const luogu = SITE === 'luogu' ? getLuoguData() : null;
        const config = parseConfig(result?.pdoc?.config);
        const html = SITE === 'hydro' ? getHydroStatement(result) : '';
        const luoguTests = SITE === 'luogu' ? getLuoguSamples(luogu) : [];
        const tests = luoguTests.length ? luoguTests : extractSamples(html);

        if (!tests.length) {
            log('失败：没有提取到样例，取消发送。题面中检测到 ' + getStatementRoot().querySelectorAll('pre').length + ' 个 pre。');
            log('如果该题有样例，请把页面截图或 F12 中样例区域的 HTML 发给我。');
            return;
        }

        const limits = getLimits(config, luogu);
        const problem = {
            name: getTitle(result, luogu),
            group: location.hostname,
            url: location.href,
            interactive: false,
            memoryLimit: limits.memoryLimit,
            timeLimit: limits.timeLimit,
            tests,
            testType: 'single',
            input: { type: 'stdin' },
            output: { type: 'stdout' },
            languages: { java: { mainClass: 'Main', taskClass: 'Main' } },
            batch: { id: makeBatchId(), size: 1 }
        };

        log('题目：' + problem.name);
        log('样例数量：' + tests.length);
        log('时间限制：' + problem.timeLimit + ' ms；内存限制：' + problem.memoryLimit + ' MB');

        const targets = target === 'both' ? ['vscode', 'sublime'] : [target];
        for (const key of targets) {
            const endpoint = CPH_TARGETS[key];
            log('正在发送到 ' + endpoint.name + '：' + endpoint.url);
            try {
                await postToCPH(problem, key);
                log('✓ ' + endpoint.name + ' 已接收题目');
            } catch (error) {
                log('✗ ' + endpoint.name + ' 导入失败：' + error.message);
            }
        }
        log('发送流程结束。');
    }

    const COLLAPSE_KEY = 'hydro-cph-collapse';

    function isCollapsed() {
        try { return localStorage.getItem(COLLAPSE_KEY) === '1'; } catch { return false; }
    }

    function setCollapsed(value) {
        try { localStorage.setItem(COLLAPSE_KEY, value ? '1' : '0'); } catch { /* ignore */ }
    }

    const THEME_KEY = 'hydro-cph-panel-theme';

    function getTheme() {
        try { return localStorage.getItem(THEME_KEY) === 'clear' ? 'clear' : 'glass'; } catch { return 'glass'; }
    }

    function setTheme(value) {
        try { localStorage.setItem(THEME_KEY, value); } catch { /* ignore */ }
    }

    function createUI() {
        if (document.querySelector('#hydro-cph-panel')) return;
        const panel = document.createElement('div');
        panel.id = 'hydro-cph-panel';
        panel.innerHTML = `
            <div class="hydro-cph-body">
                <div class="hydro-cph-header">
                    <span class="hydro-cph-title">${SITE.toUpperCase()} → CPH-NG</span>
                    <div class="hydro-cph-actions">
                        <button id="hydro-cph-theme" class="hydro-cph-handle" title="切换面板风格">◇ 透明</button>
                        <button id="hydro-cph-collapse" class="hydro-cph-handle" title="收起到侧边">收起 ›</button>
                    </div>
                </div>
                <div class="hydro-cph-grid">
                    <button id="hydro-cph-vscode">导入 VS Code</button>
                    <button id="hydro-cph-sublime">导入 Sublime</button>
                </div>
                <button id="hydro-cph-both" class="hydro-cph-primary">同时导入两个编辑器</button>
                <pre id="hydro-cph-log"></pre>
                <div class="hydro-cph-footer">Developed by HuoTian · 2026</div>
            </div>
            <button id="hydro-cph-expand" class="hydro-cph-handle" title="展开面板">‹ CPH</button>`;
        const style = document.createElement('style');
        style.textContent = `
            #hydro-cph-panel{position:fixed;z-index:2147483647;right:18px;bottom:18px;width:300px;padding:14px;box-sizing:border-box;
                font-family:"Segoe UI","PingFang SC",Arial,sans-serif;color:#1c5a7a;
                background:linear-gradient(140deg,rgba(226,246,255,.66),rgba(244,252,255,.48) 45%,rgba(196,232,252,.62));
                backdrop-filter:blur(18px) saturate(180%);-webkit-backdrop-filter:blur(18px) saturate(180%);
                border:1px solid rgba(255,255,255,.80);border-radius:22px;
                box-shadow:0 12px 34px rgba(84,158,204,.22),inset 0 1px 0 rgba(255,255,255,.9);
                transition:right .22s ease,bottom .22s ease,width .22s ease,padding .22s ease,border-radius .22s ease}
            #hydro-cph-panel.collapsed{right:0;bottom:110px;width:34px;padding:0;border-right:0;border-radius:16px 0 0 16px}
            #hydro-cph-panel.collapsed .hydro-cph-body{display:none}
            #hydro-cph-panel:not(.collapsed) #hydro-cph-expand{display:none}
            .hydro-cph-header{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px}
            .hydro-cph-actions{display:flex;align-items:center;gap:5px}
            .hydro-cph-title{font-size:15px;font-weight:700;color:#1c5a7a;
                text-shadow:0 1px 2px rgba(255,255,255,.95)}
            .hydro-cph-grid{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin-bottom:7px}
            #hydro-cph-panel button{width:100%;padding:10px;border:0;border-radius:12px;cursor:pointer;font-weight:700;font-size:12px;
                background:linear-gradient(135deg,#7fd4f5,#4aa8e0);color:#fff;
                box-shadow:0 3px 12px rgba(74,168,224,.30),inset 0 1px 0 rgba(255,255,255,.45);
                transition:transform .12s ease,filter .12s ease}
            #hydro-cph-panel button:hover{filter:brightness(1.06);transform:translateY(-1px)}
            #hydro-cph-vscode{background:linear-gradient(135deg,#89dcf0,#3fb6d4);box-shadow:0 3px 12px rgba(63,182,212,.30),inset 0 1px 0 rgba(255,255,255,.45)}
            #hydro-cph-sublime{background:linear-gradient(135deg,#93e3d2,#4ec6b2);box-shadow:0 3px 12px rgba(78,198,178,.30),inset 0 1px 0 rgba(255,255,255,.45)}
            #hydro-cph-both{background:linear-gradient(135deg,#7ec8f2,#6f9ef2);box-shadow:0 3px 12px rgba(111,158,242,.30),inset 0 1px 0 rgba(255,255,255,.45)}
            #hydro-cph-log{height:150px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0 0;padding:9px;
                background:rgba(255,255,255,.52);border:1px solid rgba(255,255,255,.82);border-radius:13px;
                color:#1b5f7d;font-size:11px;text-shadow:0 1px 2px rgba(255,255,255,.9)}
            .hydro-cph-footer{margin-top:7px;text-align:right;font-size:10px;color:#377295;
                text-shadow:0 1px 2px rgba(255,255,255,.9)}
            #hydro-cph-panel .hydro-cph-handle{width:auto;padding:5px 11px;border-radius:999px;font-size:11px;
                background:rgba(255,255,255,.62);border:1px solid rgba(255,255,255,.8);color:#1c5a7a;
                box-shadow:0 1px 5px rgba(84,158,204,.12);white-space:nowrap}
            #hydro-cph-panel #hydro-cph-expand{width:34px;height:108px;padding:14px 0;border-radius:16px 0 0 16px;
                writing-mode:vertical-rl;letter-spacing:3px;background:linear-gradient(160deg,#8adcf5,#5cb2e8);
                box-shadow:0 5px 18px rgba(92,178,232,.30),inset 0 1px 0 rgba(255,255,255,.5);color:#fff;border-left:1px solid rgba(255,255,255,.8)}
            #hydro-cph-panel #hydro-cph-expand:hover{filter:brightness(1.06)}
            /* 纯透明果味主题（可由标题栏按钮切换） */
            #hydro-cph-panel[data-theme="clear"]{color:#7a2f52;background:transparent;
                backdrop-filter:none;-webkit-backdrop-filter:none;border-color:rgba(255,255,255,.35);
                box-shadow:none}
            #hydro-cph-panel[data-theme="clear"] .hydro-cph-title{color:#7a2f52;text-shadow:0 1px 3px #fff,0 0 8px rgba(255,255,255,.9)}
            #hydro-cph-panel[data-theme="clear"] button{background:linear-gradient(135deg,#f783a8,#ec628d);
                box-shadow:0 3px 10px rgba(236,98,141,.28)}
            #hydro-cph-panel[data-theme="clear"] #hydro-cph-vscode{background:linear-gradient(135deg,#ff9a62,#f27045);box-shadow:0 3px 10px rgba(242,112,69,.28)}
            #hydro-cph-panel[data-theme="clear"] #hydro-cph-sublime{background:linear-gradient(135deg,#62caa0,#35ae84);box-shadow:0 3px 10px rgba(53,174,132,.28)}
            #hydro-cph-panel[data-theme="clear"] #hydro-cph-both{background:linear-gradient(135deg,#f783a8,#f59a68);box-shadow:0 3px 10px rgba(247,131,168,.28)}
            #hydro-cph-panel[data-theme="clear"] #hydro-cph-log{background:rgba(255,255,255,.22);border-color:rgba(255,255,255,.45);
                color:#2c6a4f;text-shadow:0 1px 2px rgba(255,255,255,.85)}
            #hydro-cph-panel[data-theme="clear"] .hydro-cph-footer{color:#7a2f52;text-shadow:0 1px 3px #fff,0 0 8px rgba(255,255,255,.9)}
            #hydro-cph-panel[data-theme="clear"] .hydro-cph-handle{background:rgba(255,255,255,.5);color:#7a2f52;border-color:transparent;box-shadow:none}
            #hydro-cph-panel[data-theme="clear"] #hydro-cph-expand{background:linear-gradient(160deg,#f783a8,#f59a68);
                box-shadow:0 3px 10px rgba(247,131,168,.28);color:#fff;border-left:0}`;
        document.head.appendChild(style);
        document.body.appendChild(panel);
        const toggle = collapsed => {
            panel.classList.toggle('collapsed', collapsed);
            setCollapsed(collapsed);
        };
        const themeBtn = panel.querySelector('#hydro-cph-theme');
        const applyTheme = theme => {
            panel.dataset.theme = theme;
            themeBtn.textContent = theme === 'glass' ? '◇ 透明' : '❄ 玻璃';
            themeBtn.title = theme === 'glass' ? '切换为纯透明面板' : '切换为冰透玻璃面板';
            setTheme(theme);
        };
        themeBtn.addEventListener('click', () => applyTheme(panel.dataset.theme === 'glass' ? 'clear' : 'glass'));
        applyTheme(getTheme());
        panel.querySelector('#hydro-cph-collapse').addEventListener('click', () => toggle(true));
        panel.querySelector('#hydro-cph-expand').addEventListener('click', () => toggle(false));
        panel.querySelector('#hydro-cph-vscode').addEventListener('click', () => importCurrent('vscode'));
        panel.querySelector('#hydro-cph-sublime').addEventListener('click', () => importCurrent('sublime'));
        panel.querySelector('#hydro-cph-both').addEventListener('click', () => importCurrent('both'));
        toggle(isCollapsed());
    }

    const validPage = SITE === 'codeforces'
        ? /\/(?:problemset\/problem|contest|gym)\//.test(location.pathname) && /\/problem\//.test(location.pathname)
        : SITE === 'atcoder'
            ? /\/contests\/[^/]+\/tasks\/[^/]+/.test(location.pathname)
            : SITE === 'luogu'
                ? /\/problem\/[^/]+/.test(location.pathname)
                : /^\/p\/[^/]+/.test(location.pathname);

    if (validPage) createUI();
})();
