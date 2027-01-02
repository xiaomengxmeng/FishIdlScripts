// node .loadout-test.js  (Chrome/Edge，或用 CHROME_PATH 指定 Chromium)
// 本地模拟 Fish Idle 的页面、Pinia 数据与 ES 模块；不读浏览器个人资料，不连接游戏。
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const assert = require('node:assert/strict');
const { test } = require('node:test');

function setup() {
    const game = {
        currentActivity: { skillType: 'Gathering', startedAt: 1 },
        activityQueue: [{ skillType: 'Fishing' }],
        maxLoadoutSlots: 2, activeLoadoutId: null, connectionStatus: 'connected',
        loadouts: [{ id: 81, name: '制作装' }, { id: 50, name: '采集装', isCombatDefault: true },
            { id: 96, name: '只读' }],
        equippedArmor: [], equippedWeapons: [], combatState: null,
    };
    const character = { activeCharacter: { id: 7 } };
    const party = {};
    const stores = new Map(Object.entries({ game, character, party }));
    document.getElementById('app').__vue_app__ = { config: { globalProperties: { $pinia: { _s: stores } } } };
    const storage = window !== parent ? parent.storage :
        new Map([['skillLoadoutMap', { '采集': 'loadout-row-1' }]]);
    const commands = new Map();
    // 让脚本的轮询由每个用例推进，真实的 import() 和 DOM 事件由浏览器执行。
    let clock = 1000;
    Object.assign(window, {
        game, party, character, storage, commands, calls: [], logs: [],
        advance: () => { clock += 4000; return window.check(); },
        setInterval: fn => { window.check = fn; },
        GM_getValue: (key, fallback) => storage.get(key) ?? fallback,
        GM_setValue: (key, value) => storage.set(key, value),
        GM_registerMenuCommand: (key, cb) => commands.set(key, cb),
        alert: s => { throw new Error(s); },
    });
    Date.now = () => clock;
    console.info = (...args) => logs.push(args.join(' '));
}

