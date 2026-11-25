// ==UserScript==
// @name         自动切换配装
// @namespace    http://tampermonkey.net/
// @version      1.0
// @description  摸鱼放置给行动绑定对应的配装，切换行动时自动切换到对应的配装（此脚本离线失效）
// @author       drda
// @match        https://fishidle.com/*
// @run-at       document-idle
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_registerMenuCommand
// ==/UserScript==

(function () {
    'use strict';

    /* ==================== 配置 ==================== */
    const CONFIG = {
        loadoutSelector: '.loadout-row',
        loadoutIdPrefix: 'loadout-row-',
        loadoutNameSelector: '.loadout-name',
        activeClass: 'active',
        lockedClass: 'locked',
    };

    const SKILL_CONFIG = {
        nameSelector: '.sk-name',
        badgeSelector: '.act-skill-badge',
        nameIdPrefix: 'sk-name-',
        badgeIdPrefix: 'act-skill-badge-',
        exactMatch: false,
    };

    const STORAGE_KEY = 'skillLoadoutMap';

    /* ==================== 运行时数据 ==================== */
    let skillNames = [];
    let skillMap = new Map();        // 行动名 → sk-name-id
    let skillToLoadout = new Map();  // 配装名 → loadout-row-id
    let loadoutMap = new Map();      // loadout-row-id → 元素
    let configCache = {};
    let dialogAttempted = false;
    let pipelineReady = false;

    /* ==================== 存储 ==================== */
    function hasConfig() {
        return GM_getValue(STORAGE_KEY, null) !== null;
    }
    function loadConfig() {
        configCache = GM_getValue(STORAGE_KEY, {}) || {};
        return configCache;
    }
    function saveConfig(map) {
        GM_setValue(STORAGE_KEY, map);
        configCache = map;
    }

    /* ==================== 工具 ==================== */
    function normalizeText(s) {
        return (s || '').replace(/\s+/g, ' ').trim();
    }

    function triggerClick(el) {
        if (!el) return;
        if (el.disabled) el.disabled = false;
        el.click();
    }

    function waitFor(fn, timeout = 15000, interval = 200) {
        return new Promise(resolve => {
            const start = Date.now();
            const check = () => {
                if (fn()) return resolve(true);
                if (Date.now() - start >= timeout) return resolve(false);
                setTimeout(check, interval);
            };
            check();
        });
    }

    function debounce(fn, wait) {
        let t = 0;
        return function (...args) {
            clearTimeout(t);
            t = setTimeout(() => fn.apply(this, args), wait);
        };
    }

    /* ==================== Step 1: 检查 + 分配 Loadout ID ==================== */
    function step1_ensureLoadouts() {
        const buttons = document.querySelectorAll(CONFIG.loadoutSelector);
        if (!buttons.length) return false;
        loadoutMap.clear();
        buttons.forEach((btn, i) => {
            if (!btn.id || !btn.id.startsWith(CONFIG.loadoutIdPrefix)) {
                btn.id = `${CONFIG.loadoutIdPrefix}${i + 1}`;
            }
            loadoutMap.set(btn.id, btn);
        });
        return true;
    }

    /* ==================== Step 2: 检查 skillNames ==================== */
    function step2_checkSkillNames() {
        const nodes = document.querySelectorAll(SKILL_CONFIG.nameSelector);
        const raw = [];
        nodes.forEach((el, i) => {
            const name = normalizeText(el.textContent);
            if (!name) return;
            const id = `${SKILL_CONFIG.nameIdPrefix}${i + 1}`;
            if (!el.id || !el.id.startsWith(SKILL_CONFIG.nameIdPrefix)) el.id = id;
            raw.push({ name, id });
        });

        // 截断：去掉第一个元素 + "战斗区域"及其之后
        let trimmed = raw.slice(1);
        const stopIdx = trimmed.findIndex(item => item.name === '战斗区域');
        if (stopIdx !== -1) trimmed = trimmed.slice(0, stopIdx);

        skillNames = [];
        skillMap.clear();
        trimmed.forEach(({ name, id }) => {
            skillNames.push(name);
            if (!skillMap.has(name)) skillMap.set(name, id);
        });
        return skillNames.length > 0;
    }

    /* ==================== Step 3: 按配置绑定 ==================== */
    function step3_bindLoadouts() {
        skillToLoadout.clear();
        const cfg = configCache || {};
        skillNames.forEach(skill => {
            let bound = cfg[skill] || '';
            if (bound && !loadoutMap.has(bound)) bound = '';
            skillToLoadout.set(skill, bound);
        });
        return true;
    }

    /* ==================== Step 4: 检测命中 ==================== */
    function extractBadgeSources(badge) {
        const sources = [];
        const text = normalizeText(badge.textContent);
        if (text) sources.push(text);
        badge.querySelectorAll('img').forEach(img => {
            const alt = normalizeText(img.alt);
            if (alt) sources.push(alt);
            const m = (img.getAttribute('src') || '').match(/\/([^\/]+?)(?:-[A-Za-z0-9]+)?\.\w+$/);
            if (m && m[1]) sources.push(m[1]);
        });
        return [...new Set(sources)];
    }

    function matchSkill(sources) {
        for (const src of sources) {
            for (const name of skillNames) {
                const hit = SKILL_CONFIG.exactMatch ? src === name : src.includes(name);
                if (hit) return { name, source: src };
            }
        }
        return null;
    }

    function step4_detectBadges() {
        const badges = document.querySelectorAll(SKILL_CONFIG.badgeSelector);
        const hits = [];
        badges.forEach(badge => {
            if (!badge.id) {
                const idx = Array.from(document.querySelectorAll(SKILL_CONFIG.badgeSelector)).indexOf(badge);
                badge.id = `${SKILL_CONFIG.badgeIdPrefix}${idx + 1}`;
            }
            const sources = extractBadgeSources(badge);
            const fp = sources.join('|');
            if (badge.dataset.lastFp === fp) return;
            badge.dataset.lastFp = fp;

            const matched = matchSkill(sources);
            if (matched) {
                hits.push({
                    badgeId: badge.id,
                    skillName: matched.name,
                    skillId: skillMap.get(matched.name),
                    loadoutId: skillToLoadout.get(matched.name) || '',
                });
            }
        });
        return hits;
    }

    /* ==================== Step 5: 点击 ==================== */
    function step5_clickLoadouts(hits) {
        const clicked = new Set();
        hits.forEach(hit => {
            const { loadoutId } = hit;
            if (!loadoutId) return;
            if (clicked.has(loadoutId)) return;
            const el = document.getElementById(loadoutId);
            if (!el) return;
            if (el.classList.contains(CONFIG.lockedClass)) return;
            if (el.classList.contains(CONFIG.activeClass)) return;
            triggerClick(el);
            clicked.add(loadoutId);
        });
    }

    /* ==================== 主流程 ==================== */
    async function runPipeline(opts = {}) {
        if (!step1_ensureLoadouts()) { pipelineReady = false; return false; }
        if (!step2_checkSkillNames()) { pipelineReady = false; return false; }

        // Step 2 之后检查配置
        if (!hasConfig() && !dialogAttempted && !opts.skipDialog) {
            dialogAttempted = true;
            await openConfigDialog();
        }
        loadConfig();

        step3_bindLoadouts();
        const hits = step4_detectBadges();
        if (hits.length) step5_clickLoadouts(hits);
        pipelineReady = true;
        return true;
    }

    /* ==================== 配置窗口 ==================== */
    function ensureStyles() {
        if (document.getElementById('tm-loadout-style')) return;
        const s = document.createElement('style');
        s.id = 'tm-loadout-style';
        s.textContent = `
      #tm-loadout-mask{position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:2147483647;display:flex;align-items:center;justify-content:center;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;}
      #tm-loadout-mask .tm-panel{background:#fff;color:#222;border-radius:10px;padding:20px 24px;box-shadow:0 12px 40px rgba(0,0,0,.35);}
      #tm-loadout-mask .tm-table-box{max-width:80vw;max-height:60vh;overflow:auto;}
      #tm-loadout-mask h3{margin:0 0 16px;font-size:16px;font-weight:600;color:#111;}
      #tm-loadout-mask table{border-collapse:collapse;width:100%;font-size:14px;}
      #tm-loadout-mask th{text-align:left;padding:8px 6px;border-bottom:2px solid #e5e7eb;font-weight:600;color:#555;}
      #tm-loadout-mask td{padding:8px 6px;border-bottom:1px solid #f1f1f1;}
      #tm-loadout-mask select{padding:5px 8px;min-width:220px;border:1px solid #d1d5db;border-radius:6px;font-size:13px;background:#fff;color:#222;cursor:pointer;}
      #tm-loadout-mask .tm-btn-bar{margin-top:18px;display:flex;gap:10px;justify-content:flex-end;}
      #tm-loadout-mask button{padding:7px 18px;border-radius:6px;font-size:14px;cursor:pointer;border:1px solid transparent;}
      #tm-loadout-mask .tm-btn-cancel{background:#f3f4f6;color:#374151;border-color:#e5e7eb;}
      #tm-loadout-mask .tm-btn-cancel:hover{background:#e5e7eb;}
      #tm-loadout-mask .tm-btn-save{background:#2563eb;color:#fff;}
      #tm-loadout-mask .tm-btn-save:hover{background:#1d4ed8;}
    `;
        document.head.appendChild(s);
    }



function openConfigDialog() {
    return new Promise(resolve => {
        if (document.getElementById('tm-loadout-mask')) return resolve();
        ensureStyles();

        const loadouts = Array.from(loadoutMap.entries()).map(([id, el]) => ({
            id,
            name: normalizeText(el.querySelector(CONFIG.loadoutNameSelector)?.textContent),
        }));

        const current = loadConfig();

        const mask = document.createElement('div');
        mask.id = 'tm-loadout-mask';

        const panel = document.createElement('div');
        panel.className = 'tm-panel';

        const title = document.createElement('h3');
        title.textContent = '行动配装配置';
        panel.appendChild(title);

        const tableBox = document.createElement('div');
        tableBox.className = 'tm-table-box';
        panel.appendChild(tableBox);


        const table = document.createElement('table');
        const thead = document.createElement('thead');
        thead.innerHTML = '<tr><th>行动</th><th>绑定的配装</th></tr>';
        table.appendChild(thead);

        const tbody = document.createElement('tbody');
        skillNames.forEach(skill => {
            const tr = document.createElement('tr');
            const td1 = document.createElement('td');
            td1.textContent = skill;
            const td2 = document.createElement('td');

            const sel = document.createElement('select');
            sel.dataset.skill = skill;

            const optEmpty = document.createElement('option');
            optEmpty.value = '';
            optEmpty.textContent = '（不绑定）';
            sel.appendChild(optEmpty);

            loadouts.forEach(lo => {
                const opt = document.createElement('option');
                opt.value = lo.id;
                opt.textContent = lo.name ? `${lo.name}` : lo.id;
                sel.appendChild(opt);
            });

            sel.value = current[skill] || '';
            td2.appendChild(sel);
            tr.appendChild(td1);
            tr.appendChild(td2);
            tbody.appendChild(tr);
        });
        table.appendChild(tbody);
        tableBox.appendChild(table);

        const btnBar = document.createElement('div');
        btnBar.className = 'tm-btn-bar';

        const btnCancel = document.createElement('button');
        btnCancel.className = 'tm-btn-cancel';
        btnCancel.textContent = '取消';
        btnCancel.onclick = () => {
            mask.remove();
            resolve();
        };

        const btnSave = document.createElement('button');
        btnSave.className = 'tm-btn-save';
        btnSave.textContent = '保存';
        btnSave.onclick = () => {
            const map = {};
            panel.querySelectorAll('select[data-skill]').forEach(s => {
                map[s.dataset.skill] = s.value || '';
            });
            saveConfig(map);
            mask.remove();
            resolve();
        };

        btnBar.appendChild(btnCancel);
        btnBar.appendChild(btnSave);
        panel.appendChild(btnBar);

        mask.appendChild(panel);
        // 点击遮罩（非 panel 内部）关闭
        mask.addEventListener('click', (e) => {
            if (e.target === mask) {
                mask.remove();
                resolve();
            }
        });
        document.body.appendChild(mask);
    });
}



/* ==================== 动态监听 ==================== */
function observeStructure() {
    const rerun = debounce(async () => {
        if (!document.querySelector(CONFIG.loadoutSelector)) return;
        await runPipeline({ skipDialog: true });
    }, 400);
    new MutationObserver(rerun).observe(document.body, { childList: true, subtree: true });
}

function observeBadges() {
    const rerun = debounce(() => {
        if (!pipelineReady) return;
        const hits = step4_detectBadges();
        if (hits.length) step5_clickLoadouts(hits);
    }, 300);

    new MutationObserver((mutations) => {
        for (const m of mutations) {
            let has = false;
            m.addedNodes.forEach(node => {
                if (node.nodeType !== 1) return;
                if (node.matches?.(SKILL_CONFIG.badgeSelector)) has = true;
                if (node.querySelector?.(SKILL_CONFIG.badgeSelector)) has = true;
            });
            if (m.type === 'attributes' || m.type === 'characterData') {
                const t = m.target.nodeType === 1 ? m.target : m.target.parentElement;
                if (t?.matches?.(SKILL_CONFIG.badgeSelector)) has = true;
            }
            if (has) { rerun(); return; }
        }
    }).observe(document.body, {
        childList: true, subtree: true,
        attributes: true, characterData: true,
    });
}

/* ==================== 菜单：配装配置 ==================== */
GM_registerMenuCommand('配装配置', async () => {
    if (!step1_ensureLoadouts()) {
        alert('未找到 Loadout，请确保页面已加载装备列表');
        return;
    }
    if (!step2_checkSkillNames()) {
        alert('未找到行动列表');
        return;
    }
    // 清空 badge 指纹，保存后重新检测
    document.querySelectorAll(SKILL_CONFIG.badgeSelector).forEach(b => delete b.dataset.lastFp);

    await openConfigDialog();

    loadConfig();
    step3_bindLoadouts();
    const hits = step4_detectBadges();
    if (hits.length) step5_clickLoadouts(hits);
});

/* ==================== 启动 ==================== */
async function init() {
    await waitFor(() => document.querySelector(CONFIG.loadoutSelector), 15000);
    await runPipeline();
    observeStructure();
    observeBadges();
    console.log('%c[油猴] 自动切换配装脚本已就绪 | 手动重跑: __pipeline.run()', 'color:#09f');
}

/* ==================== 调试入口 ==================== */
window.__pipeline = {
    run: () => runPipeline({ skipDialog: true }),
    config: () => loadConfig(),
    dialog: () => openConfigDialog(),
    bind: (skill, id) => {
        const m = loadConfig();
        m[skill] = id;
        saveConfig(m);
    },
};

init();
})();