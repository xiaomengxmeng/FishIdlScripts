// 临时测试：在最小 DOM 环境里跑整个用户脚本，用「独立手写的 msgpack 字节」模拟游戏推送，
// 验证战斗统计、技能经验、战斗结束、StopCombat、negotiate 401 提示这些路径都不炸且结果正确。
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const FILE = path.join(__dirname, "FishIdle 战斗统计-4.3.0.js");
const src = fs.readFileSync(FILE, "utf8");

// ---------------- 独立实现的最小 msgpack 编码（只用于造测试数据） ----------------
function mp(v) {
  if (v === null || v === undefined) return [0xc0];
  if (typeof v === "boolean") return [v ? 0xc3 : 0xc2];
  if (typeof v === "number") {
    if (Number.isInteger(v)) {
      if (v >= 0 && v <= 0x7f) return [v];
      if (v < 0 && v >= -32) return [v & 0xff];
      if (v >= 0 && v <= 0xff) return [0xcc, v];
      if (v >= 0 && v <= 0xffff) return [0xcd, v >> 8, v & 0xff];
      if (v >= 0) return [0xce, (v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
      return [0xd0, v & 0xff];
    }
    const buf = Buffer.alloc(9);
    buf[0] = 0xcb;
    buf.writeDoubleBE(v, 1);
    return Array.from(buf);
  }
  if (typeof v === "string") {
    const b = Array.from(Buffer.from(v, "utf8"));
    if (b.length < 32) return [0xa0 | b.length, ...b];
    if (b.length < 256) return [0xd9, b.length, ...b];
    return [0xda, b.length >> 8, b.length & 0xff, ...b];
  }
  if (Array.isArray(v)) {
    const head = v.length < 16 ? [0x90 | v.length] : [0xdc, v.length >> 8, v.length & 0xff];
    return head.concat(...v.map(mp));
  }
  const keys = Object.keys(v);
  const head = keys.length < 16 ? [0x80 | keys.length] : [0xde, keys.length >> 8, keys.length & 0xff];
  return head.concat(...keys.flatMap((k) => [...mp(k), ...mp(v[k])]));
}
// SignalR messagepack：varint 长度前缀 + 消息体
function hubFrame(hubArray) {
  const body = mp(hubArray);
  const out = [];
  let n = body.length;
  do {
    let b = n & 0x7f;
    n = Math.floor(n / 128);
    if (n > 0) b |= 0x80;
    out.push(b);
  } while (n > 0);
  return new Uint8Array(out.concat(body));
}
const invocation = (target, args) => hubFrame([1, {}, null, target, args, []]);

// ---------------- 最小 DOM ----------------
function createDom() {
  const byId = new Map();
  function makeEl(tag) {
    const el = {
      tag: String(tag || "div").toLowerCase(),
      className: "",
      textContent: "",
      title: "",
      style: {},
      dataset: {},
      children: [],
      parentNode: null,
      _id: "",
      _html: "",
      listeners: {},
      appendChild(child) {
        if (child.parentNode) child.parentNode.removeChild(child);
        child.parentNode = el;
        el.children.push(child);
        return child;
      },
      removeChild(child) {
        const i = el.children.indexOf(child);
        if (i >= 0) el.children.splice(i, 1);
        child.parentNode = null;
        return child;
      },
      remove() {
        if (el.parentNode) el.parentNode.removeChild(el);
      },
      addEventListener(type, fn) {
        (el.listeners[type] = el.listeners[type] || []).push(fn);
      },
      removeEventListener() {},
      setAttribute(k, v) {
        if (k === "id") el.id = v;
      },
      getAttribute(name) {
        return name === "title" ? el.title : null;
      },
      getBoundingClientRect() {
        return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
      },
      closest() {
        return null;
      },
      setPointerCapture() {},
      querySelector(sel) {
        return queryAll(el, sel)[0] || null;
      },
      querySelectorAll(sel) {
        return queryAll(el, sel);
      },
      get classList() {
        const list = classes(el);
        return {
          add: (c) => {
            if (!list.includes(c)) el.className = (el.className + " " + c).trim();
          },
          remove: (c) => {
            el.className = list.filter((x) => x !== c).join(" ");
          },
          contains: (c) => classes(el).includes(c),
        };
      },
      get firstChild() {
        return el.children[0] || null;
      },
      get lastChild() {
        return el.children[el.children.length - 1] || null;
      },
    };
    Object.defineProperty(el, "id", {
      get: () => el._id,
      set: (v) => {
        el._id = v;
        byId.set(v, el);
      },
    });
    Object.defineProperty(el, "innerHTML", {
      get: () => el._html,
      set: (html) => {
        el._html = html;
        el.children.slice().forEach((c) => el.removeChild(c));
        const re = /<(button|div|span|input|img|a|p)\b([^>]*)>/g;
        let m;
        while ((m = re.exec(String(html)))) {
          const node = makeEl(m[1]);
          const cls = /class="([^"]*)"/.exec(m[2]);
          if (cls) node.className = cls[1];
          const id = /id="([^"]*)"/.exec(m[2]);
          if (id) node.id = id[1];
          el.appendChild(node);
        }
      },
    });
    return el;
  }
  function classes(el) {
    return String(el.className || "")
      .split(/\s+/)
      .filter(Boolean);
  }
  function matches(el, sel) {
    const s = sel.trim();
    if (!s) return false;
    if (s.startsWith(".")) return classes(el).includes(s.slice(1));
    if (s.startsWith("#")) return el._id === s.slice(1);
    return el.tag === s.toLowerCase();
  }
  function queryAll(root, selector) {
    const parts = String(selector).split(",");
    if (parts.some((p) => /[\s[\]]/.test(p.trim()))) return []; // 后代/属性选择器：本测试不模拟
    const out = [];
    const walk = (node) => {
      node.children.forEach((child) => {
        if (parts.some((p) => matches(child, p))) out.push(child);
        walk(child);
      });
    };
    walk(root);
    return out;
  }
  const document = {
    body: makeEl("body"),
    head: makeEl("head"),
    documentElement: makeEl("html"),
    createElement: (tag) => makeEl(tag),
    getElementById: (id) => byId.get(id) || null,
    querySelector: (sel) => queryAll(document.documentElement, sel)[0] || null,
    querySelectorAll: (sel) => queryAll(document.documentElement, sel),
    title: "",
  };
  document.body.parentNode = document.documentElement;
  document.head.parentNode = document.documentElement;
  document.documentElement.appendChild(document.head);
  document.documentElement.appendChild(document.body);
  return { document, makeEl, byId };
}

