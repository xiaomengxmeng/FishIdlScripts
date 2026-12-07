// 渔舍一键收藏：纯逻辑测试（不依赖浏览器）
// 运行：node ".lodge-fav-test.js"
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const FILE = path.join(__dirname, "FishIdleHomeMaterials.user.js");
const src = fs.readFileSync(FILE, "utf8");

const storage = new Map();
const noop = () => 0;
const sandbox = {
  console: { log: () => {}, warn: () => {}, error: () => {} },
  localStorage: {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  },
  document: {
    readyState: "complete",
    body: null,
    addEventListener() {},
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    getElementById() {
      return null;
    },
    createElement() {
      return { style: {}, setAttribute() {}, appendChild() {}, querySelector() { return null; }, querySelectorAll() { return []; } };
    },
  },
  setInterval: noop,
  setTimeout: noop,
  clearTimeout: noop,
  addEventListener() {},
  removeEventListener() {},
  MutationObserver: class {
    observe() {}
    disconnect() {}
  },
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: "lodge-fav.js" });

const api = sandbox.__FISHIDLE_LODGE_FAV__;
if (!api) {
  console.error("✗ 脚本没有暴露测试 API");
  process.exit(1);
}

const store = {
  inventory: [
    { itemId: 1, name: "铁矿", quantity: 50, enhancementLevel: 0 },
    { itemId: 2, name: "铁锭", quantity: 2, enhancementLevel: 0 },
    { itemId: 9, name: "强化铁锭", quantity: 7, enhancementLevel: 3 },
  ],
  craftingRecipes: [
    {
      id: 10,
      profession: "Smithing",
      craftedItemId: 2,
      craftedItemName: "铁锭",
      resultQuantity: 1,
      ingredients: [{ itemId: 1, name: "铁矿", quantity: 2 }],
    },
    {
      id: 11,
      profession: "Artisan",
      craftedItemId: 3,
      craftedItemName: "木板",
      resultQuantity: 2,
      ingredients: [{ itemId: 4, name: "原木", quantity: 3 }],
    },
  ],
  resources: [
    { id: 20, name: "铁矿", skillType: "Mining", baseYield: 3, itemId: 1 },
    { id: 21, name: "原木", skillType: "Logging", baseYield: 2, itemId: 4 },
  ],
};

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

// ---- 数字解析 ----
eq(api.parseNum("1.2K"), 1200, "parseNum 1.2K");
eq(api.parseNum("5,000"), 5000, "parseNum 5,000");
eq(api.parseNum("2.5M"), 2500000, "parseNum 2.5M");
ok(Number.isNaN(api.parseNum("没有数字")), "parseNum 无数字返回 NaN");
eq(api.numsIn("已存入 1,200 / 3,000，拥有 800").join(","), "1200,3000,800", "numsIn 多个数字");

// ---- 目录映射 ----
const cat = api.buildCatalog(store);
const hitRecipe = cat.lookup("铁锭", 2);
eq(hitRecipe.recipe?.id, 10, "按名称/ID 找到制造配方");
ok(!hitRecipe.resource, "有配方时不返回采集资源");
const hitRes = cat.lookup("原木", 4);
ok(!hitRes.recipe, "原木没有配方");
eq(hitRes.resource?.id, 21, "原木映射到采集资源");
eq(cat.lookup("名字对不上", 2).recipe?.id, 10, "按物品 ID 回退匹配配方");

// ---- 采集产量 ----
eq(api.gatherYield({ baseYield: 3 }), 3, "gatherYield 优先 baseYield");
eq(api.gatherYield({ yieldMin: 2, yieldMax: 4 }), 3, "gatherYield 用区间中值");
eq(api.gatherYield({}), 1, "gatherYield 兜底 1");

