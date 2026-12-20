// ==UserScript==
// @name         DMY To CPH
// @license      Apache License 2.0
// @author       HuoTian
// @copyright    Copyright (c) 2026 HuoTian
// @namespace    https://hydro-cph.local
// @version      6.0.2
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

    function textOf(element) {
        return element ? cleanText(element.innerText || element.textContent || '') : '';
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
            const input = textOf(pres[i]);
            const output = textOf(pres[i + 1]);
            if (input || output) result.push({ input, output });
        }
        return result;
    }

    function extractCodeforces(root) {
        const statement = root.querySelector('.problem-statement') || root;
        const containers = [...statement.querySelectorAll('.sample-tests')];
        for (const container of containers) {
            const inputs = [...container.querySelectorAll('.input pre, .input .title + pre, .input')]
                .map(el => el.matches('pre') ? el : el.querySelector('pre'))
                .filter(Boolean);
            const outputs = [...container.querySelectorAll('.output pre, .output .title + pre, .output')]
                .map(el => el.matches('pre') ? el : el.querySelector('pre'))
                .filter(Boolean);
            if (inputs.length && outputs.length) {
                return Array.from({ length: Math.min(inputs.length, outputs.length) }, (_, i) => ({
                    input: textOf(inputs[i]), output: textOf(outputs[i])
                }));
            }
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
                    inputs.set(id, textOf(pre));
                } else {
                    const id = Number(outputMatch[1]) || nextOutput++;
                    outputs.set(id, textOf(pre));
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
                .filter(pre => textOf(pre));
            if (markedPres.length >= 2) return pairPres(markedPres);
        }
        return [];
    }

    function extractLabeledSamples(root) {
        const samples = [];
        const headings = [...root.querySelectorAll('h1,h2,h3,h4,h5,h6,strong,b,p,div,span')];
        let pendingInput = null;
        for (const heading of headings) {
            const label = textOf(heading).replace(/[\s:：#0-9]/g, '').toLowerCase();
            const isInput = /^(样例输入|输入样例|sampleinput|input)$/.test(label);
            const isOutput = /^(样例输出|输出样例|sampleoutput|output)$/.test(label);
            if (!isInput && !isOutput) continue;
            let block = heading.nextElementSibling;
            let pre = block?.matches('pre') ? block : block?.querySelector('pre');
            if (!pre && heading.parentElement) pre = heading.parentElement.querySelector('pre');
            if (!pre) continue;
            if (isInput) pendingInput = textOf(pre);
            else if (pendingInput !== null) {
                samples.push({ input: pendingInput, output: textOf(pre) });
                pendingInput = null;
            }
        }
        return samples;
    }

    function extractGeneric(root) {
        const selectors = [
            '.sample-test', '.sample-tests', '.sample', '.sampleTest',
            '.problem-samples', '[class*="sample"]'
        ];
        const containers = unique(selectors.flatMap(selector => [...root.querySelectorAll(selector)]));
        for (const container of containers) {
            const pres = [...container.querySelectorAll('pre')].filter(pre => textOf(pre));
            if (pres.length >= 2) return pairPres(pres);
            const inputs = [...container.querySelectorAll('.input pre, .sample-input pre, pre.input, .input-content')];
            const outputs = [...container.querySelectorAll('.output pre, .sample-output pre, pre.output, .output-content')];
            if (inputs.length && outputs.length) {
                return Array.from({ length: Math.min(inputs.length, outputs.length) }, (_, i) => ({
                    input: textOf(inputs[i]), output: textOf(outputs[i])
                }));
            }
        }
        return [];
    }

    function extractSamples(html = '') {
        const doc = new DOMParser().parseFromString(html || '<html><body></body></html>', 'text/html');
        const roots = [doc, getStatementRoot()];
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

    function getTitle(result) {
        if (SITE === 'hydro') {
            const title = result?.pdoc?.title || document.querySelector('h1')?.textContent || document.title;
            return cleanText(title).replace(/^#?\s*[^.。\s]+\s*[.。]\s*/, '');
        }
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

    function getLimits(config = {}) {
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
        const config = parseConfig(result?.pdoc?.config);
        const html = SITE === 'hydro' ? getHydroStatement(result) : getStatementRoot().innerHTML;
        const tests = extractSamples(html);

        if (!tests.length) {
            log('失败：没有提取到样例，取消发送。题面中检测到 ' + getStatementRoot().querySelectorAll('pre').length + ' 个 pre。');
            log('如果该题有样例，请把页面截图或 F12 中样例区域的 HTML 发给我。');
            return;
        }

        const limits = getLimits(config);
        const problem = {
            name: getTitle(result),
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

    function createUI() {
        if (document.querySelector('#hydro-cph-panel')) return;
        const panel = document.createElement('div');
        panel.id = 'hydro-cph-panel';
        panel.innerHTML = `
            <div style="font-size:16px;font-weight:bold;margin-bottom:10px">${SITE.toUpperCase()} → CPH-NG</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:7px;margin-bottom:7px">
                <button id="hydro-cph-vscode">导入 VS Code</button>
                <button id="hydro-cph-sublime">导入 Sublime</button>
            </div>
            <button id="hydro-cph-both" style="width:100%;margin-bottom:8px;background:#27834a">同时导入两个编辑器</button>
            <pre id="hydro-cph-log"></pre>
            <div style="margin-top:8px;text-align:right;font-size:10px;color:#9aa3ad">Developed by HuoTian · 2026</div>`;
        panel.style.cssText = 'position:fixed;z-index:2147483647;right:18px;bottom:18px;width:300px;background:#20242b;color:white;border:1px solid #555;border-radius:10px;padding:14px;box-shadow:0 5px 20px #0008;font-family:Arial,sans-serif;';
        const style = document.createElement('style');
        style.textContent = `
            #hydro-cph-panel button{width:100%;padding:11px;border:0;border-radius:6px;background:#2685d8;color:white;cursor:pointer;font-weight:bold}
            #hydro-cph-panel button:hover{background:#4099e7}
            #hydro-cph-log{height:160px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;background:#111;color:#8fe4a0;padding:8px;border-radius:5px;font-size:11px}`;
        document.head.appendChild(style);
        document.body.appendChild(panel);
        panel.querySelector('#hydro-cph-vscode').addEventListener('click', () => importCurrent('vscode'));
        panel.querySelector('#hydro-cph-sublime').addEventListener('click', () => importCurrent('sublime'));
        panel.querySelector('#hydro-cph-both').addEventListener('click', () => importCurrent('both'));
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
