// ==UserScript==
// @name         FishIdle 战斗统计
// @namespace    fishidle-market-tracker
// @version      4.4.0
// @description  全职业战斗检测（全玩家通用，不绑定任何玩家ID）：自动适配近战/远程/魔法等各职业的战斗事件、技能经验、命中判定与药剂消耗；秒伤/承伤/回复/死亡/总经验/分均金币/按怪实战命中率/组队分块并显示职业标识；经验读取兼容多种消息来源与字段名；浮窗可隐藏可拖动，油猴菜单控制显隐，支持聊天复读；v4.4.0 适配游戏新的 messagepack 二进制协议（旧版 JSON 帧解析已失效），并提示登录/连接异常
// @match        https://fishidle.com/*
// @match        https://*.fishidle.com/*
// @run-at       document-start
// @grant        GM_registerMenuCommand
// ==/UserScript==
// 本脚本以用户原始脚本为基础修改，仅做了“全职业适配/经验读取”相关改动；
// 不限定任何玩家：@match 匹配全站所有角色页面，characterId() 从 URL/WebSocket 动态解析。以下是具体改动点：
// 1) state 新增 lastGold，任何时刻记录最近一次总金币，作为本场“分均金币”基准（防战斗内收不到金币更新时恒为0）
// 2) ensureFighter 支持记录职业/战斗类型，组队分块与单人浮窗显示职业标识
// 3) CombatEnded 之外补充 EncounterEnded 作为战斗结束信号
// 4) 技能经验行匹配增加英文名回退，新增职业/技能类型也能对上
// 5) v4.3.0 经验读取增强：兼容 CombatPersonalProgress 直传数组 / skills / progress 等多种结构；累计经验字段
//    兼容 totalExp/totalExperience/experience/exp 等命名；归属过滤放宽（ID 体系不一致时不误杀）；
//    任何消息里出现技能进度结构都会兜底摄入（xpSeen 去重，不会重复计算）；新增调试模式（油猴菜单）可查看控制台收到的消息
// 6) v4.4.0 协议适配（本次“脚本失效”的根因）：游戏 /hubs/game 已从「\x1e 分隔的 JSON 文本帧」
//    改为「varint 长度前缀 + messagepack 二进制帧」，旧解析拿不到任何消息，浮窗永远是“等待战斗”。
//    现在脚本内置最小 msgpack 编解码器直接解析二进制帧；发送（聊天复读）也改成 msgpack 编码；
//    握手等文本帧仍按 JSON 处理，可兼容回退。
// 7) v4.4.0 连接诊断：监听 /hubs/game/negotiate 的返回码，401/403 时在浮窗和控制台明确提示
//    “登录已失效，请刷新或重新登录”，不再让人误以为是脚本坏了。
(function () {
  "use strict";
  const RS = "\x1e";
  const POS_KEY = "fi-combat-hud-pos";
  const HIDE_KEY = "fi-combat-hud-hidden";
  const win = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  const NativeWS = win.WebSocket;
  const wrapped = typeof WeakSet === "function" ? new WeakSet() : null;
  const COMBAT_TYPE_CN = {
    Endurance: "耐力",
    Strength: "力量",
    Agility: "敏捷",
    Intelligence: "智力",
    Defense: "防御",
    Melee: "近战",
    Ranged: "远程",
    Magic: "魔法",
  };
  const COMBAT_CN_TYPE = Object.fromEntries(
    Object.entries(COMBAT_TYPE_CN).map(([k, v]) => [v, k])
  );
  const SLOT_CHAR = "\uFFFC";
  const REPEAT_SVG = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" aria-hidden="true">
      <path d="M17 1l4 4-4 4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M3 11V9a4 4 0 0 1 4-4h14" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M7 23l-4-4 4-4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M21 13v2a4 4 0 0 1-4 4H3" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  // ============ v4.4.0 MessagePack（SignalR messagepack 协议）编解码 ============
  // 游戏 /hubs/game 现在使用 messagepack 二进制协议，一帧的格式是：
  //   varint 长度前缀 + msgpack([type, headers, invocationId, target, arguments, streamIds])
  // 旧脚本按 \x1e 分隔的 JSON 文本帧解析，所以一条消息都读不到。这里内置最小实现，
  // 覆盖战斗数据用到的全部类型（含 .NET DateTime 的 ext -1 时间戳）。
  const MP = (() => {
    const textDecoder = typeof TextDecoder === "function" ? new TextDecoder("utf-8") : null;
    const textEncoder = typeof TextEncoder === "function" ? new TextEncoder() : null;
    const scratch = new DataView(new ArrayBuffer(8));

    function readStr(bytes, p, n) {
      if (!n) return "";
      const slice = bytes.subarray(p, p + n);
      if (textDecoder) return textDecoder.decode(slice);
      let s = "";
      for (let i = 0; i < slice.length; i++) s += String.fromCharCode(slice[i]);
      try {
        return decodeURIComponent(escape(s));
      } catch (_) {
        return s;
      }
    }
    function readU64(dv, p, signed) {
      const hi = signed ? dv.getInt32(p) : dv.getUint32(p);
      const lo = dv.getUint32(p + 4);
      return hi * 4294967296 + lo;
    }
    function readExt(dv, p, n, type) {
      if (type === -1) {
        try {
          if (n === 4) return new Date(dv.getUint32(p) * 1000);
          if (n === 8) {
            const hi = dv.getUint32(p);
            const lo = dv.getUint32(p + 4);
            const nano = hi >>> 2; // 高 30 位：纳秒
            const sec = (hi & 0x3) * 4294967296 + lo; // 低 34 位：秒
            return new Date(sec * 1000 + Math.floor(nano / 1e6));
          }
          if (n === 12) {
            const nano = dv.getUint32(p);
            const sec = readU64(dv, p + 4, true);
            return new Date(sec * 1000 + Math.floor(nano / 1e6));
          }
        } catch (_) {}
      }
      return { __extType: type, length: n };
    }
    function readArray(bytes, dv, p, n) {
      const arr = new Array(n);
      for (let i = 0; i < n; i++) {
        const r = readValue(bytes, dv, p);
        arr[i] = r[0];
        p = r[1];
      }
      return [arr, p];
    }
    function readMap(bytes, dv, p, n) {
      const obj = {};
      for (let i = 0; i < n; i++) {
        const k = readValue(bytes, dv, p);
        const v = readValue(bytes, dv, k[1]);
        obj[k[0]] = v[0];
        p = v[1];
      }
      return [obj, p];
    }
    function readValue(bytes, dv, p) {
      const b = bytes[p];
      p += 1;
      if (b <= 0x7f) return [b, p];
      if (b >= 0xe0) return [b - 0x100, p];
      if (b >= 0xa0 && b <= 0xbf) {
        const n = b & 0x1f;
        return [readStr(bytes, p, n), p + n];
      }
      if (b >= 0x90 && b <= 0x9f) return readArray(bytes, dv, p, b & 0x0f);
      if (b >= 0x80 && b <= 0x8f) return readMap(bytes, dv, p, b & 0x0f);
      switch (b) {
        case 0xc0: return [null, p];
        case 0xc2: return [false, p];
        case 0xc3: return [true, p];
        case 0xc4: { const n = bytes[p]; return [bytes.subarray(p + 1, p + 1 + n), p + 1 + n]; }
        case 0xc5: { const n = dv.getUint16(p); return [bytes.subarray(p + 2, p + 2 + n), p + 2 + n]; }
        case 0xc6: { const n = dv.getUint32(p); return [bytes.subarray(p + 4, p + 4 + n), p + 4 + n]; }
        case 0xc7: { const n = bytes[p]; return [readExt(dv, p + 2, n, dv.getInt8(p + 1)), p + 2 + n]; }
        case 0xc8: { const n = dv.getUint16(p); return [readExt(dv, p + 3, n, dv.getInt8(p + 2)), p + 3 + n]; }
        case 0xc9: { const n = dv.getUint32(p); return [readExt(dv, p + 5, n, dv.getInt8(p + 4)), p + 5 + n]; }
        case 0xca: return [dv.getFloat32(p), p + 4];
        case 0xcb: return [dv.getFloat64(p), p + 8];
        case 0xcc: return [bytes[p], p + 1];
        case 0xcd: return [dv.getUint16(p), p + 2];
        case 0xce: return [dv.getUint32(p), p + 4];
        case 0xcf: return [readU64(dv, p, false), p + 8];
        case 0xd0: return [dv.getInt8(p), p + 1];
        case 0xd1: return [dv.getInt16(p), p + 2];
        case 0xd2: return [dv.getInt32(p), p + 4];
        case 0xd3: return [readU64(dv, p, true), p + 8];
        case 0xd4: return [readExt(dv, p + 1, 1, dv.getInt8(p)), p + 2];
        case 0xd5: return [readExt(dv, p + 1, 2, dv.getInt8(p)), p + 3];
        case 0xd6: return [readExt(dv, p + 1, 4, dv.getInt8(p)), p + 5];
        case 0xd7: return [readExt(dv, p + 1, 8, dv.getInt8(p)), p + 9];
        case 0xd8: return [readExt(dv, p + 1, 16, dv.getInt8(p)), p + 17];
        case 0xd9: { const n = bytes[p]; return [readStr(bytes, p + 1, n), p + 1 + n]; }
        case 0xda: { const n = dv.getUint16(p); return [readStr(bytes, p + 2, n), p + 2 + n]; }
        case 0xdb: { const n = dv.getUint32(p); return [readStr(bytes, p + 4, n), p + 4 + n]; }
        case 0xdc: { const n = dv.getUint16(p); return readArray(bytes, dv, p + 2, n); }
        case 0xdd: { const n = dv.getUint32(p); return readArray(bytes, dv, p + 4, n); }
        case 0xde: { const n = dv.getUint16(p); return readMap(bytes, dv, p + 2, n); }
        case 0xdf: { const n = dv.getUint32(p); return readMap(bytes, dv, p + 4, n); }
        default: throw new Error("msgpack 无法识别的类型 0x" + b.toString(16));
      }
    }
    function Writer() {
      this.buf = new Uint8Array(512);
      this.len = 0;
    }
    Writer.prototype.grow = function (need) {
      if (this.len + need <= this.buf.length) return;
      let cap = this.buf.length * 2;
      while (cap < this.len + need) cap *= 2;
      const next = new Uint8Array(cap);
      next.set(this.buf.subarray(0, this.len));
      this.buf = next;
    };
    Writer.prototype.b = function (v) {
      this.grow(1);
      this.buf[this.len++] = v & 0xff;
    };
    Writer.prototype.raw = function (arr) {
      this.grow(arr.length);
      this.buf.set(arr, this.len);
      this.len += arr.length;
    };
    Writer.prototype.u16 = function (v) {
      this.b(v >>> 8);
      this.b(v);
    };
    Writer.prototype.u32 = function (v) {
      this.b(v >>> 24);
      this.b(v >>> 16);
      this.b(v >>> 8);
      this.b(v);
    };
    Writer.prototype.u64 = function (v) {
      this.u32(Math.floor(v / 4294967296) >>> 0);
      this.u32(v >>> 0);
    };
    function legacyUtf8(s) {
      const out = [];
      for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        if (c < 0x80) out.push(c);
        else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
        else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
          const cp = 0x10000 + ((c - 0xd800) << 10) + (s.charCodeAt(++i) - 0xdc00);
          out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
        } else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      }
      return new Uint8Array(out);
    }
    function writeStr(w, s) {
      const bytes = textEncoder ? textEncoder.encode(s) : legacyUtf8(s);
      const n = bytes.length;
      if (n < 32) w.b(0xa0 | n);
      else if (n < 256) {
        w.b(0xd9);
        w.b(n);
      } else if (n < 65536) {
        w.b(0xda);
        w.u16(n);
      } else {
        w.b(0xdb);
        w.u32(n);
      }
      w.raw(bytes);
    }
    function writeNum(w, v) {
      if (!Number.isFinite(v)) {
        w.b(0xc0); // msgpack 没有 NaN/Infinity，退化为 nil
        return;
      }
      if (Number.isInteger(v)) {
        if (v >= 0 && v <= 0x7f) return void w.b(v);
        if (v < 0 && v >= -32) return void w.b(v & 0xff);
        if (v >= 0) {
          if (v <= 0xff) return void (w.b(0xcc), w.b(v));
          if (v <= 0xffff) return void (w.b(0xcd), w.u16(v));
          if (v <= 0xffffffff) return void (w.b(0xce), w.u32(v));
          if (v <= 9007199254740991) return void (w.b(0xcf), w.u64(v));
        } else {
          if (v >= -0x80) return void (w.b(0xd0), w.b(v));
          if (v >= -0x8000) return void (w.b(0xd1), w.b((v >>> 8) & 0xff), w.b(v));
          if (v >= -0x80000000) return void (w.b(0xd2), w.u32(v >>> 0));
        }
      }
      w.b(0xcb);
      scratch.setFloat64(0, v);
      for (let i = 0; i < 8; i++) w.b(scratch.getUint8(i));
    }
    function writeValue(w, value) {
      if (value == null) return void w.b(0xc0);
      const type = typeof value;
      if (type === "boolean") return void w.b(value ? 0xc3 : 0xc2);
      if (type === "number") return writeNum(w, value);
      if (type === "bigint") return writeNum(w, Number(value));
      if (type === "string") return writeStr(w, value);
      if (value instanceof Date) {
        const ms = value.getTime();
        const sec = Math.floor(ms / 1000);
        w.b(0xc7); // ext8
        w.b(12);
        w.b(0xff); // 时间戳 ext 类型 -1
        w.u32(Math.round((ms - sec * 1000) * 1e6));
        w.u64(sec);
        return;
      }
      if (value instanceof Uint8Array) {
        const n = value.length;
        if (n < 256) {
          w.b(0xc4);
          w.b(n);
        } else if (n < 65536) {
          w.b(0xc5);
          w.u16(n);
        } else {
          w.b(0xc6);
          w.u32(n);
        }
        w.raw(value);
        return;
      }
      if (Array.isArray(value)) {
        const n = value.length;
        if (n < 16) w.b(0x90 | n);
        else if (n < 65536) {
          w.b(0xdc);
          w.u16(n);
        } else {
          w.b(0xdd);
          w.u32(n);
        }
        for (let i = 0; i < n; i++) writeValue(w, value[i]);
        return;
      }
      if (type === "object") {
        const keys = Object.keys(value);
        const n = keys.length;
        if (n < 16) w.b(0x80 | n);
        else if (n < 65536) {
          w.b(0xde);
          w.u16(n);
        } else {
          w.b(0xdf);
          w.u32(n);
        }
        for (let i = 0; i < n; i++) {
          writeStr(w, keys[i]);
          writeValue(w, value[keys[i]]);
        }
        return;
      }
      w.b(0xc0);
    }
    // 按 SignalR messagepack 协议切帧：varint 长度前缀 + 一条 msgpack 消息
    function decodeFrames(bytes) {
      const out = [];
      if (!bytes || !bytes.length) return out;
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      let p = 0;
      while (p < bytes.length) {
        let len = 0;
        let shift = 0;
        let byte = 0;
        do {
          if (p >= bytes.length) return out;
          byte = bytes[p++];
          len |= (byte & 0x7f) << shift;
          shift += 7;
          if (shift > 28 && (byte & 0x80)) return out; // 长度非法
        } while (byte & 0x80);
        if (len <= 0 || p + len > bytes.length) return out; // 半包，等下一帧
        try {
          const r = readValue(bytes, dv, p);
          if (r[0] !== undefined) out.push(r[0]);
        } catch (_) {}
        p += len;
      }
      return out;
    }
    function encodeFrame(value) {
      const body = new Writer();
      writeValue(body, value);
      const head = new Writer();
      let n = body.len;
      do {
        let b = n & 0x7f;
        n = Math.floor(n / 128);
        if (n > 0) b |= 0x80;
        head.b(b);
      } while (n > 0);
      head.raw(body.buf.subarray(0, body.len));
      return head.buf.slice(0, head.len);
    }
    return {
      decodeFrames,
      encodeFrame,
      readValue,
      writeValue,
    };
  })();
  // 键名风格：游戏协议把收到的字段首字母小写（camelCase）、发送前首字母大写（PascalCase）来对齐 .NET 端。
  function firstLower(key) {
    return key ? key.charAt(0).toLowerCase() + key.slice(1) : key;
  }
  function firstUpper(key) {
    return key ? key.charAt(0).toUpperCase() + key.slice(1) : key;
  }
  function mapKeys(value, fn) {
    if (typeof value !== "object" || !value) return value;
    if (value instanceof Uint8Array || value instanceof ArrayBuffer || value instanceof Date) return value;
    if (Array.isArray(value)) return value.map((item) => mapKeys(item, fn));
    const out = {};
    Object.keys(value).forEach((key) => {
      out[fn(key)] = mapKeys(value[key], fn);
    });
    return out;
  }
  function camelize(value) {
    return mapKeys(value, firstLower);
  }
  function pascalize(value) {
    return mapKeys(value, firstUpper);
  }
  // 把 messagepack 数组还原成与旧 JSON 协议一致的 hub 消息对象
  function hubMessageOf(raw) {
    if (typeof raw === "string") {
      try {
        return JSON.parse(raw);
      } catch (_) {
        return null;
      }
    }
    if (!Array.isArray(raw) || !raw.length) return null;
    const type = raw[0];
    if (type === 1) {
      return {
        type: 1,
        headers: raw[1] || {},
        invocationId: raw[2] ?? null,
        target: raw[3],
        arguments: Array.isArray(raw[4]) ? raw[4].map(camelize) : [],
      };
    }
    if (type === 2) return { type: 2, invocationId: raw[2], item: camelize(raw[3]) };
    if (type === 3) {
      if (raw[3] === 1) return { type: 3, invocationId: raw[2], error: raw[4] };
      if (raw[3] === 3) return { type: 3, invocationId: raw[2], result: camelize(raw[4]) };
      return { type: 3, invocationId: raw[2] };
    }
    if (type === 6) return { type: 6 };
    if (type === 7) return { type: 7, error: raw[1], allowReconnect: raw[2] };
    return { type };
  }
  const state = {
    ws: null,
    hudPos: loadHudPos(),
    hudHidden: loadHudHidden(),
    combat: emptyCombat(false),
    chat: { world: [], trade: [], guild: [], party: [], whisper: [] },
    lastRepeatAt: 0,
    lastGold: 0, // v4.2.0 全职业：任何时刻都记录最近一次已知总金币，作为本场分均金币的基准
    potions: { slots: [], watch: {} },
    bootAt: Date.now(), // v4.4.0 连接诊断
    hubFrameAt: 0, // v4.4.0 最近一次收到 /hubs/game 数据帧的时间
    authFailAt: 0, // v4.4.0 最近一次 negotiate 被拒（401/403）的时间
    authStatus: 0, // v4.4.0 被拒的状态码
    authWarned: false,
  };
  let DEBUG = false; // v4.3.0 调试模式：油猴菜单切换，控制台输出收到的消息
  try {
    DEBUG = localStorage.getItem("fi-combat-debug") === "1";
  } catch (_) {}
  // 注册油猴菜单命令
  if (typeof GM_registerMenuCommand === "function") {
    GM_registerMenuCommand("显示/隐藏战斗统计浮窗", () => {
      saveHudHidden(!state.hudHidden);
      applyHudHidden();
    });
    GM_registerMenuCommand("调试模式（控制台日志）", () => {
      DEBUG = !DEBUG;
      try {
        localStorage.setItem("fi-combat-debug", DEBUG ? "1" : "0");
      } catch (_) {}
      console.log("[FishIdle战斗] 调试模式：" + (DEBUG ? "开" : "关"));
    });
  }
  try {
    hookWebSocket();
  } catch (err) {
    console.error("[FishIdle战斗] WebSocket 挂钩失败", err);
  }
  watchNegotiate(); // v4.4.0：监听 negotiate 返回码，401/403 时给出明确提示
  console.log("[FishIdle战斗] 全职业战斗检测已加载（v4.4.0 · messagepack 协议）", location.href);
  function emptyCombat(active) {
    return {
      active,
      startedAt: active ? Date.now() : 0,
      resetAt: 0,
      dealt: 0,
      taken: 0,
      healed: 0,
      gold: 0,
      startGold: 0,       // 战斗开始时的总金币
      currentGold: 0,     // 当前总金币
      deaths: 0,
      lastDeathAt: 0,
      xp: 0,
      xpSeen: {},
      xpByType: {},
      xpRemain: {},
      fighters: {},
      order: [],
      hitMonsters: {},
      hitStats: {},
    };
  }
  // v4.4.0：文本帧（握手、以及万一游戏回退到 JSON 协议）与二进制帧（messagepack）都能解析
  function parseFrames(raw) {
    if (raw == null) return [];
    if (typeof raw === "string") return parseTextFrames(raw);
    if (raw instanceof Uint8Array) return parseBinaryFrames(raw);
    if (typeof ArrayBuffer !== "undefined" && raw instanceof ArrayBuffer) {
      return parseBinaryFrames(new Uint8Array(raw));
    }
    return [];
  }
  function parseTextFrames(raw) {
    const out = [];
    String(raw)
      .split(RS)
      .forEach((chunk) => {
        const text = chunk.trim();
        if (!text || text === "{}" || text.charCodeAt(0) === 0) return;
        try {
          out.push(JSON.parse(text));
        } catch (_) {}
      });
    return out;
  }
  function parseBinaryFrames(bytes) {
    return MP.decodeFrames(bytes)
      .map(hubMessageOf)
      .filter(Boolean);
  }
  function pick(obj, ...keys) {
    if (!obj) return null;
    for (const key of keys) {
      if (obj[key] != null && obj[key] !== "") return obj[key];
    }
    return null;
  }
  function kindOf(actor) {
    return String(pick(actor, "kind", "Kind") || "").toLowerCase();
  }
  function loadHudPos() {
    try {
      const raw = localStorage.getItem(POS_KEY);
      if (!raw) return null;
      const p = JSON.parse(raw);
      if (typeof p.x === "number" && typeof p.y === "number") return p;
    } catch (_) {}
    return null;
  }
  function saveHudPos(x, y) {
    state.hudPos = { x, y };
    try {
      localStorage.setItem(POS_KEY, JSON.stringify(state.hudPos));
    } catch (_) {}
  }
  function loadHudHidden() {
    try {
      return localStorage.getItem(HIDE_KEY) === "1";
    } catch (_) {
      return false;
    }
  }
  function saveHudHidden(v) {
    state.hudHidden = !!v;
    try {
      localStorage.setItem(HIDE_KEY, state.hudHidden ? "1" : "0");
    } catch (_) {}
  }
  function applyHudHidden(hud) {
    hud = hud || document.getElementById("fi-combat-hud");
    if (!hud) return;
    const hidden = !!state.hudHidden;
    const blocks = hud.querySelector(".fi-blocks");
    const restore = hud.querySelector(".fi-restore");
    if (blocks) blocks.style.display = hidden ? "none" : "";
    if (restore) restore.style.display = hidden ? "" : "none";
    hud.style.pointerEvents = hidden ? "none" : "";
    if (restore) restore.style.pointerEvents = "auto";
    hud.style.background = hidden ? "none" : "";
    hud.style.border = hidden ? "none" : "";
    hud.style.padding = hidden ? "0" : "";
  }
  // ---- v4.4.0 连接/登录诊断：negotiate 被拒时给出明确原因 ----
  function noteAuthProblem(status) {
    state.authFailAt = Date.now();
    state.authStatus = status;
    if (!state.authWarned) {
      state.authWarned = true;
      console.warn(
        `[FishIdle战斗] /hubs/game/negotiate 返回 ${status}：登录状态可能已失效（accessToken 过期、被顶号或系统时间不对），` +
          `游戏本身也连不上中继。请先刷新页面；仍然 401 就退出账号重新登录。脚本在此期间收不到任何战斗数据。`
      );
    }
    paintIdleHud();
  }
  function noteAuthOk() {
    state.authFailAt = 0;
    state.authStatus = 0;
  }
  function watchNegotiate() {
    const orig = win.fetch;
    if (typeof orig !== "function" || orig.__fiNegotiateWatched) return;
    const patched = function (input, init) {
      const url = typeof input === "string" ? input : (input && input.url) || "";
      const promise = orig.apply(this, arguments);
      if (String(url).indexOf("/hubs/game/negotiate") >= 0 && promise && typeof promise.then === "function") {
        promise
          .then((res) => {
            if (!res) return;
            if (res.status === 401 || res.status === 403) noteAuthProblem(res.status);
            else if (res.ok) noteAuthOk();
          })
          .catch(() => {});
      }
      return promise;
    };
    patched.__fiNegotiateWatched = true;
    try {
      win.fetch = patched;
    } catch (_) {}
  }
  function idleHudText() {
    if (state.authFailAt && Date.now() - state.authFailAt < 300000) {
      return `未连接：登录状态被拒（HTTP ${state.authStatus}）· 请刷新页面或重新登录`;
    }
    if (!state.hubFrameAt && Date.now() - state.bootAt > 15000) {
      return "等待连接游戏服务器…（若一直如此，请刷新页面）";
    }
    return "等待战斗…";
  }
  function clearIdleHud(wrap) {
    const idle = wrap && wrap.querySelector(".fi-idle");
    if (idle) idle.remove();
  }
  function paintIdleHud(hud) {
    hud = hud || document.getElementById("fi-combat-hud");
    if (!hud) {
      // v4.4.0：没有连接数据也没有故障时不主动建浮窗，避免影响正常浏览；
      // 但一旦登录被拒（401），即使还没开战也要把提示显示出来。
      if (!state.hubFrameAt && !state.authFailAt) return;
      hud = ensureHud();
      if (!hud) return;
    }
    const wrap = hud.querySelector(".fi-blocks");
    if (!wrap) return;
    const text = idleHudText();
    let idle = wrap.querySelector(".fi-idle");
    if (!idle) {
      idle = document.createElement("div");
      idle.className = "fi-idle";
    }
    // 未开战时不要把上一场的统计块留在浮窗上
    wrap.querySelectorAll(".fi-block").forEach((node) => node.remove());
    if (idle.parentNode !== wrap) wrap.appendChild(idle);
    if (idle.textContent !== text) idle.textContent = text;
    applyHudHidden(hud);
  }
  // ---- v4.3.0 经验读取增强 ----
  function xpTotalOf(row) {
    const v = pick(
      row,
      "totalExp", "TotalExp",
      "totalExperience", "TotalExperience",
      "cumulativeExp", "CumulativeExp",
      "exp", "Exp",
      "experience", "Experience"
    );
    return Number(v ?? 0);
  }
  function isOtherOwner(owner, self) {
    if (owner == null || owner === 0 || owner === "") return false;
    const o = String(owner);
    const s = String(self || "");
    if (o === s) return false;
    // 双方都是纯数字且不同 → 确属他人，跳过
    if (/^\d+$/.test(o) && /^\d+$/.test(s)) return true;
    // 其余情况（如消息里是 GUID、URL 里是数字，ID 体系不一致）无法确认归属，宁多勿漏，不跳过
    return false;
  }
  function skillRowsFrom(obj) {
    if (!obj || typeof obj !== "object") return null;
    const cands = [
      obj.combatSkills, obj.CombatSkills,
      obj.skills, obj.Skills,
      obj.combatSkillProgress, obj.CombatSkillProgress,
      obj.skillProgress, obj.SkillProgress,
      obj.progress, obj.Progress,
    ];
    for (const c of cands) {
      if (!Array.isArray(c) || !c.length) continue;
      const first = c[0];
      if (typeof first !== "object" || !first) continue;
      const hasType = pick(first, "combatSkillType", "CombatSkillType", "skillType", "SkillType");
      const hasXp = pick(
        first,
        "totalExp", "TotalExp", "experience", "Experience",
        "exp", "Exp", "nextLevelExp", "NextLevelExp"
      );
      if (hasType || hasXp) return c;
    }
    return null;
  }
  function maybeIngestSkillProgress(obj) {
    const rows = skillRowsFrom(obj);
    if (rows) processCombatSkills(rows);
  }
  function processCombatSkills(skills) {
    if (!Array.isArray(skills)) return;
    const self = String(characterId() || "");
    let gained = 0;
    skills.forEach((row) => {
      if (!row || typeof row !== "object") return;
      const owner = pick(row, "characterId", "CharacterId", "character", "Character");
      if (isOtherOwner(owner, self)) return;
      const id = pick(row, "combatSkillType", "CombatSkillType", "skillType", "SkillType");
      if (!id) return;
      const total = xpTotalOf(row);
      const prev = state.combat.xpSeen[id];
      if (prev != null && total > prev) {
        const d = total - prev;
        state.combat.xpByType[id] = (state.combat.xpByType[id] || 0) + d;
        state.combat.xp += d;
        gained += d;
      }
      state.combat.xpSeen[id] = total;
      const cur = Number(pick(row, "experience", "Experience", "currentExp", "CurrentExp") ?? 0);
      const need = Number(pick(row, "nextLevelExp", "NextLevelExp") ?? 0);
      state.combat.xpRemain[id] = need > 0 ? Math.max(0, need - cur) : 0;
    });
    if (gained > 0) {
      console.log(`[FishIdle战斗] 技能经验 +${gained}，总经验 ${state.combat.xp}`);
      if (state.combat.active) renderCombatHud();
    }
  }
  function processCurrencyUpdated(arg) {
    if (!arg || arg.currencyType !== "Gold") return;
    const amount = Number(arg.amount);
    if (!Number.isFinite(amount)) return;
    state.combat.currentGold = amount;
    state.lastGold = amount; // v4.2.0 全职业：任何时刻都记住总金币
    // 如果战斗刚开始，还没有记录起始金币，就立刻记录
    if (state.combat.active && !state.combat.startGold) {
      state.combat.startGold = amount;
    }
    // 本场金币 = 当前总金币 - 起始总金币（这是个人本场收益）
    if (state.combat.startGold) {
      state.combat.gold = Math.max(0, state.combat.currentGold - state.combat.startGold);
    }
    if (state.combat.active) renderCombatHud();
  }
  function handleIncoming(msg) {
    if (!msg || msg.type !== 1 || !msg.target) return;
    const arg = (msg.arguments && msg.arguments[0]) || null;
    if (DEBUG) console.log("[FishIdle战斗][调试] 收到消息", msg.target, msg.target === "CombatTick" ? "" : arg);
    if (msg.target === "CombatPersonalProgress") {
      const skills = Array.isArray(arg) ? arg : skillRowsFrom(arg);
      if (skills) processCombatSkills(skills);
      if (state.combat.active) renderCombatHud();
      return;
    }
    if (msg.target === "CurrencyUpdated") {
      processCurrencyUpdated(arg);
      return;
    }
    if (msg.target === "CombatStarted") {
      if (!state.combat.active) startCombatMeter();
      else fetchPotionSlots(true);
      syncPlayersFromArg(arg);
      return;
    }
    if (msg.target === "CombatTick") {
      onCombatTick(arg);
      return;
    }
    if (msg.target === "PartyCombatState") {
      if (arg && (arg.players || arg.Players)?.length) {
        if (!state.combat.active) startCombatMeter();
        syncPlayersFromArg(arg);
        if (state.combat.active) renderCombatHud();
      }
      return;
    }
    // v4.2.0 全职业：EncounterEnded 也作为战斗结束信号，避免个别职业/场景收不到 CombatEnded
    if (msg.target === "CombatEnded" || msg.target === "EncounterEnded") {
      stopCombatMeter();
      return;
    }
    if (msg.target === "CombatPotionSlotsUpdated") {
      ingestPotionSlotsArg(arg);
      if (state.combat.active) renderCombatHud();
      return;
    }
    if (msg.target === "ChatHistory") {
      ingestChatHistory(arg);
      return;
    }
    if (msg.target === "ChatMessage") {
      ingestChatMessage(arg);
      return;
    }
    if (msg.target === "ChatMessageRecalled") {
      markChatRecalled(arg);
    }
    // v4.3.0 兜底：任何消息里出现技能进度结构都尝试摄入（xpSeen 去重，不会重复计算）
    if (msg.target !== "CombatPersonalProgress") maybeIngestSkillProgress(arg);
  }
  function sendHub(target, args) {
    const ws = state.ws;
    if (!ws || ws.readyState !== NativeWS.OPEN) return false;
    try {
      // v4.4.0：必须按 messagepack 协议编码发送，否则服务端解析不了（旧版发 JSON 文本会直接报错）
      const payload = [1, {}, null, target, (args || []).map(pascalize), []];
      ws.send(MP.encodeFrame(payload));
      return true;
    } catch (err) {
      console.warn("[FishIdle战斗] 发送失败", err);
      return false;
    }
  }
  function handleOutgoing(msg) {
    if (!msg || msg.type !== 1) return;
    if (msg.target === "StopCombat" || msg.target === "CancelPartyCombat") stopCombatMeter();
  }
  function attachSocket(ws) {
    if (!ws || (wrapped && wrapped.has(ws))) return;
    if (wrapped) wrapped.add(ws);
    state.ws = ws;
    if (ws.readyState === NativeWS.OPEN) state.hubFrameAt = Date.now();
    ws.addEventListener("open", () => {
      state.hubFrameAt = Date.now();
    });
    ws.addEventListener("message", (ev) => {
      state.hubFrameAt = Date.now(); // v4.4.0：能收到帧就说明连接是通的
      const data = ev.data;
      if (typeof Blob !== "undefined" && data instanceof Blob) {
        data
          .arrayBuffer()
          .then((buf) => parseFrames(new Uint8Array(buf)).forEach(handleIncoming))
          .catch(() => {});
        return;
      }
      parseFrames(data).forEach(handleIncoming);
    });
    ws.addEventListener("close", () => {
      if (state.ws === ws) state.ws = null;
    });
  }
  function hookWebSocket() {
    const origSend = NativeWS.prototype.send;
    NativeWS.prototype.send = function (data) {
      try {
        if (String(this.url || "").includes("/hubs/game")) {
          attachSocket(this);
          parseFrames(data).forEach(handleOutgoing);
        }
      } catch (_) {}
      return origSend.apply(this, arguments);
    };
    win.WebSocket = function (url, protocols) {
      const ws = protocols !== undefined ? new NativeWS(url, protocols) : new NativeWS(url);
      if (String(url).includes("/hubs/game")) attachSocket(ws);
      return ws;
    };
    win.WebSocket.prototype = NativeWS.prototype;
    win.WebSocket.CONNECTING = NativeWS.CONNECTING;
    win.WebSocket.OPEN = NativeWS.OPEN;
    win.WebSocket.CLOSING = NativeWS.CLOSING;
    win.WebSocket.CLOSED = NativeWS.CLOSED;
  }
  function parseLogAmount(entry) {
    const direct = pick(entry, "amount", "Amount", "value", "Value", "damage", "Damage", "heal", "Heal");
    if (direct != null && Number(direct) > 0) return Number(direct);
    const msg = String(pick(entry, "message", "Message") || "");
    let best = 0;
    const re = /(\d+(?:\.\d+)?)([KMB万亿])?/gi;
    let m;
    while ((m = re.exec(msg))) {
      let n = Number(m[1]);
      const u = (m[2] || "").toUpperCase();
      if (u === "K") n *= 1e3;
      else if (u === "M") n *= 1e6;
      else if (u === "B") n *= 1e9;
      else if (u === "万") n *= 1e4;
      else if (u === "亿") n *= 1e8;
      if (n > best) best = n;
    }
    return best;
  }
  function eventList(arg) {
    if (!arg) return [];
    const events = arg.events || arg.Events;
    if (Array.isArray(events)) return events;
    const log = arg.log || arg.Log;
    return Array.isArray(log) ? log : [];
  }
  function startCombatMeter() {
    if (state.combat.active) {
      renderCombatHud();
      return;
    }
    state.combat = emptyCombat(true);
    // v4.2.0 全职业：用最近一次已知总金币作为本场基准，避免战斗内迟迟不来 CurrencyUpdated 时“分均金币”恒为 0
    state.combat.startGold = state.lastGold || 0;
    state.combat.currentGold = state.lastGold || 0;
    state.potions.watch = {};
    ensureFighter(characterId(), "");
    fetchPotionSlots(true);
    renderCombatHud();
  }
  function stopCombatMeter() {
    if (!state.combat.active) return;
    state.combat.active = false;
    const hud = document.getElementById("fi-combat-hud");
    if (hud) paintIdleHud(hud);
    document.getElementById("fi-hit-rate")?.remove();
    document.querySelectorAll(".fi-skill-xph").forEach((n) => n.remove());
  }
  function resetCombatMeter(e) {
    e?.preventDefault();
    e?.stopPropagation();
    if (!state.combat.active) return;
    const prevFighters = state.combat.fighters;
    const prevOrder = state.combat.order.slice();
    state.combat = emptyCombat(true);
    state.combat.resetAt = Date.now();
    // v4.2.0 全职业：重置后同样以最近一次总金币作为新基准
    state.combat.startGold = state.lastGold || 0;
    state.combat.currentGold = state.lastGold || 0;
    state.combat.gold = 0;
    prevOrder.forEach((id) => ensureFighter(id, prevFighters[id]?.name, prevFighters[id]?.type));
    Object.values(state.potions.watch).forEach((w) => {
      w.used = 0;
      w.eta = 0;
      w.calcAt = 0;
    });
    renderCombatHud();
  }
  function characterId() {
    const url = state.ws?.url || "";
    const fromWs = String(url).match(/characterId=([^&]+)/i);
    if (fromWs) return decodeURIComponent(fromWs[1]);
    const fromPath = location.pathname.match(/\/game\/(\d+)/);
    return fromPath ? fromPath[1] : null;
  }
  function ingestPotionSlotsArg(arg) {
    if (!arg) return;
    const list = Array.isArray(arg)
      ? arg
      : arg.slots || arg.Slots || arg.items || arg.Items || [];
    if (!Array.isArray(list)) return;
    const now = Date.now();
    const started = state.combat.startedAt || now;
    list.forEach((raw) => {
      const slot = normalizePotionSlot(raw);
      if (!slot || slot.slotNumber == null) return;
      let w = state.potions.watch[slot.slotNumber];
      if (!w) {
        w = state.potions.watch[slot.slotNumber] = { qty: slot.qty, used: 0, eta: 0, calcAt: 0 };
      } else if (slot.qty < w.qty) {
        w.used += w.qty - slot.qty;
        w.qty = slot.qty;
        const elapsed = Math.max((now - started) / 1000, 1);
        if (w.used > 0) {
          w.eta = slot.qty * (elapsed / w.used);
          w.calcAt = now;
        }
      } else {
        w.qty = slot.qty;
      }
    });
    const next = list.map(normalizePotionSlot).filter(Boolean);
    if (next.length) state.potions.slots = next;
  }
  function normalizePotionSlot(row) {
    if (!row || typeof row !== "object") return null;
    const qty = Number(pick(row, "inventoryQuantity", "InventoryQuantity", "quantity", "Quantity") ?? 0);
    return {
      slotNumber: pick(row, "slotNumber", "SlotNumber"),
      name: String(pick(row, "itemName", "ItemName") || `槽${pick(row, "slotNumber", "SlotNumber") || ""}`),
      qty,
      unlocked: pick(row, "unlocked", "Unlocked") !== false,
      itemId: pick(row, "itemId", "ItemId"),
    };
  }
  function scrapeCombatPotionQty() {
    const nodes = [...document.querySelectorAll(".combat-potion-slots .potion-slot")];
    if (!nodes.length) return;
    const named = state.potions.slots.filter((s) => s.itemId);
    const qtys = [];
    nodes.forEach((el) => {
      const text = el.querySelector(".remaining-bottles")?.textContent || "";
      const m = text.match(/×\s*([\d.]+)/);
      if (m) qtys.push(Number(m[1]));
    });
    if (!qtys.length) return;
    if (named.length) {
      ingestPotionSlotsArg(named.map((s, i) => ({
        slotNumber: s.slotNumber,
        itemName: s.name,
        itemId: s.itemId,
        unlocked: s.unlocked,
        inventoryQuantity: qtys[i] != null ? qtys[i] : s.qty,
      })));
      return;
    }
    ingestPotionSlotsArg(qtys.map((qty, i) => ({
      slotNumber: i + 1,
      itemName: `槽${i + 1}`,
      itemId: i + 1,
      unlocked: true,
      inventoryQuantity: qty,
    })));
  }
  let lastPotionFetchAt = 0;
  async function fetchPotionSlots(force) {
    const now = Date.now();
    if (!force && now - lastPotionFetchAt < 2500) return;
    lastPotionFetchAt = now;
    const id = characterId();
    const token = localStorage.getItem("accessToken");
    if (!id || !token) return;
    try {
      const res = await fetch(`/api/characters/${id}/potion-slots/combat`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      ingestPotionSlotsArg(await res.json());
      if (state.combat.active) renderCombatHud();
    } catch (_) {}
  }
  function potionEta(slot) {
    const w = state.potions.watch[slot.slotNumber];
    if (!w || w.used <= 0 || !w.calcAt) return 0;
    return Math.max(0, w.eta - (Date.now() - w.calcAt) / 1000);
  }
  function shortPotionName(name) {
    return String(name || "")
      .replace(/香煎|炙烤|药水/g, "")
      .trim() || name;
  }
  function potionHudText() {
    const parts = [];
    state.potions.slots.forEach((slot) => {
      if (!slot || !slot.itemId || !slot.unlocked) return;
      if (slot.qty <= 0) return;
      const w = state.potions.watch[slot.slotNumber];
      const eta = potionEta(slot);
      let bit = `${shortPotionName(slot.name)}×${slot.qty}`;
      if (w && w.used > 0) bit += ` ${fmtEta(eta)}`;
      parts.push(bit);
    });
    return parts.length ? `药 ${parts.join(" · ")}` : "";
  }
  function gameInCombatUi() {
    if (document.querySelector(".combat-active-panel")) return true;
    const btn = [...document.querySelectorAll(".skill-entry")].find((el) =>
      (el.querySelector(".sk-name")?.textContent || "").trim() === "战斗区域"
    );
    if (!btn || !btn.querySelector(".sk-name")) return null;
    return btn.textContent.includes("进行中");
  }
  function ensureFighter(id, name, type) {
    if (id == null || id === "") return null;
    const key = String(id);
    let f = state.combat.fighters[key];
    if (!f) {
      f = state.combat.fighters[key] = {
        id: key,
        name: name || "",
        type: type || "", // v4.2.0 全职业：记录职业/战斗类型，组队时在分块上显示
        dealt: 0,
        taken: 0,
        healed: 0,
        deaths: 0,
        lastDeathAt: 0,
      };
      state.combat.order.push(key);
    } else {
      if (name && f.name !== name) f.name = name;
      if (type && f.type !== type) f.type = type;
    }
    return f;
  }
  function combatTypeOf(player) {
    return pick(
      player,
      "combatType", "CombatType",
      "class", "Class",
      "className", "ClassName",
      "playerClass", "PlayerClass"
    );
  }
  function syncPlayersFromArg(arg) {
    if (!arg) return;
    let players = arg.players || arg.Players;
    if (!Array.isArray(players)) {
      const st = arg.state || arg.State;
      players = st?.players || st?.Players;
      if (!Array.isArray(players) && st?.player) players = [st.player];
    }
    if (!Array.isArray(players) && arg.player) players = [arg.player];
    if (!Array.isArray(players)) return;
    players.forEach((p) => {
      ensureFighter(
        pick(p, "characterId", "CharacterId", "id", "Id"),
        pick(p, "name", "Name", "characterName", "CharacterName"),
        combatTypeOf(p)
      );
    });
  }
  function actorId(obj) {
    return pick(obj, "id", "Id", "characterId", "CharacterId");
  }
  function actorName(obj) {
    return pick(obj, "name", "Name", "characterName", "CharacterName");
  }
  function noteFighterDeath(fighter) {
    if (!fighter) return;
    const now = Date.now();
    if (now - (fighter.lastDeathAt || 0) < 2500) return;
    fighter.lastDeathAt = now;
    fighter.deaths += 1;
  }
  function noteDeath() {
    const self = ensureFighter(characterId(), "");
    noteFighterDeath(self);
  }
  function first2(text) {
    const t = String(text || "").trim();
    return t.slice(0, 2) || "??";
  }
  function isSelfActor(actor) {
    const self = String(characterId() || "");
    if (!self) return true;
    const id = actorId(actor);
    return id == null || String(id) === self;
  }
  function monsterListFrom(obj) {
    if (!obj || typeof obj !== "object") return [];
    const list = obj.monsters || obj.Monsters;
    return Array.isArray(list) ? list : [];
  }
  function syncMonstersFromArg(arg) {
    if (!arg) return;
    const st = arg.state || arg.State;
    const lists = [
      monsterListFrom(arg),
      monsterListFrom(st),
      monsterListFrom(st?.combatState || st?.CombatState),
    ];
    lists.forEach((list) => {
      list.forEach((m) => {
        const name = String(pick(m, "name", "Name") || "").trim();
        if (name) rememberMonster(name);
      });
    });
    scrapeMonsterNames();
  }
  function scrapeMonsterNames() {
    document.querySelectorAll(".combat-side--enemies .combat-member-card strong[title]").forEach((el) => {
      const name = String(el.getAttribute("title") || el.textContent || "").trim();
      if (name) rememberMonster(name);
    });
  }
  function rememberMonster(name) {
    if (!name) return;
    if (!state.combat.hitMonsters[name]) state.combat.hitMonsters[name] = true;
    ensureHitRow(name);
  }
  function isTickHitAbility(entry) {
    const ability = pick(entry, "ability", "Ability") || {};
    const kind = String(pick(ability, "kind", "Kind") || "").toLowerCase();
    return kind !== "dot" && kind !== "detonate";
  }
  function ensureHitRow(monsterName) {
    let row = state.combat.hitStats[monsterName];
    if (!row) {
      row = state.combat.hitStats[monsterName] = { hits: 0, misses: 0 };
    }
    return row;
  }
  function ingestHitChance(entry) {
    const type = String(pick(entry, "type", "Type") || "");
    if (type !== "hit" && type !== "miss") return;
    const source = pick(entry, "source", "Source");
    const target = pick(entry, "target", "Target");
    if (kindOf(source) !== "player" || !isSelfActor(source)) return;
    if (!isTickHitAbility(entry)) return;
    const monsterName = String(actorName(target) || "").trim();
    const targetKind = kindOf(target);
    if (targetKind && targetKind !== "monster") return;
    if (!monsterName) return;
    rememberMonster(monsterName);
    const row = ensureHitRow(monsterName);
    if (type === "hit") row.hits += 1;
    else row.misses += 1;
  }
  function hitRateLines() {
    scrapeMonsterNames();
    return Object.keys(state.combat.hitMonsters).map((monsterName) => {
      const row = state.combat.hitStats[monsterName];
      const hits = row?.hits || 0;
      const misses = row?.misses || 0;
      const n = hits + misses;
      const pct = n > 0 ? Math.round((hits / n) * 100) : 0;
      return `${first2(monsterName)}·${pct}%`;
    });
  }
  function paintHitRatePanel() {
    if (!state.combat.active) {
      document.getElementById("fi-hit-rate")?.remove();
      return;
    }
    injectStyle();
    const cards = document.querySelectorAll(".combat-side--allies .combat-member-card");
    const card = cards[cards.length - 1];
    if (!card) {
      document.getElementById("fi-hit-rate")?.remove();
      return;
    }
    let panel = document.getElementById("fi-hit-rate");
    if (!panel) {
      panel = document.createElement("div");
      panel.id = "fi-hit-rate";
      document.body.appendChild(panel);
    }
    const lines = hitRateLines();
    panel.textContent = "";
    lines.forEach((text) => {
      const line = document.createElement("div");
      line.className = "fi-hit-line";
      line.textContent = text;
      panel.appendChild(line);
    });
    const rect = card.getBoundingClientRect();
    panel.style.left = `${Math.round(rect.right + 8)}px`;
    panel.style.top = `${Math.round(rect.top)}px`;
  }
  function ingestEvent(entry) {
    const type = String(pick(entry, "type", "Type") || "");
    const source = pick(entry, "source", "Source");
    const target = pick(entry, "target", "Target");
    const sourceKind = kindOf(source);
    const targetKind = kindOf(target);
    if (type === "hit" || type === "miss") ingestHitChance(entry);
    if (type === "defeat") {
      if (targetKind === "player") noteFighterDeath(ensureFighter(actorId(target), actorName(target), combatTypeOf(target)));
      else noteDeath();
      return;
    }
    const amt = parseLogAmount(entry);
    if (type === "hit") {
      if (amt <= 0) return;
      if (sourceKind === "player") {
        const f = ensureFighter(actorId(source), actorName(source), combatTypeOf(source));
        if (f) f.dealt += amt;
      }
      if (targetKind === "player") {
        const f = ensureFighter(actorId(target), actorName(target), combatTypeOf(target));
        if (f) f.taken += amt;
      }
      return;
    }
    if (type === "heal") {
      if (amt > 0 && (sourceKind === "player" || !sourceKind)) {
        const f = ensureFighter(actorId(source) ?? characterId(), actorName(source), combatTypeOf(source));
        if (f) f.healed += amt;
      }
      return;
    }
    if (type === "damage" || type === "spell") {
      const f = ensureFighter(characterId(), "");
      if (f && amt) f.dealt += amt;
    } else if (type === "monsterDamage" || type === "monsterSpell") {
      const f = ensureFighter(characterId(), "");
      if (f && amt) f.taken += amt;
    }
  }
  function onCombatTick(arg) {
    if (!arg) return;
    if (!state.combat.active) startCombatMeter();
    syncPlayersFromArg(arg);
    syncMonstersFromArg(arg);
    eventList(arg).forEach(ingestEvent);
    maybeIngestSkillProgress(arg); // v4.3.0 战斗 tick 里也可能带技能进度
    const st = arg.state || arg.State;
    if (st) {
      maybeIngestSkillProgress(st);
      if (pick(st, "deadUntil", "DeadUntil")) noteDeath();
    }
    const players = st?.players || arg.players || arg.Players || [];
    if (Array.isArray(players)) {
      players.forEach((p) => {
        if (pick(p, "deadUntil", "DeadUntil")) {
          noteFighterDeath(ensureFighter(
            pick(p, "characterId", "CharacterId", "id", "Id"),
            pick(p, "name", "Name"),
            combatTypeOf(p)
          ));
        }
      });
    }
    if (arg.encounterEnded || arg.EncounterEnded) {
      stopCombatMeter();
      return;
    }
    renderCombatHud();
  }
  function combatRate(total) {
    const sec = Math.max((Date.now() - state.combat.startedAt) / 1000, 1);
    return total / sec;
  }
  function applyHudPos(hud, pos) {
    if (!pos) {
      hud.style.left = "50%";
      hud.style.top = "10px";
      hud.style.transform = "translateX(-50%)";
      return;
    }
    const w = hud.offsetWidth || 280;
    const h = hud.offsetHeight || 40;
    const x = Math.max(0, Math.min(window.innerWidth - w, pos.x));
    const y = Math.max(0, Math.min(window.innerHeight - h, pos.y));
    hud.style.left = x + "px";
    hud.style.top = y + "px";
    hud.style.transform = "none";
  }
  function bindHudDrag(hud) {
    if (hud.dataset.dragBound) return;
    hud.dataset.dragBound = "1";
    let dragging = false;
    let ox = 0;
    let oy = 0;
    hud.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      if (e.target.closest("button")) return;
      const rect = hud.getBoundingClientRect();
      dragging = true;
      ox = e.clientX - rect.left;
      oy = e.clientY - rect.top;
      hud.classList.add("dragging");
      try {
        hud.setPointerCapture(e.pointerId);
      } catch (_) {}
      e.preventDefault();
    });
    hud.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      applyHudPos(hud, { x: e.clientX - ox, y: e.clientY - oy });
    });
    const end = () => {
      if (!dragging) return;
      dragging = false;
      hud.classList.remove("dragging");
      const rect = hud.getBoundingClientRect();
      saveHudPos(rect.left, rect.top);
    };
    hud.addEventListener("pointerup", end);
    hud.addEventListener("pointercancel", end);
  }
  function ensureHud() {
    injectStyle();
    let hud = document.getElementById("fi-combat-hud");
    if (hud) return hud;
    if (!document.body) return null;
    hud = document.createElement("div");
    hud.id = "fi-combat-hud";
    hud.innerHTML = `
      <button type="button" class="fi-restore" title="显示战斗统计">战斗</button>
      <div class="fi-blocks"></div>
    `;
    document.body.appendChild(hud);
    hud.querySelector(".fi-restore").addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      saveHudHidden(false);
      applyHudHidden(hud);
    });
    applyHudPos(hud, state.hudPos);
    applyHudHidden(hud);
    bindHudDrag(hud);
    return hud;
  }
  function fighterList() {
    const selfId = String(characterId() || "");
    const list = state.combat.order
      .map((id) => state.combat.fighters[id])
      .filter(Boolean);
    if (selfId) {
      list.sort((a, b) => (String(a.id) === selfId ? 0 : 1) - (String(b.id) === selfId ? 0 : 1));
    }
    if (list.length) return list;
    const self = ensureFighter(characterId(), "");
    return self ? [self] : [];
  }
  function makeBlock() {
    const block = document.createElement("div");
    block.className = "fi-block";
    block.innerHTML = `
      <div class="fi-row fi-row-stats">
        <button type="button" class="fi-reset" title="重新开始统计">重置</button>
        <button type="button" class="fi-hide" title="隐藏浮窗">隐藏</button>
        <span class="fi-name"></span>
        <span class="fi-dps"></span>
        <span class="fi-taken"></span>
        <span class="fi-heal"></span>
        <span class="fi-xp"></span>
        <span class="fi-death"></span>
      </div>
      <div class="fi-row fi-row-potion"></div>
    `;
    block.querySelector(".fi-reset").addEventListener("click", resetCombatMeter);
    block.querySelector(".fi-hide").addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      saveHudHidden(true);
      applyHudHidden();
    });
    return block;
  }
  function renderCombatHud() {
    const hud = ensureHud();
    if (!hud) return;
    const wrap = hud.querySelector(".fi-blocks");
    if (!wrap) return;
    if (!state.combat.active) {
      paintIdleHud(hud);
      document.getElementById("fi-hit-rate")?.remove();
      document.querySelectorAll(".fi-skill-xph").forEach((n) => n.remove());
      return;
    }
    applyHudHidden(hud);
    clearIdleHud(wrap);
    const list = fighterList();
    const selfId = String(characterId() || "");
    // 尝试获取游戏界面上的真实战斗时长
    let elapsedSec = 0;
    const gameSec = getGameCombatSeconds();
    const scriptSec = Math.max((Date.now() - state.combat.startedAt) / 1000, 1);
    if (state.combat.resetAt && (Date.now() - state.combat.resetAt) < 10000) {
      elapsedSec = scriptSec;
    } else {
      elapsedSec = gameSec > 0 ? gameSec : scriptSec;
    }
    // 修复：state.combat.gold 现在是个人本场收益，直接除以分钟数即可，不需要再除以人数
    const goldPerMinPerPlayer = state.combat.gold / (elapsedSec / 60);
    list.forEach((f, i) => {
      const isSelf = !selfId || String(f.id) === selfId || (list.length === 1 && i === 0);
      let block = wrap.children[i];
      if (!block) {
        block = makeBlock();
        wrap.appendChild(block);
      }
      const resetBtn = block.querySelector(".fi-reset");
      const hideBtn = block.querySelector(".fi-hide");
      const nameEl = block.querySelector(".fi-name");
      resetBtn.style.display = isSelf ? "" : "none";
      hideBtn.style.display = isSelf ? "" : "none";
      // v4.2.0 全职业：分块上显示职业/战斗类型（近战/远程/魔法…），单人时也显示自己的职业
      const typeText = f.type ? (COMBAT_TYPE_CN[f.type] || f.type) : "";
      if (list.length > 1) {
        nameEl.textContent = [f.name || "", typeText].filter(Boolean).join(" · ");
        nameEl.style.display = "";
      } else {
        nameEl.textContent = typeText;
        nameEl.style.display = typeText ? "" : "none";
      }
      block.querySelector(".fi-dps").textContent = `秒伤 ${fmtGold(combatRate(f.dealt))}`;
      block.querySelector(".fi-taken").textContent = `承伤 ${fmtGold(combatRate(f.taken))}`;
      block.querySelector(".fi-heal").textContent = `回复 ${fmtGold(combatRate(f.healed))}`;
      const xpEl = block.querySelector(".fi-xp");
      const deathEl = block.querySelector(".fi-death");
      if (isSelf) {
        xpEl.style.display = "";
        deathEl.style.display = "";
        xpEl.textContent =
          `总经验 ${fmtGold(state.combat.xp || 0)} · ${fmtGold(combatRate(state.combat.xp || 0) * 3600)}/时` +
          ` · 分均金币 ${fmtGold(goldPerMinPerPlayer)}`;
        deathEl.textContent = `死亡 ${f.deaths || 0}`;
      } else {
        xpEl.style.display = "none";
        deathEl.style.display = "";
        deathEl.textContent = `死亡 ${f.deaths || 0}`;
      }
      const potionEl = block.querySelector(".fi-row-potion");
      potionEl.style.display = "";
      potionEl.textContent = isSelf ? (potionHudText() || "药 —") : "药 —";
    });
    while (wrap.children.length > list.length) wrap.lastChild.remove();
    paintCombatSkillXph();
    paintHitRatePanel();
  }
  function getGameCombatSeconds() {
    const els = document.querySelectorAll("div, span, p");
    for (const el of els) {
      if (el.children.length > 0) continue;
      const text = el.textContent.trim();
      if (!text.includes("击杀") || !text.includes("分")) continue;
      let m = text.match(/(\d+)分(\d+)秒/);
      if (m) return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
      m = text.match(/(\d+)分/);
      if (m) return parseInt(m[1], 10) * 60;
      m = text.match(/(\d+)秒/);
      if (m) return parseInt(m[1], 10);
    }
    return 0;
  }
  function paintCombatSkillXph() {
    const rows = document.querySelectorAll(".skill-entry--combat-sub");
    if (!state.combat.active || !rows.length) {
      document.querySelectorAll(".fi-skill-xph").forEach((n) => n.remove());
      return;
    }
    rows.forEach((row) => {
      const cn = row.querySelector(".sk-name")?.textContent?.trim();
      // v4.2.0 全职业：中英文名都试一遍，新增职业/技能类型也能匹配上
      const type =
        COMBAT_CN_TYPE[cn] ||
        Object.keys(COMBAT_TYPE_CN).find((k) => String(cn || "").toLowerCase() === k.toLowerCase());
      const gained = type ? (state.combat.xpByType[type] || 0) : 0;
      const perHour = combatRate(gained) * 3600;
      const remain = type ? (state.combat.xpRemain[type] || 0) : 0;
      let text = `${fmtGold(perHour)}/时`;
      if (perHour > 0 && remain > 0) {
        const eta = remain / (perHour / 3600);
        text += ` · ${fmtEta(eta)}`;
      }
      let el = row.querySelector(".fi-skill-xph");
      if (!el) {
        el = document.createElement("span");
        el.className = "fi-skill-xph";
        const level = row.querySelector(".sk-level");
        if (level) level.after(el);
        else row.querySelector(".sk-top")?.appendChild(el);
      }
      el.textContent = text;
      el.title = perHour > 0 && remain > 0 ? `按当前速度约 ${fmtEta(remain / (perHour / 3600))} 升1级` : "";
    });
  }
  function fmtEta(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "";
    if (seconds < 60) return `${Math.max(1, Math.round(seconds))}秒`;
    if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))}分`;
    if (seconds < 86400) {
      const h = seconds / 3600;
      return `${(h < 10 ? h.toFixed(1) : String(Math.round(h))).replace(/\.0$/, "")}时`;
    }
    const d = seconds / 86400;
    return `${(d < 10 ? d.toFixed(1) : String(Math.round(d))).replace(/\.0$/, "")}天`;
  }
  function fmtGold(n) {
    const sign = n < 0 ? "-" : "";
    const v = Math.abs(n);
    if (v >= 1e9) return sign + trimNum(v / 1e9) + "B";
    if (v >= 1e6) return sign + trimNum(v / 1e6) + "M";
    if (v >= 1e3) return sign + trimNum(v / 1e3) + "K";
    return sign + String(Math.round(n));
  }
  function trimNum(n) {
    return n.toFixed(1).replace(/\.0$/, "");
  }
  function chatChannelOf(arg) {
    return String(pick(arg, "channel", "Channel") || "world").toLowerCase();
  }
  function normalizeChatMessage(row) {
    if (!row || typeof row !== "object") return null;
    const id = pick(row, "id", "Id");
    return {
      id,
      channel: chatChannelOf(row),
      characterName: String(pick(row, "characterName", "CharacterName") || ""),
      message: pick(row, "message", "Message") ?? "",
      cards: pick(row, "cards", "Cards") || [],
      isRecalled: !!(pick(row, "isRecalled", "IsRecalled")),
      timestamp: pick(row, "timestamp", "Timestamp") || "",
    };
  }
  function ingestChatHistory(arg) {
    if (!arg) return;
    const channel = chatChannelOf(arg);
    const list = arg.messages || arg.Messages || [];
    state.chat[channel] = Array.isArray(list)
      ? list.map(normalizeChatMessage).filter(Boolean)
      : [];
  }
  function ingestChatMessage(arg) {
    const msg = normalizeChatMessage(arg);
    if (!msg || msg.id == null) return;
    const list = state.chat[msg.channel] || (state.chat[msg.channel] = []);
    const idx = list.findIndex((m) => m.id === msg.id);
    if (idx >= 0) list[idx] = msg;
    else list.push(msg);
    if (list.length > 200) list.splice(0, list.length - 200);
  }
  function markChatRecalled(arg) {
    const id = pick(arg, "id", "Id");
    if (id == null) return;
    Object.values(state.chat).forEach((list) => {
      const row = list.find((m) => m.id === id);
      if (row) row.isRecalled = true;
    });
  }
  function activeChatChannel() {
    const active = [...document.querySelectorAll(".chat-tab")].find((el) =>
      el.classList.contains("active")
    );
    const text = (active?.textContent || "").trim();
    if (text.startsWith("交易")) return "trade";
    if (text.startsWith("公会")) return "guild";
    if (text.startsWith("队伍")) return "party";
    return "world";
  }
  function formatChatTime(ts) {
    const d = ts ? new Date(ts) : null;
    if (!d || Number.isNaN(d.getTime())) return "";
    return d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  }
  function visibleChatMessages(channel) {
    return (state.chat[channel] || []).filter((m) => m.id > 0 && !m.isRecalled);
  }
  function matchRowMessage(row, channel, index) {
    const msgs = visibleChatMessages(channel);
    const name = row.querySelector(".chat-msg-name")?.textContent?.trim() || "";
    const time = row.querySelector(".chat-msg-time")?.textContent?.trim() || "";
    const byIndex = msgs[index];
    if (byIndex && (!name || byIndex.characterName === name)) return byIndex;
    return (
      msgs.find((m) => m.characterName === name && formatChatTime(m.timestamp) === time)
      || byIndex
      || null
    );
  }
  function toCardRefs(cards) {
    if (!Array.isArray(cards) || !cards.length) return null;
    const refs = cards.map((card) => {
      const type = pick(card, "type", "Type");
      if (type === "order") {
        const orderId = pick(card, "orderId", "OrderId");
        return orderId != null ? { type: "order", orderId } : card;
      }
      if (type === "item") {
        const itemId = pick(card, "itemId", "ItemId");
        if (itemId == null) return card;
        return {
          type: "item",
          itemId,
          enhancementLevel: pick(card, "enhancementLevel", "EnhancementLevel") ?? 0,
        };
      }
      if (type === "skill") {
        return {
          type: "skill",
          kind: pick(card, "kind", "Kind"),
          key: pick(card, "key", "Key"),
        };
      }
      return card;
    }).filter(Boolean);
    return refs.length ? refs : null;
  }
  function sendTargetOf(channel) {
    if (channel === "trade") return "SendTradeChat";
    if (channel === "guild") return "SendGuildChat";
    if (channel === "party") return "SendPartyChat";
    return "SendWorldChat";
  }
  function repeatMessage(msg, channel) {
    if (!msg || msg.isRecalled) return;
    const now = Date.now();
    if (now - state.lastRepeatAt < 800) return;
    const text = String(msg.message || "");
    const cards = toCardRefs(msg.cards);
    const plain = text.replaceAll(SLOT_CHAR, "").trim();
    if (!plain && !cards) return;
    const target = sendTargetOf(channel);
    // v4.4.0：与游戏客户端一致，SendWorldChat/SendTradeChat/SendGuildChat/SendPartyChat
    // 现在都是 (message, ?, cards, ?) 四个参数，且必须按 messagepack 编码发送。
    let ok = false;
    if (cards) {
      ok = sendHub(target, [text, null, cards, null]);
    } else {
      const fallback = text.split(SLOT_CHAR).reduce((out, part, i) => {
        const label = msg.cards[i]?.label || msg.cards[i]?.Label || "";
        return out + part + label;
      }, "");
      ok = sendHub(target, [fallback, null, null, null]);
    }
    if (ok) state.lastRepeatAt = now;
  }
  function copyVueScope(fromEl, toEl) {
    if (!fromEl) return;
    for (const attr of fromEl.attributes) {
      if (attr.name.startsWith("data-v-")) toEl.setAttribute(attr.name, attr.value);
    }
  }
  function paintRepeatButtons() {
    injectStyle();
    const rows = document.querySelectorAll(".chat-messages .chat-msg-item");
    rows.forEach((row) => {
      const bar = row.querySelector(".chat-msg-hover-btns");
      if (!bar) return;
      let btn = bar.querySelector(".fi-repeat-btn");
      if (!btn) {
        btn = document.createElement("button");
        btn.type = "button";
        btn.className = "chat-msg-hover-btn fi-repeat-btn";
        btn.title = "复读";
        btn.innerHTML = REPEAT_SVG;
        copyVueScope(bar.querySelector(".chat-msg-hover-btn"), btn);
        btn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          const item = e.currentTarget.closest(".chat-msg-item");
          if (!item) return;
          const rowsNow = [...document.querySelectorAll(".chat-messages .chat-msg-item")];
          const msg = matchRowMessage(item, activeChatChannel(), rowsNow.indexOf(item));
          if (msg) repeatMessage(msg, activeChatChannel());
        });
        bar.appendChild(btn);
      }
    });
  }
  function injectStyle() {
    if (document.getElementById("fi-combat-style")) return;
    const css = document.createElement("style");
    css.id = "fi-combat-style";
    css.textContent = `
      #fi-combat-hud {
        position: fixed;
        top: 10px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 2147483000;
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 0;
        background: none;
        border: none;
        font-size: 15px;
        font-weight: 800;
        letter-spacing: .02em;
        max-width: min(96vw, 1100px);
        cursor: grab;
        user-select: none;
        touch-action: none;
      }
      #fi-combat-hud .fi-blocks {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      #fi-combat-hud .fi-block {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 8px 14px;
        border-radius: 10px;
        background: rgba(8, 12, 18, .88);
        border: 1px solid #2a3548;
      }
      #fi-combat-hud .fi-row {
        display: flex;
        align-items: center;
        gap: 14px;
      }
      #fi-combat-hud .fi-row-stats {
        flex-wrap: nowrap;
        white-space: nowrap;
      }
      #fi-combat-hud .fi-row-potion {
        color: #c4b5fd;
        font-size: 14px;
        min-height: 1.2em;
        flex-wrap: wrap;
        white-space: normal;
      }
      #fi-combat-hud .fi-name { color: #93c5fd; }
      #fi-combat-hud .fi-idle {
        color: #999;
        text-align: center;
        padding: 10px;
      }
      #fi-combat-hud.dragging { cursor: grabbing; }
      #fi-combat-hud .fi-reset,
      #fi-combat-hud .fi-hide {
        cursor: pointer;
        color: #e2e8f0;
        background: #1e293b;
        border: 1px solid #475569;
        border-radius: 6px;
        padding: 1px 8px;
        font-size: 12px;
        font-weight: 700;
        letter-spacing: 0;
      }
      #fi-combat-hud .fi-reset:hover,
      #fi-combat-hud .fi-hide:hover { background: #334155; }
      #fi-combat-hud .fi-dps { color: #f87171; }
      #fi-combat-hud .fi-taken { color: #fbbf24; }
      #fi-combat-hud .fi-heal { color: #4ade80; }
      #fi-combat-hud .fi-xp { color: #60a5fa; }
      #fi-combat-hud .fi-death { color: #fda4af; }
      #fi-combat-hud .fi-potion { color: #c4b5fd; }
      #fi-combat-hud .fi-restore {
        display: none;
        align-self: flex-start;
        cursor: pointer;
        color: #cbd5e1;
        background: rgba(8, 12, 18, .88);
        border: 1px solid #2a3548;
        border-radius: 8px;
        padding: 4px 10px;
        font-size: 13px;
        font-weight: 700;
        letter-spacing: 0;
        pointer-events: auto;
      }
      #fi-combat-hud .fi-restore:hover { background: #1e293b; color: #e2e8f0; }
      .fi-skill-xph {
        color: #60a5fa;
        font-size: 11px;
        font-weight: 700;
        margin-left: 4px;
        white-space: nowrap;
      }
      .chat-msg:hover .fi-repeat-btn { opacity: 1; }
      .fi-repeat-btn { opacity: 0; }
      .fi-repeat-btn:hover { color: #58a6ff; }
      #fi-hit-rate {
        position: fixed;
        z-index: 40;
        pointer-events: none;
        display: flex;
        flex-direction: column;
        gap: 3px;
        max-width: 9.5em;
        font-size: 12px;
        font-weight: 700;
        line-height: 1.35;
        color: #cbd5e1;
        text-shadow: 0 1px 2px rgba(0,0,0,.75);
        white-space: nowrap;
      }
      #fi-hit-rate .fi-hit-line { letter-spacing: .02em; }
    `;
    (document.head || document.documentElement).appendChild(css);
  }
  setInterval(() => {
    if (!document.body) return;
    if (state.combat.active && gameInCombatUi() === false) stopCombatMeter();
    if (state.combat.active) {
      scrapeCombatPotionQty();
      fetchPotionSlots(false);
      renderCombatHud();
    } else {
      paintIdleHud(); // v4.4.0：未开战时也刷新连接/登录状态提示
    }
    paintRepeatButtons();
  }, 700);
})();