// 概率产量：棉花可能一次只出 1 个，采集次数按 yieldMin 保底
const cottonStore = {
  inventory: [],
  craftingRecipes: [],
  resources: [{ id: 210, name: "棉花", itemId: 21, skillType: "Gathering", baseYield: 2, yieldMin: 1, yieldMax: 2 }],
};
const cottonCat = api.buildCatalog(cottonStore);
eq(api.gatherYieldMin(cottonStore.resources[0]), 1, "棉花保底每次 1 个");
eq(api.gatherYield(cottonStore.resources[0]), 1.5, "棉花平均每次 1.5 个");
const cottonFav = api.favoriteFor({ name: "棉花", net: 780 }, cottonCat);
eq(cottonFav.count, 780, "需 780 棉花，按保底 1 个/次 = 780 次");
eq(
  api.countOf({ ...cottonFav, count: 390, need: 780 }, cottonCat),
  780,
  "旧收藏的 390 次也会按 yieldMin 重新推导为 780 次"
);
const legacyCotton = { kind: "Gathering", id: 210, name: "棉花", count: 390 };
eq(api.needOf(legacyCotton, cottonCat), 780, "旧次数按 baseYield 2 反推需要 780 件");
eq(api.countOf(legacyCotton, cottonCat), 780, "旧收藏按保底 1 个/次重算为 780 次");

// ---- 直接材料折算 ----
const directIron = api.favoriteFor({ name: "铁锭", net: 10 }, cat);
eq(directIron.kind, "Crafting", "铁锭收藏为制造");
eq(directIron.count, 10, "铁锭 10 件 = 10 次");
const directWood = api.favoriteFor({ name: "木板", net: 5 }, cat);
eq(directWood.count, 3, "木板每 2 件一次，5 件 = 3 次");
const directLog = api.favoriteFor({ name: "原木", net: 15 }, cat);
eq(directLog.kind, "Gathering", "原木收藏为采集");
eq(directLog.count, 8, "原木每次 2 个，15 个 = 8 次");
eq(api.favoriteFor({ name: "未知物品", net: 1 }, cat), null, "无来源返回 null");

// ---- 全链条 ----
const chain = api.computeChain(
  [
    { name: "铁锭", qty: 10 },
    { name: "木板", qty: 5 },
  ],
  store,
  cat
);
const byName = new Map(chain.map((r) => [r.name, r]));
eq(byName.get("铁锭").net, 10, "铁锭缺口 10（背包 2 不重复扣）");
eq(byName.get("木板").net, 5, "木板缺口 5");
eq(byName.get("铁矿").net, 0, "铁矿库存 50 足够，缺口 0");
eq(byName.get("原木").net, 9, "木板 5 件要造 3 次，共需原木 9");
eq(byName.get("强化铁锭"), undefined, "强化物品不计入库存/不产生行");

const chainFavs = [...chain]
  .reverse()
  .filter((r) => r.net > 0)
  .map((r) => api.favoriteFor(r, cat))
  .filter(Boolean);
eq(chainFavs.map((f) => f.name).join(","), "原木,木板,铁锭", "全链条从原料到成品排序");
eq(chainFavs.find((f) => f.name === "原木").count, 5, "全链条原木 5 次（9 个）");
eq(chainFavs.find((f) => f.name === "木板").count, 3, "全链条木板 3 次");
eq(chainFavs.find((f) => f.name === "铁锭").count, 10, "全链条铁锭 10 次");

// ---- 分组：每个渔舍材料一组，组内采集 → 制作 ----
const directGroups = api.buildBatch(
  [
    { name: "铁锭", gap: 10 },
    { name: "木板", gap: 5 },
  ],
  store,
  cat,
  "direct"
);
eq(directGroups.groups.map((g) => g.label).join(","), "铁锭,木板", "直接材料按材料分组");
eq(directGroups.groups[0].items[0].count, 10, "直接材料组内铁锭数量");
eq(directGroups.groups[1].items[0].count, 3, "直接材料组内木板数量");

const chainGroups = api.buildBatch(
  [
    { name: "铁锭", gap: 10 },
    { name: "木板", gap: 5 },
  ],
  store,
  cat,
  "chain"
);
eq(chainGroups.groups.map((g) => g.label).join(","), "铁锭,木板", "全链条按材料分组");
eq(chainGroups.groups[0].items.map((f) => f.name).join(","), "铁锭", "铁锭组：铁矿库存足够，只留成品");
eq(chainGroups.groups[1].items.map((f) => f.name).join(","), "原木,木板", "木板组内先采集后制作");

