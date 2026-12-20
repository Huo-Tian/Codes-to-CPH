// ==UserScript==
// @name         DMY To CPH
// @license Apache License 2.0
// @namespace    https://hydro-cph.local
// @version      5.0.1
// @description  一键抓取 HydroOJ 题目并导入 VS Code / Sublime Text 的 CPH-NG
// @match        https://bs.daimayuan.top/p/*
// @match        https://newoj.daimayuan.top/p/*
// @match        *://*/p/*
// @grant        GM_xmlhttpRequest
// @connect      127.0.0.1
// @run-at       document-idle
// ==/UserScript==

(() => {
    'use strict';

    // VS Code CPH-NG 使用默认端口 27122；Sublime 版单独使用 27121。
    const CPH_TARGETS = {
        vscode: { name: 'VS Code', url: 'http://127.0.0.1:27122/' },
        sublime: { name: 'Sublime Text', url: 'http://127.0.0.1:27121/' }
    };

    function log(msg) {
        const el = document.querySelector('#hydro-cph-log');
        if (el) {
            el.textContent += msg + '\n';
            el.scrollTop = el.scrollHeight;
        }
        console.log('[Hydro CPH-NG]', msg);
    }

    function parseConfig(config) {
        if (typeof config === 'string') {
            try {
                return JSON.parse(config);
            } catch {
                return {};
            }
        }
        return config || {};
    }

    function findProblemData(obj, depth = 0, seen = new Set()) {
        if (!obj || typeof obj !== 'object' || depth > 12 || seen.has(obj)) {
            return null;
        }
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
                headers: { 'Accept': 'application/json' }
            });
            if (!response.ok) return null;

            const type = response.headers.get('content-type') || '';
            if (!type.includes('application/json')) return null;
            return await response.json();
        } catch {
            return null;
        }
    }

    function cleanText(value) {
        return String(value ?? '')
            .replace(/\r/g, '')
            .replace(/\u00a0/g, ' ')
            .replace(/[ \t]+\n/g, '\n')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
    }

    function textOf(el) {
        if (!el) return '';
        return cleanText(el.innerText || el.textContent || '');
    }

    function uniqueElements(elements) {
        return [...new Set(elements)];
    }

    function getStatementRoot() {
        const selectors = [
            '#problem-content',
            '.problem-content',
            '.problem__content',
            '.problem-body',
            '.problem__body',
            '.problem-main',
            '.problem-statement',
            'article'
        ];

        for (const selector of selectors) {
            const nodes = [...document.querySelectorAll(selector)];
            const found = nodes.find(node =>
                node.querySelectorAll('pre, .sample, .sample-test, .sample-tests').length
            );
            if (found) return found;
        }

        const mains = [...document.querySelectorAll('main, .main, #main')];
        for (const node of mains) {
            const text = textOf(node);
            if (/样例|sample/i.test(text) &&
                node.querySelectorAll('pre, .sample, .sample-test, .sample-tests').length) {
                return node;
            }
        }

        return document.body;
    }

    function getStatementHtml(result) {
        const statements = result?.statements || [];
        if (Array.isArray(statements) && statements.length) {
            const preferred = result.activeLang || result.preferredLang || '';
            const statement =
                statements.find(s => s.lang === preferred && s.content) ||
                statements.find(s => s.content) ||
                statements[0];

            if (statement?.content) return statement.content;
        }

        const pdoc = result?.pdoc;
        for (const key of ['content', 'html', 'statement', 'description']) {
            if (typeof pdoc?.[key] === 'string' && pdoc[key].trim()) {
                return pdoc[key];
            }
        }

        return getStatementRoot().innerHTML;
    }

    function extractFromSampleContainers(root) {
        const selectors = [
            '.sample-test', '.sample-tests', '.sample',
            '.sampleTest', '.problem-samples',
            '[class*="sample"]'
        ];

        const containers = uniqueElements(
            selectors.flatMap(selector => [...root.querySelectorAll(selector)])
        );

        const result = [];

        for (const container of containers) {
            const pres = [...container.querySelectorAll('pre')]
                .filter(pre => textOf(pre).length > 0);

            if (pres.length >= 2) {
                for (let i = 0; i + 1 < pres.length; i += 2) {
                    result.push({
                        input: textOf(pres[i]),
                        output: textOf(pres[i + 1])
                    });
                }
                if (result.length) return result;
            }

            const inputs = [
                ...container.querySelectorAll(
                    '.input pre, .sample-input pre, pre.input, .input-content'
                )
            ];

            const outputs = [
                ...container.querySelectorAll(
                    '.output pre, .sample-output pre, pre.output, .output-content'
                )
            ];

            if (inputs.length && outputs.length) {
                const count = Math.min(inputs.length, outputs.length);
                for (let i = 0; i < count; i++) {
                    result.push({
                        input: textOf(inputs[i]),
                        output: textOf(outputs[i])
                    });
                }
                if (result.length) return result;
            }
        }

        return [];
    }

    function extractFromLabeledBlocks(root) {
        const blocks = [...root.querySelectorAll('pre')]
            .filter(pre => textOf(pre).length > 0);

        if (blocks.length < 2) return [];

        const labels = [];
        const walker = document.createTreeWalker(
            root,
            NodeFilter.SHOW_ELEMENT,
            {
                acceptNode(node) {
                    if (!/^(H1|H2|H3|H4|H5|H6|STRONG|B|P|DIV|SPAN|DT|LABEL)$/.test(node.tagName)) {
                        return NodeFilter.FILTER_SKIP;
                    }

                    const text = textOf(node).replace(/\s/g, '').toLowerCase();

                    if (
                        /^(样例输入|输入样例|输入数据|sampleinput|input)$/.test(text) ||
                        /^(样例输出|输出样例|输出数据|sampleoutput|output)$/.test(text)
                    ) {
                        return NodeFilter.FILTER_ACCEPT;
                    }

                    return NodeFilter.FILTER_SKIP;
                }
            }
        );

        let node;
        while ((node = walker.nextNode())) labels.push(node);

        const samples = [];
        let pendingInput = null;

        for (const label of labels) {
            const labelText = textOf(label).replace(/\s/g, '').toLowerCase();
            let pre = null;
            let current = label;

            for (let depth = 0; depth < 6 && current && !pre; depth++) {
                let sibling = current.nextElementSibling;

                for (let step = 0; step < 5 && sibling && !pre; step++) {
                    pre = sibling.matches('pre')
                        ? sibling
                        : sibling.querySelector?.('pre');
                    sibling = sibling.nextElementSibling;
                }

                current = current.parentElement;
            }

            if (!pre) pre = label.parentElement?.querySelector('pre');
            if (!pre) continue;

            const value = textOf(pre);

            if (/输入|sampleinput/.test(labelText)) {
                pendingInput = value;
            } else if (/输出|sampleoutput/.test(labelText) && pendingInput !== null) {
                samples.push({
                    input: pendingInput,
                    output: value
                });
                pendingInput = null;
            }
        }

        if (samples.length) return samples;

        const statementText = textOf(root);

        if (/样例|sample/i.test(statementText)) {
            return blocks.length >= 2
                ? Array.from({ length: Math.floor(blocks.length / 2) }, (_, i) => ({
                    input: textOf(blocks[i * 2]),
                    output: textOf(blocks[i * 2 + 1])
                }))
                : [];
        }

        return [];
    }

    function extractSamples(html) {
        const doc = new DOMParser().parseFromString(html || '', 'text/html');
        const root = doc.body;

        let samples = extractFromSampleContainers(root);
        if (samples.length) return samples;

        samples = extractFromLabeledBlocks(root);
        if (samples.length) return samples;

        const liveRoot = getStatementRoot();

        samples = extractFromSampleContainers(liveRoot);
        if (samples.length) return samples;

        return extractFromLabeledBlocks(liveRoot);
    }

    function makeBatchId() {
        if (crypto.randomUUID) return crypto.randomUUID();

        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
            const r = Math.random() * 16 | 0;
            const v = c === 'x' ? r : (r & 3 | 8);
            return v.toString(16);
        });
    }

    function postToCPH(problem, target) {
        const endpoint = CPH_TARGETS[target];
        if (!endpoint) return Promise.reject(new Error('未知的 CPH-NG 目标：' + target));

        return new Promise((resolve, reject) => {
            GM_xmlhttpRequest({
                method: 'POST',
                url: endpoint.url,
                headers: {
                    'Content-Type': 'application/json'
                },
                data: JSON.stringify(problem),
                timeout: 10000,

                onload(response) {
                    if (response.status >= 200 && response.status < 300) {
                        resolve(response.responseText);
                    } else {
                        reject(new Error(
                            'HTTP ' + response.status + '：' +
                            (response.responseText || '无错误详情')
                        ));
                    }
                },

                onerror() {
                    reject(new Error(
                        '无法连接本地接收服务，请检查 ' + endpoint.name + ' 插件是否启动及端口设置'
                    ));
                },

                ontimeout() {
                    reject(new Error('连接 CPH-NG 超时'));
                }
            });
        });
    }

    async function importCurrent(target = 'both') {
        const pid = location.pathname.match(/^\/p\/([^/]+)/)?.[1];

        if (!pid) {
            log('错误：当前不是题目详情页');
            return;
        }

        log('正在读取题目：' + pid);

        const json = await getHydroData();
        const result = findProblemData(json);
        const pdoc = result?.pdoc;
        const config = parseConfig(pdoc?.config);

        let title =
            pdoc?.title ||
            document.querySelector('h1')?.textContent?.trim() ||
            document.title;

        title = title.replace(/^#?\s*[^.。\s]+\s*[.。]\s*/, '').trim();

        const html = getStatementHtml(result);
        const tests = extractSamples(html);

        if (!tests.length) {
            log('仍未识别到样例。页面题面中的 pre 数量：' +
                getStatementRoot().querySelectorAll('pre').length);
            log('请按 F12 → Elements 检查样例输入/输出所在的 HTML。');
            log('失败：没有提取到样例，取消发送');
            return;
        }

        const pageText = document.body.innerText;

        let timeLimit = Number(config.timeMax) || 1000;
        let memoryLimit = Number(config.memoryMax) || 512;

        const timeMatch = pageText.match(/(\d+(?:\.\d+)?)\s*ms/i);
        const memoryMatch = pageText.match(/(\d+(?:\.\d+)?)\s*MiB/i);

        if (!config.timeMax && timeMatch) {
            timeLimit = Number(timeMatch[1]);
        }

        if (!config.memoryMax && memoryMatch) {
            memoryLimit = Number(memoryMatch[1]);
        }

        const problem = {
            name: title,
            group: location.hostname,
            url: location.href,
            interactive: false,

            memoryLimit,
            timeLimit,

            tests,

            testType: 'single',

            input: {
                type: 'stdin'
            },

            output: {
                type: 'stdout'
            },

            languages: {
                java: {
                    mainClass: 'Main',
                    taskClass: 'Main'
                }
            },

            batch: {
                id: makeBatchId(),
                size: 1
            }
        };

        log('题目：' + problem.name);
        log('样例数量：' + tests.length);
        log('时间限制：' + timeLimit + ' ms');
        log('内存限制：' + memoryLimit + ' MB');

        const targets = target === 'both'
            ? ['vscode', 'sublime']
            : [target];

        for (const key of targets) {
            const endpoint = CPH_TARGETS[key];

            log('正在发送到 ' + endpoint.name + '：' + endpoint.url);

            try {
                await postToCPH(problem, key);
                log('✓ ' + endpoint.name + ' 已接收题目');
            } catch (e) {
                log('✗ ' + endpoint.name + ' 导入失败：' + e.message);
            }
        }

        log('发送流程结束。请分别检查对应编辑器的项目窗口。');
    }

    function createUI() {
        if (document.querySelector('#hydro-cph-panel')) return;

        const panel = document.createElement('div');
        panel.id = 'hydro-cph-panel';

        panel.innerHTML = `
            <div style="font-size:16px;font-weight:bold;margin-bottom:10px">
                HydroOJ → CPH-NG（双编辑器）
            </div>

            <div style="display:grid;grid-template-columns:1fr 1fr;gap:7px;margin-bottom:7px">
                <button id="hydro-cph-vscode">导入 VS Code</button>
                <button id="hydro-cph-sublime">导入 Sublime</button>
            </div>

            <button id="hydro-cph-both" style="width:100%;margin-bottom:8px;background:#27834a">
                同时导入两个编辑器
            </button>

            <pre id="hydro-cph-log"></pre>
        `;

        panel.style.cssText = `
            position:fixed;
            z-index:2147483647;
            right:18px;
            bottom:18px;
            width:300px;
            background:#20242b;
            color:white;
            border:1px solid #555;
            border-radius:10px;
            padding:14px;
            box-shadow:0 5px 20px #0008;
            font-family:Arial,sans-serif;
        `;

        const style = document.createElement('style');

        style.textContent = `
            #hydro-cph-panel button {
                width:100%;
                padding:11px;
                border:0;
                border-radius:6px;
                background:#2685d8;
                color:white;
                cursor:pointer;
                font-weight:bold;
            }

            #hydro-cph-panel button:hover {
                background:#4099e7;
            }

            #hydro-cph-log {
                height:160px;
                overflow:auto;
                white-space:pre-wrap;
                overflow-wrap:anywhere;
                background:#111;
                color:#8fe4a0;
                padding:8px;
                border-radius:5px;
                font-size:11px;
            }
        `;

        document.head.appendChild(style);
        document.body.appendChild(panel);

        panel.querySelector('#hydro-cph-vscode')
            .addEventListener('click', () => importCurrent('vscode'));

        panel.querySelector('#hydro-cph-sublime')
            .addEventListener('click', () => importCurrent('sublime'));

        panel.querySelector('#hydro-cph-both')
            .addEventListener('click', () => importCurrent('both'));
    }

    if (/^\/p\/[^/]+/.test(location.pathname)) {
        createUI();
    }
})();