async function suite() {
    const output = document.getElementById('result');
    let count = 0;
    function expect(value, note) {
        if (!value) throw Error(note);
        count++;
    }
    const get = sel => document.querySelector(sel);
    const menu = () => commands.get('配装配置')();
    const id = 'skillLoadoutMap.v2.7';
    const callsAre = (...values) => expect(JSON.stringify(calls) === JSON.stringify(values),
        '期望调用 ' + values + '，实际 ' + calls);
    try {
        await advance();
        callsAre();
        await menu();
        await import('/assets/hubManager-test-r2.js');
        await new Promise(resolve => setTimeout(resolve, 1));
        expect(get('#tm-loadout-mask').textContent.includes('后台换装已连接'), '配置窗口检查连接');
        expect(document.querySelectorAll('select').length === 10, '行动列表');
        expect(get('small').textContent.includes('#1'), '展示旧行号');
        const gather = get('[data-skill=Gathering]');
        expect(gather.value === '' && gather.options.length === 3, '不猜旧行号，过滤过期槽位');
        expect(gather.options[2].textContent === '采集装', '读取配装名');
        gather.value = '50';
        get('[data-skill=Fishing]').value = '81';
        get('[data-skill=Alchemy]').value = '50';
        get('[data-skill=Smithing]').value = '81';
        get('.tm-btn-save').click();
        expect(!get('#tm-loadout-mask'), '关闭配置');
        expect(storage.get(id).Gathering === '50', '保存稳定 ID');
        expect(storage.get('skillLoadoutMap')['采集'] === 'loadout-row-1', '保留旧记录');
        // 初次进入时既没有装备标签页，也没有配装按钮。
        const input = get('input');
        const sidebar = get('aside');
        input.focus();
        input.value = '未发送的消息';
        window.scrollTo(0, 120);
        const initialY = window.scrollY;
        let modified = false;
        const observer = new MutationObserver(() => { modified = true; });
        observer.observe(document.body, { subtree: true, attributes: true, childList: true });
        await advance();
        await advance();
        callsAre(50);
        expect(!modified && game.activeLoadoutId === 50, '侧栏从未打开也能换装，不更改 DOM');
        expect(initialY > 0 && window.scrollY === initialY && document.activeElement === input &&
            input.value === '未发送的消息', '保持滚动及输入焦点');
        observer.disconnect();
        game.loadouts.reverse();
        game.loadouts.push(game.loadouts.shift());
        game.activityQueue.push({ skillType: 'Mining' });
        await advance();
        callsAre(50);
        for (const view of ['库存', '技能', '状态', '装备', '配装中心', '收起']) {
            sidebar.textContent = view;
            sidebar.hidden = view === '收起';
            const before = sidebar.outerHTML;
            const scrollBefore = window.scrollY;
            const target = game.activeLoadoutId === 50 ? 81 : 50;
            game.currentActivity = { skillType: target === 50 ? 'Gathering' : 'Fishing', startedAt: count };
            const n = calls.length;
            await advance();
            await advance();
            await advance();
            expect(game.activeLoadoutId === target && calls.length === n+1, view + ' 仅切换一次');
            expect(sidebar.outerHTML === before && document.activeElement === input && window.scrollY === scrollBefore,
                view + ' 不改变界面');
        }
        calls.length = 0;
        game.currentActivity = { skillType: 'Fishing' };
        await advance();
        game.currentActivity = { skillType: 'Gathering' };
        await advance();
        await advance();
        callsAre();
        game.currentActivity = { skillType: 'Crafting', craftingProfession: 'Smithing' };
        game.combatState = {};
        await advance();
        await advance();
        game.combatState = null;
        party.isInPartyCombat = true;
        await advance();
        party.isInPartyCombat = false;
        game.activeLoadoutId = null;
        game.equippedArmor.push({ itemId: 22 });
        await advance();
        game.equippedArmor = [];
        game.maxLoadoutSlots = 1;
        await advance();
        callsAre();
        game.maxLoadoutSlots = 2;
        await advance();
        callsAre(81);
        game.currentActivity = { alchemyOperationType: 'Transmute', skillType: 'Mining' };
        await advance();
        await advance();
        callsAre(81, 50);
        game.currentActivity = { skillType: 'Fishing', guildAid: {} };
        await advance();
        await advance();
        game.currentActivity = { skillType: 'Fishing' };
        await advance();
        character.activeCharacter.id = 8;
        await advance();
        history.replaceState({}, '', '/game/8');
        await advance();
        await advance();
        callsAre(81, 50);
        await menu();
        expect(get('[data-skill=Fishing]').value === '', '角色隔离');
        character.activeCharacter.id = 7;
        history.replaceState({}, '', '/game/7');
        get('.tm-btn-save').click();
        expect(!storage.has('skillLoadoutMap.v2.8'), '旧窗口不能跨角色保存');
        get('.tm-btn-cancel').click();
        await menu();
        expect(get('[data-skill=Fishing]').value === '81', '重排后绑定不变');
        get('.tm-btn-cancel').click();
        window.mode = 'reject';
        await advance();
        await advance();
        await advance();
        callsAre(81, 50, 81);
        expect(logs.at(-1).includes('无法完成'), '拒绝时不误报成功');
        window.mode = 'ignore';
        game.currentActivity = { skillType: 'Fishing', startedAt: 515 };
        await advance();
        await advance();
        await advance();
        expect(logs.at(-1).includes('未确认'), '超时未穿戴，不能当成功');
        callsAre(81, 50, 81, 81);
        window.mode = 'delayed';
        game.currentActivity = { skillType: 'Fishing', startedAt: 516 };
        await advance();
        await Promise.all([advance(), advance()]);
        expect(game.activeLoadoutId === 81 && logs.at(-1).includes('已切换'), '异步回执');
        callsAre(81, 50, 81, 81, 81);
        calls.length = 0;
        // 行动在异步获取模块的同一轮事件中改变，不能再执行旧目标。
        game.currentActivity = { skillType: 'Gathering', startedAt: 517 };
        await advance();
        const pending = advance();
        game.currentActivity = { skillType: 'Fishing', startedAt: 518 };
        await pending;
        await advance();
        await advance();
        callsAre();
        game.currentActivity = { skillType: 'Gathering', startedAt: 519 };
        window.mode = 'hang';
        await advance();
        await advance();
        await advance();
        callsAre(50);
        window.mode = 'normal';
        game.currentActivity = { skillType: 'Gathering', startedAt: 520 };
        await advance();
        await advance();
        callsAre(50, 50);
        expect(game.activeLoadoutId === 50, '上一次请求无响应不阻塞后续行动');
        // 在全新的页面实例中复用持久配置，只有资源记录，没有 modulepreload 标签或装备页。
        const fresh = document.createElement('iframe');
        const loaded = new Promise(resolve => { fresh.onload = resolve; });
        fresh.src = '/game/7?fresh';
        document.body.appendChild(fresh);
        await loaded;
        const other = fresh.contentWindow;
        await other.advance();
        expect(other.calls.length === 1 && other.game.activeLoadoutId === 50, '刷新后自动恢复当前行动');
        expect(!other.document.querySelector('#tm-loadout-mask'), '重载时不弹出配置');
        await menu();
        const examples = [
            ['Mining', { skillType: 'Mining' }], ['Logging', { skillType: 'Logging' }],
            ['Artisan', { craftingProfession: 'Artisan' }], ['Cooking', { craftingProfession: 'Cooking' }],
            ['Tailoring', { craftingProfession: 'Tailoring' }], ['Enhancement', { enhancementTargetItemId: 120 }],
        ];
        examples.forEach(([key], i) => {
            get('[data-skill=' + key + ']').value = i % 2 ? '50' : '81';
        });
        get('.tm-btn-save').click();
        for (const [key, activity] of examples) {
            game.currentActivity = activity;
            const n = calls.length;
            await advance();
            await advance();
            expect(calls.length === n + 1 && String(game.activeLoadoutId) === storage.get(id)[key], key);
        }
        const before = calls.length;
        game.currentActivity = { skillType: 'Fishing' };
        game.connectionStatus = 'disconnected';
        await advance();
        await advance();
        game.connectionStatus = 'connected';
        game.loadouts[1].locked = true;
        await advance();
        await advance();
        expect(calls.length === before, '断线及锁定槽位不会换装');
        output.textContent = 'PASS ' + count;
    } catch (err) {
        output.textContent = 'FAIL ' + count + ' ' + err.message + ' ' + err.stack;
    }
}