// 共用原料只归第一组
const sharedStore = {
  inventory: [],
  craftingRecipes: [
    {
      id: 10, profession: "Smithing", craftedItemId: 2, craftedItemName: "铁锭",
      resultQuantity: 1, ingredients: [{ itemId: 1, name: "铁矿", quantity: 2 }],
    },
    {
      id: 12, profession: "Smithing", craftedItemId: 5, craftedItemName: "铁钉",
      resultQuantity: 1, ingredients: [{ itemId: 1, name: "铁矿", quantity: 1 }],
    },
  ],
  resources: [{ id: 20, name: "铁矿", skillType: "Mining", baseYield: 3, itemId: 1 }],
};
const sharedCat = api.buildCatalog(sharedStore);
const sharedGroups = api.buildBatch(
  [
    { name: "铁锭", gap: 10 },
    { name: "铁钉", gap: 5 },
  ],
  sharedStore,
  sharedCat,
  "chain"
);
eq(sharedGroups.groups.map((g) => g.label).join(","), "铁锭 / 铁钉", "依赖树相交的材料合并为同一组");
eq(sharedGroups.groups[0].items.map((f) => f.name).join(","), "铁矿,铁钉,铁锭", "合并组内原料在前，共用铁矿只出现一次");
eq(sharedGroups.groups[0].items[0].count, 9, "共用铁矿 25 个 / 每次 3 个 = 9 次");

// 木材链：原木 → 木棍 / 木板 应在一组；亚麻链：亚麻 → 亚麻线 → 亚麻布 应在一组
const woodLinenStore = {
  inventory: [],
  craftingRecipes: [
    {
      id: 30, profession: "Artisan", craftedItemId: 31, craftedItemName: "木板",
      resultQuantity: 1, ingredients: [{ itemId: 4, name: "原木", quantity: 1 }],
    },
    {
      id: 32, profession: "Artisan", craftedItemId: 33, craftedItemName: "木棍",
      resultQuantity: 1, ingredients: [{ itemId: 4, name: "原木", quantity: 2 }],
    },
    {
      id: 40, profession: "Tailoring", craftedItemId: 41, craftedItemName: "亚麻线",
      resultQuantity: 1, ingredients: [{ itemId: 6, name: "亚麻", quantity: 1 }],
    },
    {
      id: 42, profession: "Tailoring", craftedItemId: 43, craftedItemName: "亚麻布",
      resultQuantity: 1, ingredients: [{ itemId: 41, name: "亚麻线", quantity: 2 }],
    },
    {
      // 同时用到木材和亚麻的成品：不能反过来把两条链连成一组
      id: 60, profession: "Artisan", craftedItemId: 61, craftedItemName: "织布机",
      resultQuantity: 1, ingredients: [
        { itemId: 31, name: "木板", quantity: 2 },
        { itemId: 43, name: "亚麻布", quantity: 1 },
      ],
    },
  ],
  resources: [
    { id: 50, name: "原木", skillType: "Logging", baseYield: 1, itemId: 4 },
    { id: 51, name: "亚麻", skillType: "Gathering", baseYield: 1, itemId: 6 },
  ],
};
const woodLinenCat = api.buildCatalog(woodLinenStore);
const woodLinen = api.buildBatch(
  [
    { name: "木板", gap: 5 },
    { name: "木棍", gap: 10 },
    { name: "亚麻布", gap: 4 },
    { name: "亚麻线", gap: 3 },
  ],
  woodLinenStore,
  woodLinenCat,
  "chain"
);
eq(woodLinen.groups.map((g) => g.label).join(" | "), "木板 / 木棍 | 亚麻", "木材链与亚麻链各自成组");
eq(
  woodLinen.groups[0].items.map((f) => f.name).join(","),
  "原木,木棍,木板",
  "木材组：原木、木棍、木板同组且原料在前"
);
eq(
  woodLinen.groups[1].items.map((f) => f.name).join(","),
  "亚麻,亚麻线,亚麻布",
  "亚麻组：亚麻、亚麻线、亚麻布同组且原料在前"
);
eq(woodLinen.groups[0].items[0].count, 25, "木材链原木 25 个");
eq(woodLinen.groups[1].items[0].count, 11, "亚麻链亚麻 11 个");

