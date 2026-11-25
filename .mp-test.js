// 临时测试：从用户脚本里抽出 msgpack 编解码 + 帧解析，用规范字节向量与往返测试校验
const fs = require("fs");
const path = require("path");

const FILE = path.join(__dirname, "FishIdle 战斗统计-4.3.0.js");
const src = fs.readFileSync(FILE, "utf8");

// 从 marker 起做括号配对，抽出整个函数/常量定义
function sliceFrom(marker, openChar, closeChar) {
  const start = src.indexOf(marker);
  if (start < 0) throw new Error("找不到标记: " + marker);
  let i = src.indexOf(openChar, start);
  let depth = 0;
  for (; i < src.length; i++) {
    const c = src[i];
    const p = src[i - 1];
    if (c === '"' || c === "'" || c === "`") {
      const quote = c;
      i++;
      while (i < src.length && src[i] !== quote) {
        if (src[i] === "\\") i++;
        i++;
      }
      continue;
    }
    if (c === openChar) depth++;
    else if (c === closeChar) {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error("括号不配对: " + marker);
}

const pieces = [
  sliceFrom("const MP = (() => {", "{", "}") + ")();",
  sliceFrom("function firstLower(key) {", "{", "}"),
  sliceFrom("function firstUpper(key) {", "{", "}"),
  sliceFrom("function mapKeys(value, fn) {", "{", "}"),
  sliceFrom("function camelize(value) {", "{", "}"),
  sliceFrom("function pascalize(value) {", "{", "}"),
  sliceFrom("function hubMessageOf(raw) {", "{", "}"),
  sliceFrom("function parseFrames(raw) {", "{", "}"),
  sliceFrom("function parseTextFrames(raw) {", "{", "}"),
  sliceFrom("function parseBinaryFrames(bytes) {", "{", "}"),
];
const api = new Function(
  'const RS = "\\x1e";\n' +
    pieces.join("\n") +
    "\nreturn { MP, camelize, pascalize, hubMessageOf, parseFrames, parseTextFrames, parseBinaryFrames };"
)();
const { MP, parseFrames, pascalize } = api;

let pass = 0;
const fails = [];
function eq(actual, expected, label) {
  const a = JSON.stringify(actual, (k, v) => (v instanceof Uint8Array ? Array.from(v) : v));
  const b = JSON.stringify(expected, (k, v) => (v instanceof Uint8Array ? Array.from(v) : v));
  if (a === b) pass++;
  else fails.push(`${label}\n  期望 ${b}\n  实际 ${a}`);
}
function bytes(arr) {
  return new Uint8Array(arr);
}
function dec(arr) {
  return MP.decodeFrames(bytes(arr));
}
function frame(payloadArr) {
  const body = bytes(payloadArr);
  return Array.from(MP.encodeFrame(MP.decodeFrames(new Uint8Array(concatLen(body)))[0]));
}
function concatLen(body) {
  const out = [];
  let n = body.length;
  do {
    let b = n & 0x7f;
    n = Math.floor(n / 128);
    if (n > 0) b |= 0x80;
    out.push(b);
  } while (n > 0);
  return out.concat(Array.from(body));
}

// ---------- 1. 规范字节向量：解码 ----------
eq(dec([0x02, 0x81, 0xa1, 0x61, 0x01]), [{ a: 1 }], "fixmap {a:1}");
eq(dec([0x03, 0x93, 0x01, 0xa1, 0x62, 0xc0]), [[1, "b", null]], "fixarray [1,'b',null]");
eq(dec([0x09, 0xcb, 0x40, 0x09, 0x21, 0xfb, 0x54, 0x44, 0x2d, 0x18]), [3.141592653589793], "float64 π");
eq(dec([0x03, 0xcd, 0x01, 0x00]), [256], "uint16 256");
eq(dec([0x05, 0xce, 0x00, 0x0f, 0x42, 0x40]), [1000000], "uint32 1e6");
eq(dec([0x05, 0xd2, 0xff, 0xff, 0xff, 0xff]), [-1], "int32 -1");
eq(dec([0x01, 0xe0]), [-32], "negative fixint -32");
eq(dec([0x01, 0xff]), [-1], "negative fixint -1");
eq(dec([0x01, 0xc3]), [true], "true");
eq(dec([0x01, 0xc0]), [null], "nil");
eq(dec([0x09, 0xd3, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]), [-1], "int64 -1");
eq(dec([0x09, 0xcf, 0x00, 0x00, 0x00, 0x01, 0x2a, 0x05, 0xf2, 0x00]), [5000000000], "uint64 5e9");
// str8 中文（“小鱼” = e5 b0 8f e9 b1 bc）
eq(dec([0x07, 0xd9, 0x06, 0xe5, 0xb0, 0x8f, 0xe9, 0xb1, 0xbc]), ["小鱼"], "str8 中文");
// bin8
eq(dec([0x04, 0xc4, 0x02, 0xaa, 0xbb]), [bytes([0xaa, 0xbb])], "bin8");
// ext -1 时间戳（4 字节秒）
eq(
  dec([0x06, 0xd6, 0xff, 0x00, 0x00, 0x00, 0x00]).map((d) => d.toISOString()),
  ["1970-01-01T00:00:00.000Z"],
  "timestamp32"
);
// array16（20 个元素）
const twenty = [0x16, 0xdc, 0x00, 0x14].concat(new Array(20).fill(0x07));
eq(dec(twenty), [new Array(20).fill(7)], "array16 x20");

// ---------- 2. 编码：字节精确 ----------
eq(Array.from(MP.encodeFrame(null)), [0x01, 0xc0], "encode nil 帧");
eq(Array.from(MP.encodeFrame(1)), [0x01, 0x01], "encode 1");
eq(Array.from(MP.encodeFrame("a")), [0x02, 0xa1, 0x61], "encode 'a'");
eq(Array.from(MP.encodeFrame([1, "b", null])), [0x05, 0x93, 0x01, 0xa1, 0x62, 0xc0], "encode [1,'b',null]");
eq(Array.from(MP.encodeFrame(-1)), [0x01, 0xff], "encode -1");
eq(Array.from(MP.encodeFrame(256)), [0x03, 0xcd, 0x01, 0x00], "encode 256");
eq(Array.from(MP.encodeFrame(1000000)), [0x05, 0xce, 0x00, 0x0f, 0x42, 0x40], "encode 1e6");
eq(Array.from(MP.encodeFrame(5000000000)), [0x09, 0xcf, 0x00, 0x00, 0x00, 0x01, 0x2a, 0x05, 0xf2, 0x00], "encode 5e9");
eq(Array.from(MP.encodeFrame(1.5)), [0x09, 0xcb, 0x3f, 0xf8, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00], "encode 1.5");
eq(frame([0x93, 0x01, 0xa1, 0x62, 0xc0]), [0x05, 0x93, 0x01, 0xa1, 0x62, 0xc0], "编码与手工帧一致");

// ---------- 3. 往返 ----------
const sample = {
  events: [
    { type: "hit", amount: 1234.5, source: { kind: "player", id: 94, name: "小鱼" }, target: { kind: "monster", name: "珊瑚蟹" } },
    { type: "miss", ability: { kind: "dot" } },
  ],
  gold: 5000000000,
  deadUntil: new Date("2026-10-04T10:04:57.207Z"),
  flags: [true, false, null],
  negative: -12345,
  tiny: -1,
  big: 9007199254740991,
  bin: new Uint8Array([1, 2, 3]),
};
const roundTripped = MP.decodeFrames(MP.encodeFrame(sample))[0];
eq(
  JSON.parse(JSON.stringify(roundTripped, (k, v) => (v instanceof Uint8Array ? Array.from(v) : v))),
  JSON.parse(JSON.stringify(sample, (k, v) => (v instanceof Date ? v.toISOString() : v instanceof Uint8Array ? Array.from(v) : v))),
  "往返（嵌套 + 中文 + 浮点 + 大整数 + bin）"
);

// ---------- 4. 完整 hub 帧 → parseFrames ----------
const tick = [
  1,
  {},
  null,
  "CombatTick",
  [
    {
      Events: [
        { Type: "hit", Amount: 512, Source: { Kind: "player", Id: 94, Name: "小鱼" }, Target: { Kind: "monster", Name: "珊瑚蟹" } },
        { Type: "defeat", Target: { Kind: "monster", Name: "珊瑚蟹" } },
      ],
      CharacterId: 94,
      Monsters: [{ Name: "珊瑚蟹" }],
      EncounterEnded: false,
    },
  ],
  [],
];
const frames = MP.encodeFrame(tick);
const msgs = parseFrames(frames);
eq(msgs.length, 1, "hub 帧条数");
eq(msgs[0].type, 1, "hub 消息 type");
eq(msgs[0].target, "CombatTick", "hub 消息 target");
eq(msgs[0].arguments[0].events.length, 2, "events 已 camelCase");
eq(msgs[0].arguments[0].events[0].type, "hit", "event.type");
eq(msgs[0].arguments[0].events[0].amount, 512, "event.amount");
eq(msgs[0].arguments[0].events[0].target.kind, "monster", "target.kind");
eq(msgs[0].arguments[0].characterId, 94, "characterId camelCase");

// ---------- 5. 一帧内多条消息 + 文本帧 ----------
const two = new Uint8Array([...MP.encodeFrame([1, {}, null, "A", [1]]), ...MP.encodeFrame([1, {}, null, "B", [2]])]);
eq(parseFrames(two).map((m) => m.target), ["A", "B"], "同帧多消息");
eq(parseFrames('{"type":1,"target":"X","arguments":[1]}\x1e').map((m) => m.target), ["X"], "文本帧（旧 JSON 协议）");
eq(parseFrames("{}\x1e"), [], "握手响应 {} 被忽略");
eq(parseFrames('{"protocol":"messagepack","version":2}\x1e').map((m) => m.protocol), ["messagepack"], "握手请求");
eq(parseFrames(frames.buffer.slice(frames.byteOffset, frames.byteOffset + frames.byteLength)).length, 1, "ArrayBuffer 输入");
eq(parseFrames(bytes([0x7f, 0x01, 0x02])), [], "不完整帧不抛异常");

// ---------- 6. 发送端编码（聊天复读）----------
const sent = pascalize([{ type: "item", itemId: 5, enhancementLevel: 0 }]);
eq(sent, [{ Type: "item", ItemId: 5, EnhancementLevel: 0 }], "pascalize 卡片");
const invocation = MP.decodeFrames(
  MP.encodeFrame([1, {}, null, "SendWorldChat", ["你好\uFFFC", null, pascalize([{ type: "item", itemId: 5 }]), null], []])
)[0];
eq(invocation[0], 1, "invocation type");
eq(invocation[3], "SendWorldChat", "invocation target");
eq(invocation[4].length, 4, "invocation 参数个数");
eq(invocation[4][2][0].ItemId, 5, "invocation 卡片 PascalCase");

console.log(`通过 ${pass} 项，失败 ${fails.length} 项`);
if (fails.length) {
  fails.forEach((f) => console.log("✗ " + f));
  process.exit(1);
}
console.log("全部通过 ✅");
