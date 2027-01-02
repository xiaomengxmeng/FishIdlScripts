// ==UserScript==
// @name         FishIdle 自动切换配装
// @namespace    http://tampermonkey.net/
// @version      1.1.1
// @description  摸鱼放置：按角色为生活行动绑定配装，在线换装时保持当前界面不变。
// @author       drda
// @updateURL    https://raw.githubusercontent.com/xiaomengxmeng/FishIdlScripts/master/FishIdleAutoLoadout.user.js
// @downloadURL  https://raw.githubusercontent.com/xiaomengxmeng/FishIdlScripts/master/FishIdleAutoLoadout.user.js
// @installURL   https://raw.githubusercontent.com/xiaomengxmeng/FishIdlScripts/master/FishIdleAutoLoadout.user.js
// @supportURL   https://github.com/xiaomengxmeng/FishIdlScripts
// @match        https://fishidle.com/*
// @run-at       document-idle
// @sandbox      raw
// @grant        unsafeWindow
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_registerMenuCommand
// ==/UserScript==

(function () {
    'use strict';

    const page = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    const skills = new Map(Object.entries({
        Mining: '采矿', Logging: '伐木', Gathering: '采集', Fishing: '钓鱼',
        Artisan: '工匠', Smithing: '锻造', Tailoring: '裁缝', Cooking: '烹饪',
        Alchemy: '炼金', Enhancement: '强化',
    }));
    const configKey = role => 'skillLoadoutMap.v2.' + role;
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const sameId = (a, b) => a != null && b != null && String(a) === String(b);
    let lastStatus = '等待游戏就绪';
    let dialogRole = null;
    let current = null;
    let busy = false;

    async function withTimeout(promise, ms) {
        let timer;
        try {
            return await Promise.race([promise, new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error('等待游戏响应超时')), ms);
            })]);
        } finally {
            clearTimeout(timer);
        }
    }

    // 使用游戏已加载的 Pinia 实例。仅在路由与当前角色一致时读取该角色的配置。
    function context() {
        const role = page.location.pathname.match(/^\/game\/(\d+)\/?$/)?.[1];
        if (!role) return null;
        const app = page.document.querySelector('#app')?.__vue_app__;
        const stores = app?.config?.globalProperties?.$pinia?._s;
        const game = stores?.get('game');
        if (!sameId(stores?.get('character')?.activeCharacter?.id, role) ||
            !Array.isArray(game?.loadouts) || game.connectionStatus !== 'connected') return null;
        return { role, game, party: stores.get('party') };
    }

    // 仅跟踪当前行动，忽略队列、浏览中的技能页和每次结算的倒计时。
    function activityOf(game) {
        const a = game.currentActivity;
        if (!a || a.guildAid) return null;
        const skill = a.alchemyOperationType ? 'Alchemy' :
            a.craftingProfession || (a.enhancementTargetItemId != null ? 'Enhancement' : a.skillType);
        if (!skills.has(skill)) return null;
        return { skill, key: JSON.stringify([skill, a.startedAt, a.resourceId, a.locationId,
            a.craftingRecipeId, a.alchemyItemId, a.enhancementTargetItemId]) };
    }

    function selectable(game) {
        // 游戏按槽位上限把过期的额外配装标为只读。
        if (!Number.isInteger(game.maxLoadoutSlots) || game.maxLoadoutSlots < 1) return [];
        return game.loadouts.slice(0, game.maxLoadoutSlots).filter(row =>
            row?.id != null && !row.locked && !row.isReadOnly &&
            game.loadouts.filter(other => sameId(other?.id, row.id)).length === 1);
    }

    function blocked({ game, party }) {
        if (game.combatState || party?.isInPartyCombat || party?.combatState ||
            party?.locksPersonalActivities || ['Countdown', 'InCombat'].includes(party?.party?.status))
            return '战斗或组队准备中';
        if (game.activeLoadoutId == null) {
            if (!Array.isArray(game.equippedWeapons) || !Array.isArray(game.equippedArmor))
                return '装备数据未就绪';
            if ([...game.equippedWeapons, ...game.equippedArmor].some(item => item?.itemId != null))
                return '自由搭配中有未保存的装备';
        }
        return '';
    }

    // 使用本页已加载的模块地址及其单例，不硬编码版本号或压缩后的导出名。
    // 只复用游戏的现有连接，不创建连接，也不操作侧栏。
    let manager;
    async function getManager() {
        if (manager?.isConnected) return manager;
        const urls = [
            ...Array.from(page.document.querySelectorAll('link[rel="modulepreload"]'), el => el.href),
            ...page.performance.getEntriesByType('resource').map(entry => entry.name),
        ];
        const url = urls.find(value => {
            const asset = new URL(value, page.location.href);
            return asset.origin === page.location.origin &&
                /^\/assets\/hubManager-[\w-]+\.js$/.test(asset.pathname);
        });
        if (!url) return null;
        const mod = await withTimeout(import(url), 5000);
        manager = Object.values(mod).find(item => typeof item?.applyLoadout === 'function' &&
            typeof item.onLoadoutApplied === 'function' && item.isConnected === true);
        return manager;
    }

    function status(reason) {
        if (lastStatus !== reason) console.info('[自动切换配装]', reason);
        lastStatus = reason;
    }

    // 异步加载或等待游戏回执时，角色、行动、配置均可能已发生变化。
    function stillCurrent(job) {
        const ctx = context();
        if (!ctx || dialogRole || job !== current || ctx.role !== job.role || ctx.game !== job.game ||
            activityOf(ctx.game)?.key !== job.key) return null;
        const id = GM_getValue(configKey(ctx.role), {})?.[job.skill];
        return sameId(id, job.id) ? ctx : null;
    }

    async function apply(job) {
        const hub = await getManager();
        const ctx = stillCurrent(job);
        if (!ctx) return;
        const { game } = ctx;
        const target = selectable(game).find(row => sameId(row.id, job.id));
        const reason = blocked(ctx);
        if (!target || reason) return status(reason || '绑定的配装不可用');
        if (sameId(game.activeLoadoutId, target.id)) {
            job.done = true;
            return status('目标配装已穿戴');
        }
        if (!hub?.isConnected) return status('未找到已连接的游戏配装模块，请检查脚本运行环境');

        // 只发起一次换装。连接异常、超时或拒绝时不连续重发。
        job.sent = true;
        await withTimeout(hub.applyLoadout(target.id), 8000);
        for (let i = 0; i < 20; i++) {
            if (!stillCurrent(job)) return;
            if (sameId(game.activeLoadoutId, target.id)) {
                job.done = true;
                return status(skills.get(job.skill) + ' 已切换到 ' + target.name);
            }
            await sleep(200);
        }
        status('未确认穿戴成功，打开配装配置重新保存可重试');
    }

    async function check() {
        if (busy || dialogRole) return;
        busy = true;
        try {
            const ctx = context();
            const action = ctx && activityOf(ctx.game);
            if (!action) {
                current = null;
                lastStatus = ctx ? '暂无生活行动' : '等待游戏就绪';
                return;
            }
            const { role, game } = ctx;
            if (current?.role !== role || current.game !== game || current.key !== action.key) {
                const id = GM_getValue(configKey(role), {})?.[action.skill];
                current = { ...action, role, game, id, nextCheck: Date.now() + 250 };
                lastStatus = id ? '等待行动确认' : skills.get(action.skill) + ' 未绑定配装';
            }
            const job = current;
            if (!job.id || job.done || job.sent || Date.now() < job.nextCheck) return;
            job.nextCheck = Date.now() + 3000;
            if (sameId(game.activeLoadoutId, job.id)) {
                job.done = true;
                return status('目标配装已穿戴');
            }
            const reason = blocked(ctx);
            if (reason) return status(reason);
            if (!selectable(game).some(row => sameId(row.id, job.id)))
                return status('配装已删除或只读，请检查配装配置');
            await apply(job);
        } catch (error) {
            status('无法完成换装，请检查游戏连接及配装配置');
            console.warn('[自动切换配装]', error);
        } finally {
            busy = false;
        }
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
      #tm-loadout-mask p{max-width:360px;font-size:13px;line-height:1.5;color:#475569;margin:0 0 10px;}
      #tm-loadout-mask small{display:block;color:#64748b;font-size:11px;margin-top:2px;}
      #tm-loadout-mask table{border-collapse:collapse;width:100%;font-size:14px;}
      #tm-loadout-mask th{text-align:left;padding:8px 6px;border-bottom:2px solid #e5e7eb;font-weight:600;color:#555;}
      #tm-loadout-mask td{padding:8px 6px;border-bottom:1px solid #f1f1f1;}
      #tm-loadout-mask select{padding:5px 8px;width:clamp(135px,50vw,240px);border:1px solid #d1d5db;border-radius:6px;font-size:13px;background:#fff;color:#222;cursor:pointer;}
      #tm-loadout-mask .tm-btn-bar{margin-top:18px;display:flex;gap:10px;justify-content:flex-end;}
      #tm-loadout-mask button{padding:7px 18px;border-radius:6px;font-size:14px;cursor:pointer;border:1px solid transparent;}
      #tm-loadout-mask .tm-btn-cancel{background:#f3f4f6;color:#374151;border-color:#e5e7eb;}
      #tm-loadout-mask .tm-btn-cancel:hover{background:#e5e7eb;}
      #tm-loadout-mask .tm-btn-save{background:#2563eb;color:#fff;}
      #tm-loadout-mask button:disabled{opacity:.5;cursor:default;}
      #tm-loadout-mask .tm-btn-save:hover{background:#1d4ed8;}
    `;
        document.head.appendChild(s);
    }

    function showConfig(ctx) {
        if (dialogRole || document.getElementById('tm-loadout-mask')) return;
        ensureStyles();
        const { role, game } = ctx;
        const rows = selectable(game);
        const saved = GM_getValue(configKey(role), null);
        // 1.0 中的 loadout-row-N 仅代表当时的列表顺序，不能当成新版 ID。
        const legacy = saved == null ? GM_getValue('skillLoadoutMap', {}) : {};
        const mask = document.createElement('div');
        mask.id = 'tm-loadout-mask';
        function add(parent, tag, text = '', className = '') {
            const el = document.createElement(tag);
            el.className = className;
            el.textContent = text;
            parent.appendChild(el);
            return el;
        }
        const panel = add(mask, 'div', '', 'tm-panel');
        add(panel, 'h3', '行动配装配置 · 角色 ' + role);
        const hint = add(panel, 'p', '运行状态：' + lastStatus);
        const connection = add(panel, 'p', '正在检查后台换装模块…');
        getManager().then(hub => {
            connection.textContent = hub?.isConnected ? '后台换装已连接 · 保存后检查当前行动' :
                '后台换装未连接，请刷新游戏后重试。';
        }).catch(() => { connection.textContent = '无法加载后台换装模块，请检查油猴脚本运行环境。'; });
        if (Object.values(legacy || {}).some(Boolean))
            add(panel, 'p', '旧版绑定按行号保存，已保留原记录。请按配装名称重新确认。');
        if (!rows.length) add(panel, 'p', '暂无可用配装，请先在游戏内保存配装。');

        const table = add(add(panel, 'div', '', 'tm-table-box'), 'table');
        const head = add(add(table, 'thead'), 'tr');
        add(head, 'th', '行动');
        add(head, 'th', '绑定的配装');
        const body = add(table, 'tbody');
        const inputs = new Map();
        for (const [key, name] of skills) {
            const tr = add(body, 'tr');
            const label = add(tr, 'td', name);
            const select = add(add(tr, 'td'), 'select');
            select.setAttribute('aria-label', name);
            select.dataset.skill = key;
            inputs.set(key, select);
            add(select, 'option', '（不绑定）').value = '';
            for (const row of rows) {
                const duplicate = rows.some(other => other !== row && other.name === row.name);
                const caption = row.name && !duplicate ? row.name : (row.name || '配装') + ' #' + row.id;
                add(select, 'option', caption).value = String(row.id);
            }
            const id = saved?.[key];
            if (id && !rows.some(row => sameId(row.id, id))) {
                const missing = add(select, 'option', '原配装不可用 #' + id);
                missing.value = id;
                missing.disabled = true;
            }
            select.value = id || '';
            if (legacy?.[name]) add(label, 'small', '旧：' + String(legacy[name]).replace(/^loadout-row-/, '#'));
        }

        const buttons = add(panel, 'div', '', 'tm-btn-bar');
        function close() {
            mask.remove();
            dialogRole = null;
        }
        add(buttons, 'button', '取消', 'tm-btn-cancel').onclick = close;
        const save = add(buttons, 'button', '保存', 'tm-btn-save');
        save.disabled = !rows.length;
        save.onclick = () => {
            const latest = context();
            if (latest?.role !== role || latest.game !== game) {
                hint.textContent = '当前角色或连接已变化，请关闭后重新配置。';
                return;
            }
            const map = {};
            for (const [key, input] of inputs) {
                if (!input.value) continue;
                if (!sameId(input.value, saved?.[key]) &&
                    !selectable(latest.game).some(row => sameId(row.id, input.value))) {
                    hint.textContent = '配装列表已变化，请关闭后重新配置。';
                    return;
                }
                map[key] = input.value;
            }
            GM_setValue(configKey(role), map);
            current = null;
            close();
            check();
        };
        mask.onclick = event => { if (event.target === mask) close(); };
        dialogRole = role;
        document.body.appendChild(mask);
    }

    GM_registerMenuCommand('配装配置', async () => {
        for (let i = 0; i < 20; i++) {
            const ctx = context();
            if (ctx && ((ctx.game.maxLoadoutSlots > 0 && ctx.game.loadouts.length) || i === 19))
                return showConfig(ctx);
            await sleep(250);
        }
        alert('未读到当前角色数据，请进入游戏并等待连接完成，再打开配装配置。');
    });

    // 仅检查少量状态，避免监听聊天、背包、进度条等高频 DOM 变化。
    setInterval(check, 350);
    check();
})();