// 动态分组：面板渲染时按当前配方重新连链，跨批次也能合并
const dynFavs = [
  { kind: "Gathering", id: 50, prof: "Logging", name: "原木", count: 25 },
  { kind: "Crafting", id: 33, prof: "Artisan", name: "木棍", count: 10 },
  { kind: "Crafting", id: 31, prof: "Artisan", name: "木板", count: 5 },
  { kind: "Gathering", id: 51, prof: "Gathering", name: "亚麻", count: 11 },
  { kind: "Crafting", id: 41, prof: "Tailoring", name: "亚麻线", count: 11 },
  { kind: "Crafting", id: 43, prof: "Tailoring", name: "亚麻布", count: 4 },
];
const dynGroups = api.groupFavorites(dynFavs, woodLinenCat);
eq(dynGroups.map((g) => g.label).join(" | "), "木板 / 木棍 | 亚麻布", "动态分组连成木材链和亚麻链");
eq(dynGroups.length, 2, "同时用到木材和亚麻的成品不会把两条链连成一组");
eq(dynGroups[0].items.map((f) => f.name).join(","), "原木,木板,木棍", "动态木材组原料在前");
eq(dynGroups[1].items.map((f) => f.name).join(","), "亚麻,亚麻线,亚麻布", "动态亚麻组原料在前");
const src1 = api.currentSourceKey([{ name: "木板", req: 5 }]);
const src2 = api.currentSourceKey([{ name: "棉布", req: 10 }]);
ok(src1.startsWith("plan:") && src2.startsWith("plan:"), "识别不到子建筑时用成本清单指纹");
ok(src1 !== src2, "不同子建筑的成本清单不会互相覆盖");

// 共用同一种原料仍然要合并成一组
const sharedDyn = api.groupFavorites(
  [
    { kind: "Crafting", id: 2, prof: "Smithing", name: "铁锭", count: 10 },
    { kind: "Crafting", id: 5, prof: "Smithing", name: "铁钉", count: 5 },
  ],
  sharedCat
);
eq(sharedDyn.length, 1, "铁锭和铁钉共用铁矿，仍合并为一组");
eq(sharedDyn[0].items.map((f) => f.name).join(","), "铁钉,铁锭", "共用原料组按成品名显示");

// 同类分组相邻：锻造（铜→铁）在裁缝（亚麻布→丝绸）之前
const categoryStore = {
  inventory: [],
  craftingRecipes: [
    { id: 15, profession: "Smithing", craftedItemId: 10015, craftedItemName: "铜锭", resultQuantity: 1, ingredients: [{ name: "铜矿石", quantity: 2 }] },
    { id: 16, profession: "Smithing", craftedItemId: 10016, craftedItemName: "铁锭", resultQuantity: 1, ingredients: [{ name: "铁矿石", quantity: 2 }] },
    { id: 30, profession: "Tailoring", craftedItemId: 10030, craftedItemName: "亚麻布", resultQuantity: 2, ingredients: [{ name: "亚麻线", quantity: 3 }] },
    { id: 31, profession: "Tailoring", craftedItemId: 10031, craftedItemName: "丝绸", resultQuantity: 2, ingredients: [{ name: "蚕丝", quantity: 3 }] },
  ],
  resources: [
    { id: 11, itemId: 11, name: "铜矿石", skillType: "Mining", tier: 1, baseYield: 3 },
    { id: 12, itemId: 12, name: "铁矿石", skillType: "Mining", tier: 2, baseYield: 3 },
    { id: 31, itemId: 31, name: "蚕茧", skillType: "Gathering", tier: 3, baseYield: 1 },
  ],
};
const categoryApi = {
  nameById: new Map([
    [11, "铜矿石"], [12, "铁矿石"], [31, "蚕茧"],
    [10015, "铜锭"], [10016, "铁锭"], [10030, "亚麻布"], [10031, "丝绸"],
  ]),
  itemById: new Map([
    [10015, { itemId: 10015, name: "铜锭", tier: 1 }],
    [10016, { itemId: 10016, name: "铁锭", tier: 2 }],
    [10030, { itemId: 10030, name: "亚麻布", tier: 2 }],
    [10031, { itemId: 10031, name: "丝绸", tier: 3 }],
  ]),
  recipes: [],
};
const categoryCat = api.buildCatalog(categoryStore, categoryApi);
const categoryGroups = api.groupFavorites(
  [
    { kind: "Crafting", id: 31, prof: "Tailoring", name: "丝绸", count: 1, need: 1 },
    { kind: "Crafting", id: 16, prof: "Smithing", name: "铁锭", count: 1, need: 1 },
    { kind: "Crafting", id: 15, prof: "Smithing", name: "铜锭", count: 1, need: 1 },
    { kind: "Crafting", id: 30, prof: "Tailoring", name: "亚麻布", count: 1, need: 1 },
  ],
  categoryCat
);
eq(
  categoryGroups.map((g) => g.label).join(","),
  "铜锭,铁锭,亚麻布,丝绸",
  "同职业相邻，同类按阶级排序"
);