test('无感换装和配置回归测试', {timeout: 35000}, async t => {
    const browser = [process.env.CHROME_PATH,
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        '/usr/bin/chromium', '/usr/bin/google-chrome',
    ].find(file => file && fs.existsSync(file));
    assert.ok(browser, '请用 CHROME_PATH 指定测试浏览器');
    const files = {
        '/game/7': `<!doctype html><meta charset="utf-8">
            <link rel="modulepreload" href="/assets/hubManager-test-r2.js">
            <div id="app"><input><aside hidden></aside></div>
            <output id="result">未完成</output><div style="height:2000px"></div>
            <script src="/setup.js"></script><script src="/user.js"></script><script src="/suite.js"></script>`,
        '/game/7?fresh': `<!doctype html><meta charset="utf-8"><div id="app"></div>
            <script src="/setup.js"></script><script type="module" src="/assets/hubManager-test-r2.js"></script>
            <script src="/user.js"></script>`,
        '/setup.js': '(' + setup.toString() + ')()',
        '/suite.js': '(' + suite.toString() + ')()',
        '/user.js': fs.readFileSync(path.join(__dirname, 'FishIdleAutoLoadout.user.js'), 'utf8'),
        '/assets/hubManager-test-r2.js': `
            export const z = {
                isConnected: true,
                onLoadoutApplied() {},
                async applyLoadout(id) {
                    window.calls.push(id);
                    if (window.mode === 'reject') throw Error('模拟游戏拒绝');
                    if (window.mode === 'ignore') return;
                    if (window.mode === 'hang') return new Promise(() => {});
                    const apply = () => { window.game.activeLoadoutId = id; };
                    if (window.mode === 'delayed') setTimeout(apply, 300);
                    else apply();
                },
            };`,
    };
    const server = http.createServer((req, res) => {
        if (!Object.hasOwn(files, req.url)) { res.writeHead(404); return res.end(); }
        res.setHeader('Content-Type', (req.url.endsWith('.js') ? 'text/javascript' : 'text/html') + '; charset=utf-8');
        res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'");
        res.end(files[req.url]);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fish-loadout-test-'));
    t.after(() => {
        if (path.dirname(profile) === path.resolve(os.tmpdir()) && path.basename(profile).startsWith('fish-loadout-test-'))
            fs.rmSync(profile, {recursive: true, force: true, maxRetries: 4});
    });
    const { stdout } = await promisify(execFile)(browser, [
        '--headless', '--disable-background-networking', '--disable-sync', '--no-first-run',
        '--user-data-dir=' + profile, '--virtual-time-budget=30000', '--dump-dom',
        'http://127.0.0.1:' + server.address().port + '/game/7'
    ], {windowsHide: true, timeout: 28000});
    const result = stdout.match(/<output id="result">([\s\S]*?)<\/output>/)?.[1];
    assert.match(result || stdout.slice(-600), /^PASS \d+$/);
    t.diagnostic(result);
});