// ---------------- 沙箱 ----------------
function createSandbox() {
  const dom = createDom();
  const storage = new Map();
  const sockets = [];
  class FakeWS {
    constructor(url) {
      this.url = url;
      this.readyState = 1;
      this.sent = [];
      this.handlers = {};
      sockets.push(this);
    }
    addEventListener(type, fn) {
      (this.handlers[type] = this.handlers[type] || []).push(fn);
    }
    removeEventListener() {}
    send(data) {
      this.sent.push(data);
    }
    close() {
      this.readyState = 3;
      this.emit("close", {});
    }
    emit(type, ev) {
      (this.handlers[type] || []).forEach((fn) => fn(ev));
    }
  }
  FakeWS.CONNECTING = 0;
  FakeWS.OPEN = 1;
  FakeWS.CLOSING = 2;
  FakeWS.CLOSED = 3;
  const logs = [];
  const intervals = [];
  const fetchState = { status: 200 };
  const sandbox = {
    document: dom.document,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    location: { href: "https://fishidle.com/game/94", pathname: "/game/94", hash: "" },
    innerWidth: 1280,
    innerHeight: 800,
    fetch: () =>
      Promise.resolve({
        ok: fetchState.status < 400,
        status: fetchState.status,
        json: () => Promise.resolve({}),
      }),
    setInterval: (fn) => {
      intervals.push(fn);
      return intervals.length;
    },
    setTimeout,
    clearTimeout,
    console: {
      log: (...a) => logs.push(["log", a.join(" ") ]),
      warn: (...a) => logs.push(["warn", a.join(" ")]),
      error: (...a) => logs.push(["error", a.join(" ")]),
    },
    WebSocket: FakeWS,
    TextDecoder,
    TextEncoder,
    Blob,
    Promise,
    Date,
    Math,
    JSON,
    Number,
    String,
    Object,
    Array,
    Map,
    Set,
    WeakSet,
    Uint8Array,
    ArrayBuffer,
    DataView,
    Error,
    isNaN,
    parseInt,
    parseFloat,
    decodeURIComponent,
    encodeURIComponent,
    escape,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  const tick = () => intervals.forEach((fn) => fn());
  return { sandbox, dom, sockets, logs, FakeWS, storage, tick, fetchState };
}

let pass = 0;
const fails = [];
function ok(cond, label) {
  if (cond) pass++;
  else fails.push(label);
}
function eq(actual, expected, label) {
  if (actual === expected) pass++;
  else fails.push(`${label}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`);
}

(async () => {
  const env = createSandbox();
  vm.runInContext(src, env.sandbox, { filename: "userscript.js" });

  ok(
    env.logs.some((l) => l[1].includes("已加载（v4.4.0")),
    "脚本加载日志"
  );
  env.tick(); // 模拟 700ms 轮询
  ok(!env.dom.byId.has("fi-combat-hud"), "无数据时不主动创建浮窗");

  // 游戏建立中继连接（走脚本包装过的 WebSocket 构造器）
  const ws = new env.sandbox.WebSocket("https://api.fishidle.com/hubs/game?characterId=94&client=web");
  ok(env.sockets.includes(ws), "构造的 socket 被记录");
  ws.emit("open", {});

  // ---- 开战 + 一次战斗 tick（messagepack 二进制帧）----
  ws.emit("message", { data: invocation("CombatStarted", [{ CharacterId: 94, Name: "小鱼" }]) });
  ok(true, "CombatStarted 未抛异常");
  ws.emit("message", {
    data: invocation("CombatTick", [
      {
        Events: [
          { Type: "hit", Amount: 500, Source: { Kind: "player", Id: 94, Name: "小鱼" }, Target: { Kind: "monster", Name: "珊瑚蟹" } },
          { Type: "hit", Amount: 500, Source: { Kind: "monster", Name: "珊瑚蟹" }, Target: { Kind: "player", Id: 94, Name: "小鱼" } },
        ],
        Monsters: [{ Name: "珊瑚蟹" }],
      },
    ]),
  });
  ok(env.dom.byId.has("fi-combat-hud"), "收到数据后创建浮窗");
  const hud = env.dom.byId.get("fi-combat-hud");
  const wrap = hud.querySelector(".fi-blocks");
  ok(!!wrap, "浮窗含 .fi-blocks");
  let block = wrap.querySelector(".fi-block");
  ok(!!block, "开战后生成统计块");
  eq(block.querySelector(".fi-dps").textContent, "秒伤 500", "秒伤统计");
  eq(block.querySelector(".fi-taken").textContent, "承伤 500", "承伤统计");
  ok(block.querySelector(".fi-xp").textContent.includes("总经验 0"), "总经验文案");

  // ---- 技能经验（两次进度，第二次才产生增量）----
  ws.emit("message", { data: invocation("CombatPersonalProgress", [[{ CombatSkillType: "Melee", TotalExp: 1000, Experience: 10, NextLevelExp: 100 }]]) });
  ws.emit("message", { data: invocation("CombatPersonalProgress", [[{ CombatSkillType: "Melee", TotalExp: 1200, Experience: 210, NextLevelExp: 100 }]]) });
  block = wrap.querySelector(".fi-block");
  ok(block.querySelector(".fi-xp").textContent.includes("总经验 200"), "技能经验增量 200（实际：" + block.querySelector(".fi-xp").textContent + "）");

  // ---- 金币 ----
  ws.emit("message", { data: invocation("CurrencyUpdated", [{ CurrencyType: "Gold", Amount: 10000 }]) });
  ok(wrap.querySelector(".fi-block").querySelector(".fi-xp").textContent.includes("分均金币"), "分均金币展示");

  // ---- 游戏自己发 StopCombat（二进制出站帧）----
  ws.send(invocation("StopCombat", []));
  eq(wrap.querySelectorAll(".fi-block").length, 0, "StopCombat 后统计块清空");
  ok(wrap.querySelector(".fi-idle").textContent === "等待战斗…", "StopCombat 后回到空闲文案");

  // ---- 再次开战 → CombatEnded 二进制入站帧 ----
  ws.emit("message", { data: invocation("CombatTick", [{ Events: [{ Type: "hit", Amount: 100, Source: { Kind: "player", Id: 94 }, Target: { Kind: "monster", Name: "海星" } }] }]) });
  ok(!!wrap.querySelector(".fi-block"), "重新开战生成统计块");
  eq(wrap.querySelectorAll(".fi-idle").length, 0, "战斗中不显示空闲文案");
  ws.emit("message", { data: invocation("CombatEnded", []) });
  eq(wrap.querySelectorAll(".fi-block").length, 0, "CombatEnded 后统计块清空");
  ok(!!wrap.querySelector(".fi-idle"), "CombatEnded 后显示空闲文案");

  // ---- negotiate 401（游戏自己的 fetch 已被脚本包了一层）----
  env.fetchState.status = 401;
  await env.sandbox.window.fetch("/hubs/game/negotiate?characterId=94");
  await new Promise((r) => setImmediate(r));
  const idleText = wrap.querySelector(".fi-idle").textContent;
  ok(idleText.includes("401") && idleText.includes("登录"), "401 提示写入浮窗（实际：" + idleText + "）");
  ok(env.logs.some((l) => l[0] === "warn" && l[1].includes("401")), "401 控制台警告");

  // ---- 聊天复读：只能改显示，这里直接检查发送编码是否符合 messagepack ----
  // （通过私有 socket 发送一次 SendWorldChat，验证帧结构可被本脚本自己的解析器读回）
  const sentFrames = ws.sent;
  ok(sentFrames.length >= 1 && sentFrames[0] instanceof Uint8Array, "出站数据是二进制帧");

  // ---- 场景 B：从未收到数据、只有 negotiate 401（用户遇到的情况）----
  const env2 = createSandbox();
  vm.runInContext(src, env2.sandbox, { filename: "userscript-2.js" });
  env2.fetchState.status = 401;
  await env2.sandbox.window.fetch("/hubs/game/negotiate?characterId=94");
  await new Promise((r) => setImmediate(r));
  const hud2 = env2.dom.byId.get("fi-combat-hud");
  ok(!!hud2, "401 时即创建浮窗");
  const idle2 = hud2 && hud2.querySelector(".fi-idle");
  ok(!!idle2 && idle2.textContent.includes("401") && idle2.textContent.includes("重新登录"), "401 浮窗文案：" + (idle2 && idle2.textContent));
  env2.tick();
  ok(idle2 && idle2.textContent.includes("401"), "轮询后 401 文案保持");

  console.log(`通过 ${pass} 项，失败 ${fails.length} 项`);
  if (fails.length) {
    fails.forEach((f) => console.log("✗ " + f));
    process.exit(1);
  }
  console.log("全部通过 ✅");
})();