// ---- 桦木回归：配方原料只有 itemId、没有 name 时，用 /api/items 的 nameById 补全 ----
const birchStore = {
  inventory: [{ itemId: 2, name: null, quantity: 5, enhancementLevel: 0 }],
  craftingRecipes: [
    {
      id: 9, profession: "Artisan", craftedItemId: 10009, resultQuantity: 2,
      ingredients: [{ itemId: 2, quantity: 1 }],
    },
    {
      id: 2, profession: "Artisan", craftedItemId: 10002, resultQuantity: 2,
      ingredients: [{ itemId: 2, quantity: 1 }],
    },
  ],
  resources: [{ id: 200, name: null, itemId: 2, skillType: "Logging", baseYield: 1, locationId: 1 }],
};
const fakeApi = {
  nameById: new Map([
    [2, "桦木"],
    [10002, "桦木棍"],
    [10009, "桦木板"],
  ]),
  recipes: [],
};
const noApiCat = api.buildCatalog(birchStore);
const noApiChain = api.computeChain(
  [{ name: "桦木板", qty: 50 }, { name: "桦木棍", qty: 20 }],
  birchStore,
  noApiCat
);
eq(noApiChain.some((r) => r.name === "桦木"), false, "旧问题：只有 itemId 时展开不到基础桦木");

const birchCat = api.buildCatalog(birchStore, fakeApi);
const birchChain = api.computeChain(
  [{ name: "桦木板", qty: 50 }, { name: "桦木棍", qty: 20 }],
  birchStore,
  birchCat
);
const birchRow = birchChain.find((r) => r.name === "桦木");
ok(!!birchRow, "补全名称后能找到基础桦木");
eq(birchRow?.net, 30, "共需 35 桦木，背包 5（库存名称也由 itemId 补全），缺口 30");
const birchFav = api.favoriteFor(birchRow, birchCat);
eq(birchFav?.kind, "Gathering", "基础桦木收藏为采集");
eq(birchFav?.count, 30, "桦木采集次数 30");

// 游戏 store 完全没有这条配方时，用 /api/recipes 补
const apiOnlyCat = api.buildCatalog(
  { craftingRecipes: [], resources: birchStore.resources },
  {
    nameById: fakeApi.nameById,
    recipes: [
      { recipeId: 9, profession: "Artisan", resultItemId: 10009, resultQuantity: 2, ingredients: [{ itemId: 2, quantity: 1 }] },
    ],
  }
);
ok(apiOnlyCat.recipeByName.has("桦木板"), "缺失配方可由 /api/recipes 补全");

// ---- 蚕茧 → 蚕丝 → 丝绸：原料数量必须用官方配方补全 ----
const silkStore = {
  inventory: [],
  craftingRecipes: [
    {
      id: 24, profession: "Tailoring", craftedItemId: 10024, craftedItemName: "蚕丝",
      resultQuantity: 3, ingredients: [{ itemId: 31 }], // 只有 itemId，没有 quantity
    },
    {
      id: 31, profession: "Tailoring", craftedItemId: 10031, craftedItemName: "丝绸",
      resultQuantity: 2, ingredients: [{ itemId: 10024 }], // 只有 itemId，没有 quantity
    },
  ],
  resources: [{ id: 310, itemId: 31, name: null, skillType: "Gathering", baseYield: 1, locationId: 3 }],
};
const silkApi = {
  nameById: new Map([
    [31, "蚕茧"],
    [10024, "蚕丝"],
    [10031, "丝绸"],
  ]),
  recipes: [
    { recipeId: 24, profession: "Tailoring", resultItemId: 10024, resultQuantity: 3, ingredients: [{ itemId: 31, quantity: 2 }] },
    { recipeId: 31, profession: "Tailoring", resultItemId: 10031, resultQuantity: 2, ingredients: [{ itemId: 10024, quantity: 3 }] },
  ],
};
const silkCat = api.buildCatalog(silkStore, silkApi);
const silkRows = api.computeChain([{ name: "丝绸", qty: 1000 }], silkStore, silkCat);
eq(silkRows.find((r) => r.name === "蚕丝")?.net, 1500, "1000 丝绸需要 1500 蚕丝");
eq(silkRows.find((r) => r.name === "蚕茧")?.net, 1000, "1500 蚕丝需要 1000 蚕茧");

const silkNoApiRows = api.computeChain([{ name: "丝绸", qty: 1000 }], silkStore, api.buildCatalog(silkStore));
ok(
  (silkNoApiRows.find((r) => r.name === "蚕茧")?.net ?? 0) !== 1000,
  "不补数量时基础蚕茧会算错（旧问题）"
);

// ---- 渔舍 cost-row 解析 ----
function textEl(text) {
  return { textContent: text };
}
function fakeRow({ name, progress = "", owned = "", hint = null }) {
  return {
    querySelector(sel) {
      if (sel === ".cost-name") return textEl(name);
      if (sel === ".cost-progress") return textEl(progress);
      if (sel === ".cost-owned") return textEl(owned);
      if (sel === ".fh-lodge-gap") return hint == null ? null : textEl(hint);
      return null;
    },
  };
}
const fakePanel = {
  querySelectorAll() {
    return [
      fakeRow({ name: "金币", progress: "100/500", owned: "200" }),
      fakeRow({ name: "铁锭 ×20", progress: "已存入 3 / 10", owned: "2" }),
      fakeRow({ name: "原木" }),
      fakeRow({ name: "木板", progress: "5/10", owned: "5" }),
    ];
  },
};
const domGoals = api.collectGoals(fakePanel);
eq(domGoals.length, 1, "渔舍缺口行数（跳过金币、无进度和已备齐）");
eq(domGoals[0].name, "铁锭", "材料名去掉“×20”");
eq(domGoals[0].gap, 5, "缺口 = 需求 10 − 已存 3 − 背包 2");
eq(domGoals[0].req, 10, "记录需求总量用于来源指纹");
eq(api.collectCostRows(fakePanel).length, 3, "来源指纹使用全部成本行（含已备齐）");

// 背包里的强化物品不能算作可提交材料
const clothItemId = 12001;
const clothApi = { nameById: new Map([[clothItemId, "棉布长袍"]]), recipes: [] };
const clothStore = {
  inventory: [
    { itemId: clothItemId, name: null, quantity: 5, enhancementLevel: 1 },
    { itemId: clothItemId, name: null, quantity: 2, enhancementLevel: 0 },
  ],
  craftingRecipes: [],
  resources: [],
};
const clothCat = api.buildCatalog(clothStore, clothApi);
const clothPanel = {
  querySelectorAll: () => [fakeRow({ name: "棉布长袍", progress: "0/4", owned: "5" })],
};
const oldQuery = sandbox.document.querySelector;
sandbox.document.querySelector = (sel) =>
  sel === "#app"
    ? { __vue_app__: { config: { globalProperties: { $pinia: { _s: new Map([["game", clothStore]]) } } } } }
    : null;
eq(api.collectCostRows(clothPanel, clothCat)[0].gap, 2, "强化物品不计入，未强化 2 个，缺口 2");
sandbox.document.querySelector = oldQuery;

// ---- 收藏合并：同来源替换，跨来源累加 ----
storage.clear();
api.saveFavs([{ kind: "Crafting", id: 10, prof: "Smithing", name: "旧铁锭", count: 1 }]);
let res = api.mergeFavs(
  [
    { kind: "Crafting", id: 10, prof: "Smithing", name: "新铁锭", count: 9 },
    { kind: "Gathering", id: 21, prof: "Logging", name: "原木", count: 8 },
  ],
  "facility:smith"
);
let merged = api.loadFavs();
eq(merged.length, 2, "同 kind+id 去重");
eq(merged.find((f) => f.id === 10).name, "新铁锭", "同来源重加覆盖名称");
eq(merged.find((f) => f.id === 10).count, 9, "同来源重加覆盖数量");
eq(res.dropped, 0, "未超上限不丢弃");

// 两个子建筑共同需要的材料，数量自动相加
storage.clear();
api.mergeFavs(
  [
    { kind: "Gathering", id: 21, prof: "Logging", name: "原木", count: 10 },
    { kind: "Crafting", id: 11, prof: "Artisan", name: "木板", count: 5 },
  ],
  "facility:woodshop"
);
api.mergeFavs(
  [
    { kind: "Gathering", id: 21, prof: "Logging", name: "原木", count: 7 },
    { kind: "Gathering", id: 51, prof: "Gathering", name: "亚麻", count: 3 },
  ],
  "facility:loom"
);
let merged2 = api.loadFavs();
let logFav = merged2.find((f) => f.id === 21);
eq(logFav.count, 17, "两个子建筑的原木数量相加（10 + 7）");
eq(logFav.sources["facility:woodshop"], 10, "保留木材坊来源数量");
eq(logFav.sources["facility:loom"], 7, "保留织坊来源数量");
eq(merged2.find((f) => f.id === 11).count, 5, "只出现在木材坊的木板数量不变");
eq(merged2.find((f) => f.id === 51).count, 3, "只出现在织坊的亚麻数量不变");

// 重加同一个子建筑，只替换它自己的贡献
api.mergeFavs(
  [
    { kind: "Gathering", id: 21, prof: "Logging", name: "原木", count: 4 },
    { kind: "Crafting", id: 11, prof: "Artisan", name: "木板", count: 2 },
  ],
  "facility:woodshop"
);
let merged3 = api.loadFavs();
logFav = merged3.find((f) => f.id === 21);
eq(logFav.count, 11, "重加木材坊后原木 = 新 4 + 织坊 7");
eq(logFav.sources["facility:woodshop"], 4, "木材坊贡献被替换为 4");
eq(merged3.find((f) => f.id === 11).count, 2, "重加后木板数量更新为 2");
eq(merged3.find((f) => f.id === 51).count, 3, "其他子建筑的亚麻不受影响");

// 旧版无来源数据：被本次添加的同名材料替换，未涉及的材料保留
storage.clear();
api.saveFavs([
  { kind: "Crafting", id: 11, prof: "Artisan", name: "旧木板", count: 5 },
  { kind: "Gathering", id: 51, prof: "Gathering", name: "旧亚麻", count: 3 },
]);
api.mergeFavs([{ kind: "Crafting", id: 11, prof: "Artisan", name: "新木板", count: 2 }], "facility:wood");
let legacy = api.loadFavs();
eq(legacy.find((f) => f.id === 11).count, 2, "旧版同名材料被替换");
eq(legacy.find((f) => f.id === 51).count, 3, "旧版其他材料保留");

// ---- 上限 ----
storage.clear();
const many = [];
for (let i = 1; i <= 250; i++) {
  many.push({ kind: "Crafting", id: i, prof: "Smithing", name: "旧" + i, count: 1, sources: { other: 1 } });
}
api.saveFavs(many);
res = api.mergeFavs([{ kind: "Gathering", id: 999, prof: "Mining", name: "新", count: 2 }], "facility:new");
const capped = api.loadFavs();
eq(capped.length, 200, "收藏上限 200");
eq(capped[0].id, 999, "本次来源的新项优先保留");
eq(res.dropped, 51, "超限丢弃数量正确");

// ---- 收集勾选状态 ----
const checkA = { kind: "Gathering", id: 21, prof: "Logging", name: "原木", count: 10 };
const checkB = { kind: "Crafting", id: 11, prof: "Artisan", name: "木板", count: 5 };
const checkGroup = { label: "木板", items: [checkA, checkB] };
api.setChecked(checkA, true);
eq(api.isChecked(checkA), true, "单项勾选写入状态");
let cs = api.groupCheckState(checkGroup);
eq(cs.count, 1, "分组已勾选数量");
ok(cs.some && !cs.checked, "部分勾选为不确定状态");
api.setChecked(checkB, true);
cs = api.groupCheckState(checkGroup);
ok(cs.checked && !cs.some, "全部勾选后分组为已完成");
ok(JSON.parse(storage.get(api.CHECK_LS)).includes("Gathering|21"), "勾选状态持久化到 localStorage");
api.setChecked(checkA, false);
cs = api.groupCheckState(checkGroup);
ok(!cs.checked && cs.some, "取消一项后回到不确定状态");
api.setChecked(checkB, false);
eq(api.groupCheckState(checkGroup).count, 0, "全部取消后计数归零");
eq(api.groupKeyOf(checkGroup), "Crafting|11~Gathering|21", "分组键按材料键稳定排序");

// ---- 自动勾选已收集 ----
const richBirch = {
  ...birchStore,
  inventory: [
    { itemId: 2, name: null, quantity: 40, enhancementLevel: 0 },
    { itemId: 10009, name: null, quantity: 50, enhancementLevel: 0 },
  ],
};
const autoA = { kind: "Gathering", id: 200, prof: "Logging", name: "桦木", count: 35, need: 35 };
const autoB = { kind: "Crafting", id: 9, prof: "Artisan", name: "桦木板", count: 25, need: 50 };
const autoC = { kind: "Crafting", id: 2, prof: "Artisan", name: "桦木棍", count: 30, need: 60 };
for (const f of [autoA, autoB, autoC]) api.clearChecked(f);
const autoCount = api.autoCheckCollected([autoA, autoB, autoC], birchCat, richBirch);
eq(autoCount, 2, "库存够的项目自动勾选（桦木 40≥35、桦木板 50≥50）");
ok(api.isChecked(autoA), "桦木库存足够自动勾选");
ok(api.isChecked(autoB), "桦木板库存足够自动勾选");
ok(!api.isChecked(autoC), "桦木棍库存 0、需求 60，不自动勾选");

// 库存被消耗后，自动勾选要撤销
const poorBirch = { ...richBirch, inventory: [] };
api.autoCheckCollected([autoA, autoB, autoC], birchCat, poorBirch);
ok(!api.isChecked(autoA) && !api.isChecked(autoB), "库存不足时撤销之前的自动勾选");

// 手动取消后记录 skip，下次不再自动勾
api.autoCheckCollected([autoA, autoB], birchCat, richBirch);
api.setChecked(autoA, false);
api.autoCheckCollected([autoA, autoB], birchCat, richBirch);
ok(!api.isChecked(autoA), "手动取消后不再自动勾选");
ok(api.isChecked(autoB), "其他自动勾选项不受影响");

// 手动勾选优先，不因库存不足被撤销
api.clearChecked(autoC);
api.setChecked(autoC, true);
api.autoCheckCollected([autoC], birchCat, poorBirch);
ok(api.isChecked(autoC), "手动勾选不因库存不足被撤销");

// 关闭自动勾选后不再自动勾
api.clearChecked(autoA);
api.setAutoCheck(false);
eq(api.autoCheckCollected([autoA], birchCat, richBirch), 0, "关闭自动勾选后不再自动勾");
api.setAutoCheck(true);
api.clearChecked(autoA);

// 旧数据没有 need 时按次数 × 每次产量估算
const legacyAuto = { kind: "Gathering", id: 200, prof: "Logging", name: "桦木", count: 2 };
api.clearChecked(legacyAuto);
const legacyCount = api.autoCheckCollected([legacyAuto], birchCat, richBirch);
eq(legacyCount, 1, "旧数据按次数估算后自动勾选");
for (const f of [autoA, autoB, autoC, legacyAuto]) api.clearChecked(f);

// ---- 独立存储 ----
eq(api.FAV_LS, "fishidle-lodge-fav.items", "使用独立收藏键");
storage.set("fishidle-hud.favorites", JSON.stringify([{ kind: "Crafting", id: 777, prof: "Smithing", name: "HUD 项", count: 1 }]));
api.saveFavs([{ kind: "Gathering", id: 1, prof: "Mining", name: "独立项", count: 1 }]);
eq(JSON.parse(storage.get("fishidle-hud.favorites"))[0].id, 777, "不修改 HUD 收藏数据");

console.log(`通过 ${pass} 项，失败 ${fails.length} 项`);
if (fails.length) {
  fails.forEach((f) => console.log("✗ " + f));
  process.exit(1);
}
console.log("全部通过 ✅");
