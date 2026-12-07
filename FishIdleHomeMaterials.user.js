// ==UserScript==
// @name         FishIdle 渔舍一键收藏
// @namespace    fishidle-lodge-fav
// @version      1.9.5
// @description  渔舍一键收藏：生产链分组按同类相邻排序（锻造→工匠→裁缝，同类按铜→铁、亚麻→丝绸的阶级），不新增模式按钮；成本行显示“还差 X”。
// @author       ZDream03
// @match        https://fishidle.com/game/*
// @downloadURL  https://raw.githubusercontent.com/xiaomengxmeng/FishIdlScripts/master/FishIdleHomeMaterials.user.js
// @updateURL    https://raw.githubusercontent.com/xiaomengxmeng/FishIdlScripts/master/FishIdleHomeMaterials.user.js
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(() => {
  "use strict";

  const TAG = "[渔舍一键收藏]";
  const API_NAME = "__FISHIDLE_LODGE_FAV__";
  const FAV_LS = "fishidle-lodge-fav.items";
  const FAV_MAX = 200;
  const BAR_ID = "fh-lodge-fav-bar";
  const NAV_ID = "fh-lodge-fav-nav";
  const PANEL_ID = "fh-lodge-fav-panel";
  const ENABLED_LS = "fishidle-lodge-fav.enabled";
  let enabled = (() => {
    try {
      return localStorage.getItem(ENABLED_LS) !== "0";
    } catch {
      return true;
    }
  })();
  const AUTOCHECK_LS = "fishidle-lodge-fav.autocheck";
  let autoCheckEnabled = (() => {
    try {
      return localStorage.getItem(AUTOCHECK_LS) !== "0";
    } catch {
      return true;
    }
  })();

  if (window[API_NAME]) return;

  /* ============================================================
     数字与显示
     ============================================================ */
  const MULT = { K: 1e3, M: 1e6, B: 1e9 };

  function numsIn(text) {
    const out = [];
    for (const m of String(text ?? "").matchAll(/(\d[\d,]*(?:\.\d+)?)\s*([KMB])?(?![A-Za-z0-9])/gi)) {
      const n = Number(m[1].replace(/,/g, ""));
      if (!Number.isFinite(n)) continue;
      out.push(n * (m[2] ? MULT[m[2].toUpperCase()] ?? 1 : 1));
    }
    return out;
  }

  function parseNum(text) {
    const arr = numsIn(text);
    return arr.length ? arr[0] : NaN;
  }

  function fmt(n) {
    if (!Number.isFinite(n)) return "?";
    const abs = Math.abs(n);
    const pick = (div, unit) => {
      const v = n / div;
      return (Math.abs(v) >= 10 ? Math.round(v) : Math.round(v * 10) / 10) + unit;
    };
    if (abs >= 1e9) return pick(1e9, "B");
    if (abs >= 1e6) return pick(1e6, "M");
    if (abs >= 1e4) return pick(1e3, "K");
    return String(Math.round(n));
  }

  /* ============================================================
     Pinia / 游戏数据
     ============================================================ */
  function getPiniaStore(id) {
    const app = document.querySelector("#app")?.__vue_app__;
    return app?.config?.globalProperties?.$pinia?._s?.get(id) ?? null;
  }

  function getGameStore() {
    return getPiniaStore("game");
  }

  /* ============================================================
     官方物品/配方定义（用于补全 itemId -> name）
     - 游戏 Pinia 里的 craftingRecipes 有时只有 ingredients[].itemId
     - /api/items 提供 itemId -> name，按版本缓存到 localStorage
     ============================================================ */
  const API_CACHE_LS = "fishidle-lodge-fav.api";
  let apiData = null;
  let apiPromise = null;

  function readApiCache() {
    try {
      const o = JSON.parse(localStorage.getItem(API_CACHE_LS) || "null");
      return o && Array.isArray(o.items) && Array.isArray(o.recipes) ? o : null;
    } catch {
      return null;
    }
  }

  function saveApiCache(o) {
    try {
      localStorage.setItem(API_CACHE_LS, JSON.stringify(o));
    } catch {}
  }

  function makeApiData(items, recipes) {
    const nameById = new Map();
    const itemById = new Map();
    for (const it of items) {
      if (it?.itemId == null) continue;
      itemById.set(it.itemId, it);
      if (it.name) nameById.set(it.itemId, it.name);
    }
    return { items, recipes, nameById, itemById };
  }

  async function fetchJson(url) {
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 8000) : null;
    try {
      const r = await fetch(url, {
        cache: "no-store",
        credentials: "same-origin",
        signal: ctrl?.signal,
      });
      if (!r.ok) throw new Error(`${url} ${r.status}`);
      return r.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const versionOf = (x) =>
    typeof x === "string" ? x : typeof x === "number" ? String(x) : x?.version ?? null;

  async function loadApiData() {
    const cached = readApiCache();
    const fullFetch = async () => {
      const [itemsRaw, recipesRaw] = await Promise.all([fetchJson("/api/items"), fetchJson("/api/recipes")]);
      const items = itemsRaw.items ?? [];
      const recipes = recipesRaw.recipes ?? [];
      saveApiCache({
        itemsVersion: versionOf(itemsRaw) ?? "",
        recipesVersion: versionOf(recipesRaw) ?? "",
        items,
        recipes,
        ts: Date.now(),
      });
      return makeApiData(items, recipes);
    };

    try {
      const [ivRaw, rvRaw] = await Promise.all([
        fetchJson("/api/items/version"),
        fetchJson("/api/recipes/version"),
      ]);
      const iv = versionOf(ivRaw);
      const rv = versionOf(rvRaw);
      if (cached && iv && rv && cached.itemsVersion === iv && cached.recipesVersion === rv) {
        return makeApiData(cached.items, cached.recipes);
      }
      return await fullFetch();
    } catch {
      if (cached) return makeApiData(cached.items, cached.recipes);
      try {
        return await fullFetch();
      } catch {
        return null;
      }
    }
  }

  function ensureApiData() {
    if (!apiPromise) {
      apiPromise = loadApiData()
        .then((d) => {
          apiData = d;
          if (panel) renderPanel(true);
          return d;
        })
        .catch(() => null);
    }
    return apiPromise;
  }

  const craftedName = (r) => r?.craftedItemName ?? r?.resultName ?? r?.outputName ?? null;
  const craftedId = (r) => r?.craftedItemId ?? r?.resultItemId ?? r?.outputItemId ?? null;
  const recipeProf = (r) => r?.profession ?? r?.craftingProfession ?? null;
  const ingName = (i) => i?.name ?? i?.itemName ?? null;
  const ingQty = (i) => {
    const q = Number(i?.quantity ?? i?.count ?? i?.amount ?? 1);
    return Number.isFinite(q) && q > 0 ? q : 1;
  };
  const resultQty = (r) => {
    const q = Number(r?.resultQuantity);
    return Number.isFinite(q) && q > 0 ? q : 1;
  };

  function gatherYield(r) {
    const lo = Number(r?.yieldMin), hi = Number(r?.yieldMax);
    if (Number.isFinite(lo) && Number.isFinite(hi) && hi > 0 && lo > 0) return (lo + hi) / 2;
    const base = Number(r?.baseYield);
    if (Number.isFinite(base) && base > 0) return base;
    if (Number.isFinite(hi) && hi > 0) return hi;
    return 1;
  }

  // 保底每次产量：用来算“至少采多少次才够”
  function gatherYieldMin(r) {
    const lo = Number(r?.yieldMin);
    if (Number.isFinite(lo) && lo > 0) return lo;
    const base = Number(r?.baseYield);
    if (Number.isFinite(base) && base > 0) return base;
    const hi = Number(r?.yieldMax);
    if (Number.isFinite(hi) && hi > 0) return Math.max(1, Math.ceil(hi / 2));
    return 1;
  }

  // 名称/物品 ID -> 制造配方或采集资源
  function buildCatalog(g, api = apiData) {
    const nameById = api?.nameById ?? null;
    const nameOf = (itemId, fallback) => {
      if (itemId != null && nameById?.has(itemId)) return nameById.get(itemId);
      return fallback ?? null;
    };
    const qtyOf = (i) => {
      const q = Number(i?.quantity ?? i?.count ?? i?.amount);
      return Number.isFinite(q) && q > 0 ? q : null;
    };

    const apiById = new Map();
    const apiByResult = new Map();
    const apiByName = new Map();
    for (const ar of api?.recipes ?? []) {
      if (ar?.recipeId != null) apiById.set(ar.recipeId, ar);
      if (ar?.resultItemId != null && !apiByResult.has(ar.resultItemId)) apiByResult.set(ar.resultItemId, ar);
      const pn = nameOf(ar?.resultItemId, null);
      if (pn && !apiByName.has(pn)) apiByName.set(pn, ar);
    }

    const recipes = [];
    const recipeById = new Map();
    for (const r of g?.craftingRecipes ?? []) {
      if (!r || r.id == null || !recipeProf(r)) continue;
      const pid = craftedId(r);
      const ar = apiById.get(r.id) ?? apiByResult.get(pid) ?? apiByName.get(craftedName(r)) ?? null;
      // 官方配方优先：游戏 store 可能只给 itemId，不给数量
      const ingredients = ar?.ingredients?.length
        ? ar.ingredients.map((i) => ({
            itemId: i.itemId,
            name: nameOf(i.itemId, null),
            quantity: qtyOf(i) ?? 1,
          }))
        : (r.ingredients ?? []).map((i) => {
            const iid = i?.itemId ?? null;
            return { ...i, itemId: iid, name: nameOf(iid, ingName(i)), quantity: qtyOf(i) ?? 1 };
          });
      const covered = new Set(ingredients.map((i) => i.itemId).filter((id) => id != null));
      for (const i of r.ingredients ?? []) {
        const iid = i?.itemId ?? null;
        if (iid == null || covered.has(iid)) continue;
        ingredients.push({ ...i, itemId: iid, name: nameOf(iid, ingName(i)), quantity: qtyOf(i) ?? 1 });
      }
      const rec = {
        ...r,
        craftedItemId: pid,
        craftedItemName: nameOf(pid, craftedName(r)),
        resultQuantity: Number(ar?.resultQuantity) || Number(r.resultQuantity) || 1,
        ingredients,
      };
      recipes.push(rec);
      if (!recipeById.has(rec.id)) recipeById.set(rec.id, rec);
    }

    // 游戏 store 里缺失的配方用官方定义补上
    const productNames = new Set(recipes.map((r) => craftedName(r)).filter(Boolean));
    for (const ar of api?.recipes ?? []) {
      if (ar?.recipeId == null || !ar.profession || recipeById.has(ar.recipeId)) continue;
      const pname = nameOf(ar.resultItemId, null);
      if (!pname || productNames.has(pname)) continue;
      const rec = {
        id: ar.recipeId,
        profession: ar.profession,
        craftedItemId: ar.resultItemId,
        craftedItemName: pname,
        resultQuantity: ar.resultQuantity,
        ingredients: (ar.ingredients ?? []).map((i) => ({
          itemId: i.itemId,
          name: nameOf(i.itemId, null),
          quantity: Number(i.quantity) || 1,
        })),
        fromApi: true,
      };
      recipes.push(rec);
      recipeById.set(rec.id, rec);
      productNames.add(pname);
    }

    const resources = (g?.resources ?? [])
      .filter((r) => r && r.id != null && (r.skillType ?? r.gatheringSkill))
      .map((r) => ({
        ...r,
        itemId: r.itemId ?? null,
        name: nameOf(r.itemId, r.name),
      }));

    const recipeByItemId = new Map();
    const recipeByName = new Map();
    const resourceByItemId = new Map();
    const resourceByName = new Map();
    const idByName = new Map();
    if (nameById) {
      for (const [id, name] of nameById) {
        if (name && !idByName.has(name)) idByName.set(name, id);
      }
    }

    for (const r of recipes) {
      const id = craftedId(r);
      if (id != null && !recipeByItemId.has(id)) recipeByItemId.set(id, r);
      const n = craftedName(r);
      if (n && !recipeByName.has(n)) recipeByName.set(n, r);
    }
    for (const r of resources) {
      if (r.itemId != null && !resourceByItemId.has(r.itemId)) resourceByItemId.set(r.itemId, r);
      if (r.name && !resourceByName.has(r.name)) resourceByName.set(r.name, r);
    }

    return {
      recipes,
      resources,
      nameById,
      idByName,
      itemById: api?.itemById ?? null,
      recipeByName,
      lookup(name, itemId) {
        let recipe = null;
        let resource = null;
        if (itemId != null) recipe = recipeByItemId.get(itemId) ?? null;
        if (!recipe && name) recipe = recipeByName.get(name) ?? null;
        // 有配方时优先按“制造”收藏；没有配方再当作采集资源
        if (!recipe) {
          if (itemId != null) resource = resourceByItemId.get(itemId) ?? null;
          if (!resource && name) resource = resourceByName.get(name) ?? null;
        }
        return { recipe, resource };
      },
    };
  }

  // 一行（缺口 net 件）-> 收藏项
  function favoriteFor(row, cat) {
    if (!row || !cat || !(row.net > 0)) return null;
    const { recipe, resource } = cat.lookup(row.name, row.itemId);
    if (recipe) {
      return {
        kind: "Crafting",
        id: recipe.id,
        prof: recipeProf(recipe),
        name: row.name,
        count: Math.max(1, Math.ceil(row.net / resultQty(recipe))),
        need: Math.max(0, Math.round(row.net)),
      };
    }
    if (resource) {
      return {
        kind: "Gathering",
        id: resource.id,
        prof: resource.skillType ?? resource.gatheringSkill,
        name: row.name,
        count: Math.max(1, Math.ceil(row.net / gatherYieldMin(resource))),
        need: Math.max(0, Math.round(row.net)),
      };
    }
    return null;
  }

  /* ============================================================
     全链条展开（按名称做 MRP，独立计算库存与制造次数）
     - goals 里的 qty 已经是“需求 − 已存入 − 背包”的缺口，
       所以这些目标名在扣库存时强制按 0 处理，避免重复扣减。
     ============================================================ */
  function computeChain(goals, g, cat) {
    const recipes = cat?.recipes ?? [];
    const byProduct = new Map();
    for (const r of recipes) {
      const n = craftedName(r);
      if (n && !byProduct.has(n)) byProduct.set(n, r);
    }

    const have = new Map();
    const nameById = cat?.nameById ?? null;
    for (const it of g?.inventory ?? []) {
      if ((it?.enhancementLevel ?? 0) !== 0) continue;
      const n = (it?.itemId != null ? nameById?.get(it.itemId) : null) ?? it?.name;
      if (!n) continue;
      have.set(n, (have.get(n) ?? 0) + (it.quantity ?? 0));
    }
    // 目标材料的背包数量已经从缺口里减过一次了
    for (const gl of goals) have.set(gl.name, 0);

    const reachable = new Set();
    const visit = (name) => {
      if (!name || reachable.has(name)) return;
      reachable.add(name);
      for (const ing of byProduct.get(name)?.ingredients ?? []) visit(ingName(ing));
    };
    goals.forEach((gl) => visit(gl.name));

    const indeg = new Map([...reachable].map((n) => [n, 0]));
    for (const n of reachable) {
      for (const ing of byProduct.get(n)?.ingredients ?? []) {
        const nm = ingName(ing);
        if (nm && reachable.has(nm)) indeg.set(nm, indeg.get(nm) + 1);
      }
    }
    const queue = [...reachable].filter((n) => !indeg.get(n));
    const order = [];
    while (queue.length) {
      const n = queue.shift();
      order.push(n);
      for (const ing of byProduct.get(n)?.ingredients ?? []) {
        const nm = ingName(ing);
        if (!nm || !reachable.has(nm) || !indeg.get(nm)) continue;
        const v = indeg.get(nm) - 1;
        indeg.set(nm, v);
        if (v === 0) queue.push(nm);
      }
    }
    for (const n of reachable) if (!order.includes(n)) order.push(n); // 防环

    const gross = new Map(goals.map((gl) => [gl.name, gl.qty]));
    const rows = [];
    const seen = new Set();
    for (const name of order) {
      const r = byProduct.get(name) ?? null;
      const gr = gross.get(name) ?? 0;
      const h = have.get(name) ?? 0;
      const net = Math.max(0, gr - h);
      // 一次制造可能产出多件：按“制造次数”反推原料，而不是按件数
      const crafts = r ? Math.ceil(net / resultQty(r)) : 0;
      if (r && crafts > 0) {
        for (const ing of r.ingredients ?? []) {
          const nm = ingName(ing);
          if (!nm) continue;
          gross.set(nm, (gross.get(nm) ?? 0) + crafts * ingQty(ing));
        }
      }
      rows.push({
        name,
        itemId: (r ? craftedId(r) : null) ?? cat?.idByName?.get(name) ?? null,
        gross: gr, have: h, net, crafts, recipe: r,
      });
      seen.add(name);
    }
    for (const [name, gr] of gross) {
      if (seen.has(name)) continue;
      const h = have.get(name) ?? 0;
      rows.push({
        name,
        itemId: byProduct.get(name) ? craftedId(byProduct.get(name)) : cat?.idByName?.get(name) ?? null,
        gross: gr, have: h, net: Math.max(0, gr - h), recipe: byProduct.get(name) ?? null,
      });
    }
    return rows;
  }

  /* ============================================================
     分组：把依赖树相交的渔舍材料合并成一条生产链。
     例如木板和木棍都用原木，就归为同一组；亚麻布→亚麻线→亚麻也归为同一组。
     组内按“采集 → 制作”排。
     ============================================================ */
  function groupLabel(names) {
    const list = [...new Set(names.filter(Boolean))];
    if (!list.length) return "材料";
    if (list.length === 1) return list[0];
    let prefix = list[0];
    for (const n of list) while (prefix && !n.startsWith(prefix)) prefix = prefix.slice(0, -1);
    return prefix.length >= 2 ? prefix : list.join(" / ");
  }

  function buildBatch(goals, g, cat, mode) {
    const skipped = [];
    const groups = [];

    if (mode !== "chain") {
      for (const goal of goals) {
        const fav = favoriteFor({ name: goal.name, itemId: goal.itemId, net: goal.gap }, cat);
        if (fav) groups.push({ key: goal.name, label: goal.name, items: [fav] });
        else skipped.push(goal.name);
      }
      return { groups, skipped };
    }

    const rows = computeChain(goals.map((x) => ({ name: x.name, qty: x.gap })), g, cat);
    const byProduct = new Map();
    for (const r of cat.recipes) {
      const n = craftedName(r);
      if (n && !byProduct.has(n)) byProduct.set(n, r);
    }
    const trees = goals.map((gl) => {
      const set = new Set();
      const visit = (name) => {
        if (!name || set.has(name)) return;
        set.add(name);
        for (const ing of byProduct.get(name)?.ingredients ?? []) visit(ingName(ing));
      };
      visit(gl.name);
      return set;
    });

    // 依赖树有交集就并成同一条链
    const parent = goals.map((_, i) => i);
    const find = (x) => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    };
    const union = (a, b) => {
      const ra = find(a), rb = find(b);
      if (ra !== rb) parent[rb] = ra;
    };
    for (let i = 0; i < goals.length; i++) {
      for (let j = i + 1; j < goals.length; j++) {
        const [small, big] = trees[i].size <= trees[j].size ? [trees[i], trees[j]] : [trees[j], trees[i]];
        for (const n of small) {
          if (big.has(n)) {
            union(i, j);
            break;
          }
        }
      }
    }

    const compMap = new Map();
    goals.forEach((gl, i) => {
      const root = find(i);
      if (!compMap.has(root)) compMap.set(root, []);
      compMap.get(root).push(i);
    });
    const ordered = [...compMap.values()].sort((a, b) => a[0] - b[0]);
    const compSets = ordered.map((idxs) => {
      const set = new Set();
      for (const i of idxs) for (const n of trees[i]) set.add(n);
      return set;
    });
    const rowComp = new Map();
    compSets.forEach((set, ci) => {
      for (const n of set) if (!rowComp.has(n)) rowComp.set(n, ci);
    });

    const buckets = ordered.map((idxs) => ({
      key: idxs.map((i) => goals[i].name).sort().join("|"),
      label: groupLabel(idxs.map((i) => goals[i].name)),
      items: [],
    }));
    const other = { key: "__other", label: "其他材料", items: [] };
    // rows 是“成品在前”，反转后就是“原料在前”
    for (const row of [...rows].reverse()) {
      if (!(row.net > 0)) continue;
      const fav = favoriteFor(row, cat);
      if (!fav) {
        skipped.push(row.name);
        continue;
      }
      const ci = rowComp.get(row.name);
      if (ci == null) other.items.push(fav);
      else buckets[ci].items.push(fav);
    }
    for (const b of buckets) if (b.items.length) groups.push(b);
    if (other.items.length) groups.push(other);
    return { groups, skipped };
  }

  /* ============================================================
     面板分组：按当前配方目录把收藏里的材料连成链。
     多个子建筑分批加入时，同一条链会自动合到一组。
     组的顺序按“同类材料相邻”：采矿→锻造、伐木→工匠、采集→裁缝，同类内按阶级。
     ============================================================ */
  const CATEGORY_ZH = {
    Smithing: "锻造", Mining: "采矿",
    Artisan: "工匠", Logging: "伐木",
    Tailoring: "裁缝", Gathering: "采集",
    Cooking: "烹饪", Fishing: "钓鱼",
    Alchemy: "炼金", Enhancement: "强化",
  };
  const CATEGORY_ORDER = ["采矿", "锻造", "伐木", "工匠", "采集", "裁缝", "钓鱼", "烹饪", "炼金", "强化", "其他"];
  const categoryRank = (label) => {
    const i = CATEGORY_ORDER.indexOf(label);
    return i < 0 ? CATEGORY_ORDER.length : i;
  };

  function favoriteCategory(f, cat) {
    const hit = cat?.lookup?.(f.name, null) ?? {};
    if (hit.recipe) return CATEGORY_ZH[recipeProf(hit.recipe)] ?? "其他";
    if (hit.resource) return CATEGORY_ZH[hit.resource.skillType ?? hit.resource.gatheringSkill] ?? "其他";
    return "其他";
  }

  function favoriteTier(f, cat) {
    const hit = cat?.lookup?.(f.name, null) ?? {};
    const id = hit.recipe ? craftedId(hit.recipe) : hit.resource?.itemId ?? null;
    const item = id != null ? cat?.itemById?.get(id) : null;
    return (
      Number(item?.tier) ||
      Number(hit.recipe?.craftedItemTier) ||
      Number(hit.resource?.tier) ||
      0
    );
  }

  function groupFavorites(favs, g) {
    const recipes = g?.recipes ?? g?.craftingRecipes ?? [];
    const recipeByName = new Map();
    for (const r of recipes) {
      const product = craftedName(r);
      if (product && !recipeByName.has(product)) recipeByName.set(product, r);
    }

    const depthMemo = new Map();
    const depthOf = (name, stack = new Set()) => {
      if (depthMemo.has(name)) return depthMemo.get(name);
      if (stack.has(name)) return 0;
      const r = recipeByName.get(name);
      if (!r) {
        depthMemo.set(name, 0);
        return 0;
      }
      stack.add(name);
      let d = 0;
      for (const ing of r.ingredients ?? []) d = Math.max(d, depthOf(ingName(ing), stack) + 1);
      stack.delete(name);
      depthMemo.set(name, d);
      return d;
    };

    // 只沿“成品 → 原料”向上找共同原料。
    // 不能向下走“还用到了它的其他成品”，否则一个同时用到木材和亚麻的成品
    // 会把两条完全无关的链连成一大组。
    const closureMemo = new Map();
    const closureOf = (name) => {
      if (closureMemo.has(name)) return closureMemo.get(name);
      const set = new Set();
      const stack = [name];
      while (stack.length) {
        const n = stack.pop();
        if (!n || set.has(n)) continue;
        set.add(n);
        for (const ing of recipeByName.get(n)?.ingredients ?? []) {
          const nm = ingName(ing);
          if (nm && !set.has(nm)) stack.push(nm);
        }
      }
      closureMemo.set(name, set);
      return set;
    };

    const closures = favs.map((f) => closureOf(f.name));
    const parent = favs.map((_, i) => i);
    const find = (x) => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    };
    const union = (a, b) => {
      const ra = find(a), rb = find(b);
      if (ra !== rb) parent[rb] = ra;
    };
    // 两件材料的“原料集合”有交集，说明它们在同一个生产链里
    for (let i = 0; i < favs.length; i++) {
      for (let j = i + 1; j < favs.length; j++) {
        const [small, big] =
          closures[i].size <= closures[j].size ? [closures[i], closures[j]] : [closures[j], closures[i]];
        for (const n of small) {
          if (big.has(n)) {
            union(i, j);
            break;
          }
        }
      }
    }

    const compMap = new Map();
    favs.forEach((f, i) => {
      const root = find(i);
      if (!compMap.has(root)) compMap.set(root, []);
      compMap.get(root).push(f);
    });
    const groups = [];
    for (const items of compMap.values()) {
      const sorted = [...items].sort(
        (a, b) => depthOf(a.name) - depthOf(b.name) || a.name.localeCompare(b.name)
      );
      const depths = sorted.map((f) => depthOf(f.name));
      const maxDepth = Math.max(...depths);
      const deepestItems = sorted.filter((f) => depthOf(f.name) === maxDepth);
      const categories = [...new Set(deepestItems.map((f) => favoriteCategory(f, g)))]
        .sort((a, b) => categoryRank(a) - categoryRank(b));
      const tiers = sorted.map((f) => favoriteTier(f, g)).filter((t) => t > 0);
      groups.push({
        label: groupLabel(deepestItems.length ? deepestItems.map((f) => f.name) : sorted.map((f) => f.name)),
        depth: Math.min(...depths),
        category: categories[0] ?? "其他",
        tier: tiers.length ? Math.min(...tiers) : 999,
        items: sorted,
      });
    }
    groups.sort(
      (a, b) =>
        categoryRank(a.category) - categoryRank(b.category) ||
        a.tier - b.tier ||
        a.depth - b.depth ||
        a.label.localeCompare(b.label)
    );
    return groups;
  }

  /* ============================================================
     独立收藏存储（不读写 HUD 的收藏）
     ============================================================ */
  function loadFavs() {
    try {
      const arr = JSON.parse(localStorage.getItem(FAV_LS) || "[]");
      return Array.isArray(arr)
        ? arr.filter((f) => f && f.id != null && f.prof != null).map((f) => ({ kind: "Crafting", ...f }))
        : [];
    } catch {
      return [];
    }
  }

  function saveFavs(list) {
    try {
      localStorage.setItem(FAV_LS, JSON.stringify(list));
    } catch {}
  }

  // 同一来源（子建筑）重加时替换它自己的贡献；不同来源自动相加
  function mergeFavs(batch, sourceKey = "manual") {
    const favs = loadFavs();
    // 旧数据没有 sources 时归为 legacy；再次添加同一材料会替换掉它的 legacy 贡献
    for (const f of favs) {
      if (!f.sources || typeof f.sources !== "object") {
        f.sources = { legacy: Number(f.count) || 0 };
      }
      if (!f.needs || typeof f.needs !== "object") f.needs = {};
    }

    // 先移除这个来源之前的贡献
    for (const f of favs) {
      if (!(sourceKey in f.sources)) continue;
      delete f.sources[sourceKey];
      delete f.needs[sourceKey];
      f.count = Object.values(f.sources).reduce((s, v) => s + (Number(v) || 0), 0);
      f.need = Object.values(f.needs).reduce((s, v) => s + (Number(v) || 0), 0);
    }
    let alive = favs.filter((f) => f.count > 0);
    const touched = new Set();

    // 同一批次里重复的材料先合并
    const incoming = new Map();
    for (const item of batch) {
      const k = `${item.kind}|${item.id}`;
      const prev = incoming.get(k);
      if (prev) {
        prev.count += item.count;
        prev.need = (Number(prev.need) || 0) + (Number(item.need) || 0);
      } else incoming.set(k, { ...item });
    }

    for (const item of incoming.values()) {
      const k = `${item.kind}|${item.id}`;
      touched.add(k);
      const need = Number(item.need) || 0;
      const old = alive.find((f) => `${f.kind}|${f.id}` === k);
      if (old) {
        // 这条材料如果来自旧版无来源数据，视为被本次添加替换
        if (old.sources.legacy != null) delete old.sources.legacy;
        old.sources[sourceKey] = item.count;
        old.needs[sourceKey] = need;
        old.count = Object.values(old.sources).reduce((s, v) => s + (Number(v) || 0), 0);
        old.need = Object.values(old.needs).reduce((s, v) => s + (Number(v) || 0), 0);
        old.name = item.name ?? old.name;
        old.prof = item.prof ?? old.prof;
        old.ts = Date.now();
      } else {
        alive.push({
          ...item,
          count: item.count,
          need,
          sources: { [sourceKey]: item.count },
          needs: { [sourceKey]: need },
          ts: Date.now(),
        });
      }
    }

    alive = alive.filter((f) => f.count > 0);
    // 本次来源涉及的条目排前面，避免收藏满了先被截掉
    alive.sort((a, b) => {
      const ka = touched.has(`${a.kind}|${a.id}`) ? 0 : 1;
      const kb = touched.has(`${b.kind}|${b.id}`) ? 0 : 1;
      return ka - kb;
    });
    const capped = alive.slice(0, FAV_MAX);
    saveFavs(capped);
    return { saved: capped.length, dropped: alive.length - capped.length };
  }

  /* ============================================================
     渔舍面板读取
     ============================================================ */
  function activePanel() {
    const panels = [...document.querySelectorAll(".lodge-panel")];
    let best = null;
    let bestArea = 0;
    let fallback = null;
    for (const p of panels) {
      if (!p.querySelector(".block-costs .cost-row")) continue;
      if (!fallback) fallback = p;
      try {
        const style = getComputedStyle(p);
        if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") continue;
      } catch {}
      const r = p.getBoundingClientRect?.();
      if (!r || r.width < 20 || r.height < 20) continue;
      if (r.bottom <= 0 || r.top >= innerHeight) continue;
      const area = Math.min(r.width, innerWidth) * Math.min(r.height, innerHeight);
      // 子建筑详情优先，避免主建筑面板面积更大时被误选
      const weight = p.querySelector(".block--facility") ? 4 : 1;
      const score = area * weight;
      if (score > bestArea) {
        best = p;
        bestArea = score;
      }
    }
    return best ?? fallback;
  }

  function rowInfo(row) {
    const progress = row.querySelector(".cost-progress")?.textContent ?? "";
    const pn = numsIn(progress);
    const ownedDom = parseNum(row.querySelector(".cost-owned")?.textContent ?? "");
    if (pn.length >= 2) {
      const req = pn[1];
      const dep = pn[0];
      const owned = Number.isFinite(ownedDom) ? ownedDom : 0;
      const gap = Math.max(0, Math.round(req - dep - owned));
      return { gap, req, dep, owned };
    }
    // 没有可解析的进度条时按 0 处理
    return { gap: 0, req: null, dep: 0, owned: 0 };
  }

  function costName(row) {
    return (row.querySelector(".cost-name")?.textContent ?? "")
      .replace(/\s+/g, " ")
      .replace(/\s*[×x]\s*\d+\s*$/i, "") // 少数界面会把“×数量”写进名称
      .trim();
  }

  function collectCostRows(panel = activePanel(), cat = null) {
    if (!panel) return [];
    const out = [];
    const inv = cat ? getGameStore()?.inventory ?? [] : [];
    for (const row of panel.querySelectorAll(".block-costs .cost-row")) {
      const name = costName(row);
      if (!name || /金币|gold/i.test(name)) continue;
      // 同一面板里可能同时存在多个子建筑的隐藏成本行，跳过不可见的
      const rect = row.getBoundingClientRect?.();
      if (rect && (rect.width < 2 || rect.height < 2)) continue;
      try {
        const s = getComputedStyle(row);
        if (s.display === "none" || s.visibility === "hidden") continue;
      } catch {}
      const info = rowInfo(row);
      let owned = info.owned;
      // 用真实背包数量替代界面上的“背包 X”，并排除强化过的物品
      if (cat && info.req != null) {
        const itemId = cat.idByName?.get(name);
        let matched = false;
        let sum = 0;
        for (const it of inv) {
          const same = itemId != null ? it.itemId === itemId : it.name === name;
          if (!same) continue;
          matched = true;
          if ((it.enhancementLevel ?? 0) === 0) sum += Number(it.quantity) || 0;
        }
        if (matched) owned = sum;
      }
      const gap = info.req != null ? Math.max(0, Math.round(info.req - info.dep - owned)) : 0;
      out.push({ row, name, gap, req: info.req, dep: info.dep, owned });
    }
    return out;
  }

  function collectGoals(panel = activePanel(), cat = null) {
    return collectCostRows(panel, cat).filter((row) => row.gap > 0);
  }

  // 当前成本页属于哪个子建筑：优先用设施图标/名称，退回完整的“需求清单”指纹
  function currentSourceKey(rows) {
    const card =
      document.querySelector(".lodge-panel button.side-card--facility.active") ??
      document.querySelector(".lodge-panel .side-card--facility.active");
    if (card) {
      const icon = [...card.querySelectorAll("use")]
        .map((u) => u.getAttribute("xlink:href") ?? u.getAttribute("href") ?? "")
        .map((h) => h.match(/(?:svg-icon:|#icon-)([A-Za-z]+)/i)?.[1]?.toLowerCase() ?? null)
        .find(Boolean);
      if (icon) return `facility:${icon}`;
      const name = (card.querySelector(".side-card-name, .side-card-title, .name")?.textContent ?? "")
        .replace(/\s+/g, " ")
        .trim();
      if (name) return `facility:${name}`;
    }
    // 识别不到子建筑时按成本清单区分主建筑/不同子建筑，避免互相覆盖
    const fp = rows.map((g) => `${g.name}:${g.req ?? "?"}`).sort().join("|");
    return `plan:${fp}`;
  }

  function activeSourceLabel() {
    const card =
      document.querySelector(".lodge-panel button.side-card--facility.active") ??
      document.querySelector(".lodge-panel .side-card--facility.active");
    if (!card) return "主建筑";
    const name = (card.querySelector(".side-card-name, .side-card-title, .name")?.textContent ?? "")
      .replace(/\s+/g, " ")
      .trim();
    if (name) return name;
    const icon = [...card.querySelectorAll("use")]
      .map((u) => u.getAttribute("xlink:href") ?? u.getAttribute("href") ?? "")
      .map((h) => h.match(/(?:svg-icon:|#icon-)([A-Za-z]+)/i)?.[1] ?? null)
      .find(Boolean);
    return icon ? `子建筑·${icon}` : "子建筑";
  }

  /* ============================================================
     界面
     ============================================================ */
  const BAR_CSS = [
    "position:relative;z-index:2;margin:6px 0;padding:7px 10px;border-radius:8px;",
    "background:rgba(250,204,21,.06);border:1px solid rgba(250,204,21,.22);color:#e6edf3;",
    'font:12px/1.5 system-ui,-apple-system,"Microsoft YaHei",sans-serif;',
  ].join("");

  const BTN_CSS = [
    "all:unset;cursor:pointer;padding:2px 9px;border-radius:5px;font-size:11px;",
    "background:rgba(250,204,21,.14);border:1px solid rgba(250,204,21,.45);color:#facc15;",
    "white-space:nowrap;",
  ].join("");

  function barHtml() {
    return `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <b style="font-size:12px;color:#facc15;">⭐ 渔舍一键收藏</b>
        <span class="fh-lf-source" style="font-size:11px;opacity:.7;"></span>
        <span class="fh-lf-info" style="font-size:11px;opacity:.7;"></span>
        <span style="flex:1;"></span>
        <button type="button" data-fh-lf="direct" style="${BTN_CSS}"
          title="只收藏这次渔舍升级直接需要的材料">直接材料</button>
        <button type="button" data-fh-lf="chain" style="${BTN_CSS}"
          title="连同制造这些材料所需的中间件和原始采集物一起收藏">全链条</button>
        <button type="button" data-fh-open-panel="1" style="${BTN_CSS}"
          title="打开按同一条生产链分组的收藏面板">🐟 分组</button>
      </div>
      <div class="fh-lf-msg" style="font-size:11px;opacity:.7;margin-top:4px;line-height:1.5;"></div>`;
  }

  function ensureBar(panel) {
    let bar = document.getElementById(BAR_ID);
    if (!bar) {
      bar = document.createElement("div");
      bar.id = BAR_ID;
      bar.style.cssText = BAR_CSS;
      bar.innerHTML = barHtml();
    }
    if (!bar._fhLfBound) {
      bar._fhLfBound = true;
      // 直接绑在按钮容器上：即使游戏在祖先节点上 stopPropagation 也能响应
      bar.addEventListener("click", (ev) => {
        const open = ev.target?.closest?.("[data-fh-open-panel]");
        if (open) {
          ev.preventDefault();
          ev.stopPropagation();
          togglePanel();
          return;
        }
        const btn = ev.target?.closest?.("[data-fh-lf]");
        if (!btn) return;
        ev.preventDefault();
        ev.stopPropagation();
        run(btn.dataset.fhLf === "chain" ? "chain" : "direct", bar);
      });
    }
    const anchor = panel.querySelector(".block-costs") ?? null;
    const parent = anchor?.parentNode ?? panel;
    if (bar.parentNode !== parent || (anchor && bar.nextElementSibling !== anchor)) {
      parent.insertBefore(bar, anchor ?? null);
    }
    return bar;
  }

  function setInfo(bar, goals) {
    if (!bar?.isConnected) return;
    const info = bar.querySelector(".fh-lf-info");
    if (info) {
      const total = goals.reduce((s, x) => s + x.gap, 0);
      const text = goals.length ? `缺口 ${goals.length} 项 · 约 ${fmt(total)} 件` : "当前升级材料已备齐";
      if (info.textContent !== text) info.textContent = text;
    }
    const off = !goals.length;
    for (const b of bar.querySelectorAll("[data-fh-lf]")) {
      b.disabled = off;
      b.style.opacity = off ? ".45" : "1";
      b.style.cursor = off ? "default" : "pointer";
    }
  }

  function renderRowGaps(panel, cat) {
    if (!panel) return;
    const infos = collectCostRows(panel, cat);
    const seen = new Set();
    for (const info of infos) {
      const row = info.row;
      if (!row) continue;
      seen.add(row);
      let el = row.querySelector(".fh-lf-row-gap");
      if (!el) {
        el = document.createElement("span");
        el.className = "fh-lf-row-gap";
        el.style.cssText = "font-weight:700;white-space:nowrap;margin-left:6px;font-size:11px;";
        const meta = row.querySelector(".cost-meta");
        if (meta) meta.appendChild(el);
        else row.appendChild(el);
      }
      const text = info.gap > 0 ? `还差 ${fmt(info.gap)}` : "已备齐";
      if (el.textContent !== text) el.textContent = text;
      const color = info.gap > 0 ? "#e8b45a" : "#7fd4a0";
      if (el.style.color !== color) el.style.color = color;
      const title = `需求 ${info.req ?? "?"} − 已存 ${info.dep ?? "?"} − 背包 ${info.owned ?? "?"}`;
      if (el.title !== title) el.title = title;
    }
    for (const el of panel.querySelectorAll(".fh-lf-row-gap")) {
      if (!seen.has(el.closest(".cost-row"))) el.remove();
    }
  }

  function setMsg(bar, text, tone) {
    const el = bar?.querySelector(".fh-lf-msg");
    if (!el) return;
    el.textContent = text || "";
    el.style.color = tone === "err" ? "#f87171" : tone === "warn" ? "#fbbf24" : "#7fe0b8";
  }

  let catalogCache = { store: null, api: null, cat: null };
  function catalogFor(g) {
    if (catalogCache.store === g && catalogCache.api === apiData && catalogCache.cat) return catalogCache.cat;
    const cat = buildCatalog(g, apiData);
    catalogCache = { store: g, api: apiData, cat };
    return cat;
  }

  let favRunning = false;
  async function run(mode, bar) {
    if (!enabled || favRunning) return;
    favRunning = true;
    try {
      const g = getGameStore();
      if (!g) {
        setMsg(bar, "游戏数据还没加载好，等进入游戏后再点一次。", "warn");
        return;
      }
      if (!collectCostRows().some((row) => row.gap > 0)) {
        setMsg(bar, "当前没有材料缺口，不需要收藏。", "warn");
        return;
      }

      // 首次点击时先补齐物品/配方定义（有缓存时几乎瞬间完成）
      if (!apiData) setMsg(bar, "正在同步物品/配方数据…", "warn");
      const api = await ensureApiData().catch(() => null);
      const apiFailed = !api;

      const live = getGameStore() ?? g;
      const cat = catalogFor(live);
      const rows = collectCostRows(undefined, cat);
      const goals = rows.filter((row) => row.gap > 0);
      if (!goals.length) {
        setMsg(bar, "当前没有材料缺口，不需要收藏。", "warn");
        return;
      }

      const canonicalGoals = goals.map((gl) => {
        const id = cat.idByName?.get(gl.name) ?? gl.itemId ?? null;
        const name = (id != null ? cat.nameById?.get(id) : null) ?? gl.name;
        return { ...gl, itemId: id, name };
      });
      const { groups, skipped } = buildBatch(canonicalGoals, live, cat, mode);

      if (!groups.length) {
        setMsg(
          bar,
          `没有可收藏的材料${skipped.length ? "：" + skipped.join("、") + "（既没有配方，也不是采集资源）" : ""}`,
          "err"
        );
        return;
      }

      const sourceKey = currentSourceKey(rows);
      const batch = groups.flatMap((grp) => grp.items);
      const res = mergeFavs(batch, sourceKey);
      const parts = [];
      parts.push(`已合并 ${batch.length} 项 · ${groups.length} 组${mode === "chain" ? "（全链条）" : ""}`);
      if (skipped.length) {
        parts.push(`跳过 ${skipped.length} 项：${skipped.slice(0, 6).join("、")}${skipped.length > 6 ? " 等" : ""}`);
      }
      if (res.dropped) parts.push(`超出 ${FAV_MAX} 项上限，丢弃 ${res.dropped} 项`);
      if (apiFailed) parts.push("物品/配方接口不可用，结果可能缺少基础原料");
      setMsg(bar, parts.join("；"), skipped.length || res.dropped || apiFailed ? "warn" : "ok");
      if (panel) renderPanel(true);
    } catch (e) {
      console.warn(TAG, "计算失败:", e);
      setMsg(bar, `计算失败：${e?.message ?? e}`, "err");
    } finally {
      favRunning = false;
    }
  }

  function tick() {
    if (!enabled) {
      document.getElementById(BAR_ID)?.remove();
      for (const el of document.querySelectorAll(".fh-lf-row-gap")) el.remove();
      installNav();
      if (panel) renderPanel(false);
      return;
    }
    const lodgePanel = activePanel();
    const g = getGameStore();
    const cat = g ? catalogFor(g) : null;
    if (!lodgePanel) {
      document.getElementById(BAR_ID)?.remove();
    } else {
      const bar = ensureBar(lodgePanel);
      const srcText = `当前：${activeSourceLabel()}`;
      const src = bar.querySelector(".fh-lf-source");
      if (src && src.textContent !== srcText) src.textContent = srcText;
      setInfo(bar, collectGoals(lodgePanel, cat));
      renderRowGaps(lodgePanel, cat);
    }
    for (const el of document.querySelectorAll(".fh-lf-row-gap")) {
      if (!lodgePanel || !lodgePanel.contains(el)) el.remove();
    }
    installNav();
    if (panel) renderPanel(false);
  }

  /* ============================================================
     自建“渔舍收藏”面板：按生产链分组，组内采集 → 制作
     ============================================================ */
  let panel = null;
  let nav = null;
  let panelGroups = [];
  const collapsedGroups = new Set();
  const knownGroups = new Set();
  let autoCheckOpen = false;
  let clearArmUntil = 0;
  let lastFavJson = null;

  const PANEL_BTN = [
    "all:unset;cursor:pointer;padding:2px 8px;border-radius:5px;font-size:11px;",
    "background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.13);color:#c9d1d9;white-space:nowrap;",
  ].join("");
  const PANEL_DANGER = [
    "all:unset;cursor:pointer;padding:2px 8px;border-radius:5px;font-size:11px;",
    "background:rgba(248,113,113,.12);border:1px solid rgba(248,113,113,.35);color:#f87171;white-space:nowrap;",
  ].join("");

  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const favKey = (f) => `${f.kind}|${f.id}`;

  const CHECK_LS = "fishidle-lodge-fav.checks";
  const AUTO_LS = "fishidle-lodge-fav.auto";
  const SKIP_LS = "fishidle-lodge-fav.skips";
  const checkedItems = new Set();
  const autoChecked = new Set();
  const autoSkipped = new Set();
  const loadSet = (key) => {
    const out = new Set();
    try {
      for (const k of JSON.parse(localStorage.getItem(key) || "[]")) {
        if (typeof k === "string") out.add(k);
      }
    } catch {}
    return out;
  };
  for (const k of loadSet(CHECK_LS)) checkedItems.add(k);
  for (const k of loadSet(AUTO_LS)) autoChecked.add(k);
  for (const k of loadSet(SKIP_LS)) autoSkipped.add(k);

  function persistChecks() {
    try {
      localStorage.setItem(CHECK_LS, JSON.stringify([...checkedItems]));
    } catch {}
  }

  function persistAuto() {
    try {
      localStorage.setItem(AUTO_LS, JSON.stringify([...autoChecked]));
      localStorage.setItem(SKIP_LS, JSON.stringify([...autoSkipped]));
    } catch {}
  }

  function isChecked(f) {
    return checkedItems.has(favKey(f));
  }

  function setChecked(f, on) {
    const k = favKey(f);
    if (on) {
      checkedItems.add(k);
      autoChecked.delete(k);
      autoSkipped.delete(k);
    } else {
      checkedItems.delete(k);
      autoChecked.delete(k);
      autoSkipped.add(k);
    }
    persistChecks();
    persistAuto();
  }

  function clearChecked(f) {
    const k = favKey(f);
    checkedItems.delete(k);
    autoChecked.delete(k);
    autoSkipped.delete(k);
    persistChecks();
    persistAuto();
  }

  const groupKeyOf = (grp) => grp.items.map(favKey).sort().join("~");

  function groupCheckState(grp) {
    const total = grp.items.length;
    let count = 0;
    for (const f of grp.items) if (isChecked(f)) count++;
    return { total, count, checked: total > 0 && count === total, some: count > 0 && count < total };
  }

  // 需要收集的“件数”：新数据直接读 need；旧数据按次数 × 每次产出估算
  function needOf(f, cat) {
    const n = Number(f.need);
    const srcCount = Object.keys(f.sources ?? {}).length;
    const needCount = Object.keys(f.needs ?? {}).length;
    if (Number.isFinite(n) && n > 0 && needCount >= srcCount) return n;
    const hit = cat?.lookup?.(f.name, null) ?? {};
    if (hit.recipe) return Math.max(1, Math.ceil((Number(f.count) || 0) * resultQty(hit.recipe)));
    if (hit.resource) {
      // 旧收藏的次数是按 baseYield 算的，用 baseYield 反推需要件数
      const base = Number(hit.resource.baseYield);
      const per = Number.isFinite(base) && base > 0 ? base : gatherYield(hit.resource);
      return Math.max(1, Math.ceil((Number(f.count) || 0) * per));
    }
    return 0;
  }

  // 面板/启动用的次数：采集按 yieldMin 保底，制造按 resultQuantity
  function countOf(f, cat) {
    const need = needOf(f, cat);
    if (!(need > 0)) return Math.max(1, Number(f.count) || 1);
    const hit = cat?.lookup?.(f.name, null) ?? {};
    if (hit.recipe) return Math.max(1, Math.ceil(need / resultQty(hit.recipe)));
    if (hit.resource) return Math.max(1, Math.ceil(need / gatherYieldMin(hit.resource)));
    return Math.max(1, Number(f.count) || 1);
  }

  function inventoryMap(g, cat) {
    const inv = new Map();
    for (const it of g?.inventory ?? []) {
      if ((it?.enhancementLevel ?? 0) !== 0) continue;
      const qty = Number(it.quantity) || 0;
      if (it?.itemId != null) inv.set(it.itemId, (inv.get(it.itemId) ?? 0) + qty);
      const name = cat?.nameById?.get(it?.itemId) ?? it?.name;
      if (name) inv.set(name, (inv.get(name) ?? 0) + qty);
    }
    return inv;
  }

  function haveOf(f, cat, inv) {
    const hit = cat?.lookup?.(f.name, null) ?? {};
    const itemId = hit.recipe ? craftedId(hit.recipe) : hit.resource?.itemId ?? null;
    if (itemId != null) return inv.get(itemId) ?? inv.get(f.name) ?? 0;
    return inv.get(f.name) ?? 0;
  }

  // 打开面板时按“背包数量 ≥ 需要件数”自动勾选；库存不足时撤销自动勾选
  function autoCheckCollected(favs, cat, g = getGameStore()) {
    if (!autoCheckEnabled || !cat || !g) return 0;
    const inv = inventoryMap(g, cat);
    let changed = 0;
    for (const f of favs) {
      const key = favKey(f);
      if (autoSkipped.has(key)) continue; // 用户手动取消过，不再自动勾
      const need = needOf(f, cat);
      const qualifies = need > 0 && haveOf(f, cat, inv) >= need;
      if (qualifies) {
        if (!checkedItems.has(key)) {
          checkedItems.add(key);
          autoChecked.add(key);
          changed++;
        }
      } else if (autoChecked.has(key)) {
        // 之前自动勾过，但现在库存/需求不满足了
        checkedItems.delete(key);
        autoChecked.delete(key);
        changed++;
      }
    }
    if (changed) {
      persistChecks();
      persistAuto();
    }
    return changed;
  }

  function favByKey(key) {
    for (const f of loadFavs()) if (favKey(f) === key) return f;
    return null;
  }

  function syncPanelPos() {
    if (!panel?.isConnected) return;
    const host = document.querySelector(".center-content") ?? document.querySelector("main.game-layout__main");
    if (!host) {
      Object.assign(panel.style, {
        left: "50%", top: "8%", transform: "translateX(-50%)",
        width: "min(860px,94vw)", height: "84vh",
      });
      return;
    }
    const r = host.getBoundingClientRect();
    Object.assign(panel.style, {
      left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px", transform: "none",
    });
  }

  function hidePanel() {
    panel?.remove();
    panel = null;
    nav?.classList.remove("active");
  }

  function persistEnabled() {
    try {
      localStorage.setItem(ENABLED_LS, enabled ? "1" : "0");
    } catch {}
  }

  function setEnabled(on) {
    enabled = !!on;
    persistEnabled();
    if (!enabled) document.getElementById(BAR_ID)?.remove();
    if (panel) renderPanel(true);
    if (enabled) tick();
  }

  function setAutoCheck(on) {
    autoCheckEnabled = !!on;
    try {
      localStorage.setItem(AUTOCHECK_LS, autoCheckEnabled ? "1" : "0");
    } catch {}
    if (autoCheckEnabled) autoCheckOpen = true;
    if (panel) renderPanel(true);
  }

  function togglePanel() {
    if (panel) {
      hidePanel();
      return;
    }
    panel = document.createElement("div");
    panel.id = PANEL_ID;
    panel.style.cssText = [
      "position:fixed;z-index:9998;overflow-y:auto;padding:14px;box-sizing:border-box;",
      "background:rgba(13,17,24,.97);color:#e6edf3;font:13px/1.55 system-ui,-apple-system,'Microsoft YaHei',sans-serif;",
      "border-radius:10px;box-shadow:0 8px 32px rgba(0,0,0,.5);backdrop-filter:blur(4px);",
    ].join("");
    document.body.appendChild(panel);
    panel.addEventListener("click", onPanelClick);
    syncPanelPos();
    lastFavJson = null;
    // 每次打开都按 check 状态重新决定默认折叠
    collapsedGroups.clear();
    knownGroups.clear();
    autoCheckOpen = true;
    renderPanel(true);
    nav?.classList.add("active");
  }

  function panelRow(f, inv, cat) {
    const key = favKey(f);
    const checked = isChecked(f);
    const isGather = f.kind === "Gathering";
    const derived = cat ? countOf(f, cat) : Number(f.count) || 0;
    const count = derived === 0 ? "∞" : fmt(derived);
    const need = cat ? needOf(f, cat) : 0;
    const have = cat && inv ? haveOf(f, cat, inv) : 0;
    const hint = need > 0 ? `需 ${fmt(need)} 件，现有 ${fmt(have)} 件` : "标记为已收集";
    const action = isGather ? "采集" : "制造";
    const res = isGather && cat ? cat.lookup(f.name, null).resource : null;
    const minY = res ? gatherYieldMin(res) : 0;
    const maxY = res ? Number(res.yieldMax) || Number(res.baseYield) || minY : 0;
    const avgY = res ? gatherYield(res) : 0;
    const avgCount = avgY > 0 && need > 0 ? Math.ceil(need / avgY) : null;
    const yieldHint = res
      ? `每次 ${minY}-${maxY} 个，保底约 ${count} 次${avgCount != null ? `，平均约 ${fmt(avgCount)} 次` : ""}`
      : "";
    const qtyText = need > 0
      ? `需 ${fmt(need)} 件 · ${action} ${count} 次${isGather ? "（保底）" : ""}`
      : `合计 ${count} 次`;
    const sources = f.sources && typeof f.sources === "object" ? Object.entries(f.sources) : [];
    const detail = sources
      .map(([k, v]) => `${String(k).replace(/^facility:/, "子建筑·").replace(/^plan:/, "清单·").replace(/^lodge$/, "渔舍").replace(/^legacy$/, "旧版")} ${v}`)
      .join(" / ");
    const merged = sources.length > 1 ? ` · ${sources.length} 处` : "";
    return `<div style="display:grid;grid-template-columns:auto minmax(130px,1fr) auto auto auto auto;gap:8px;align-items:center;padding:6px 10px;border-top:1px solid rgba(255,255,255,.05);${checked ? "opacity:.55;" : ""}">
        <input type="checkbox" data-check-item="${esc(key)}"${checked ? " checked" : ""}
          title="${esc(checked ? `已收集（${hint}）` : hint)}" style="accent-color:#facc15;width:14px;height:14px;margin:0;cursor:pointer;">
        <div style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
          <b style="font-weight:600;${checked ? "text-decoration:line-through;" : ""}">${esc(f.name)}</b>
          <span style="font-size:10px;padding:1px 5px;border-radius:4px;margin-left:6px;background:${isGather ? "rgb(21,94,90)" : "rgb(75,85,99)"};">${isGather ? "采集" : "制造"}</span>
        </div>
        <div title="${esc([detail, yieldHint].filter(Boolean).join(" · "))}" style="opacity:.75;font-variant-numeric:tabular-nums;">${qtyText}${merged}</div>
        <button type="button" data-fav-start="${esc(key)}" style="${PANEL_BTN}">▶ 开始</button>
        <button type="button" data-fav-queue="${esc(key)}" style="${PANEL_BTN}">＋ 入队</button>
        <button type="button" data-fav-del="${esc(key)}" style="${PANEL_DANGER}" title="删除这一项">✕</button>
      </div>`;
  }

  function renderPanel(force) {
    if (!panel) return;
    let raw = "[]";
    try {
      raw = localStorage.getItem(FAV_LS) || "[]";
    } catch {}
    if (!force && !autoCheckOpen && raw === lastFavJson) return;
    lastFavJson = raw;

    const scrollTop = panel.scrollTop;
    const favs = loadFavs();

    // 清理已经不在收藏里的 check 记录
    const validKeys = new Set(favs.map(favKey));
    let pruned = false;
    for (const k of checkedItems) {
      if (!validKeys.has(k)) {
        checkedItems.delete(k);
        pruned = true;
      }
    }
    for (const k of autoChecked) {
      if (!validKeys.has(k)) {
        autoChecked.delete(k);
        pruned = true;
      }
    }
    for (const k of autoSkipped) {
      if (!validKeys.has(k)) {
        autoSkipped.delete(k);
        pruned = true;
      }
    }
    if (pruned) {
      persistChecks();
      persistAuto();
    }

    const g = getGameStore();
    const cat = g ? catalogFor(g) : null;
    if (autoCheckOpen && cat && g) {
      if (autoCheckEnabled) autoCheckCollected(favs, cat, g);
      autoCheckOpen = false;
    }
    const inv = cat && g ? inventoryMap(g, cat) : new Map();
    const checkedTotal = favs.filter(isChecked).length;

    const groups = favs.length
      ? cat
        ? groupFavorites(favs, cat)
        : favs.map((f) => ({ label: f.name, depth: 0, items: [f] }))
      : [];
    panelGroups = groups;

    const groupKeys = new Set(groups.map(groupKeyOf));
    for (const k of knownGroups) if (!groupKeys.has(k)) knownGroups.delete(k);
    for (const k of collapsedGroups) if (!groupKeys.has(k)) collapsedGroups.delete(k);

    // 新出现的组：全勾选默认折叠，否则默认展开
    for (const grp of groups) {
      const key = groupKeyOf(grp);
      if (knownGroups.has(key)) continue;
      knownGroups.add(key);
      if (groupCheckState(grp).checked) collapsedGroups.add(key);
      else collapsedGroups.delete(key);
    }

    const clearArmed = Date.now() < clearArmUntil;
    let html = `<div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;flex-wrap:wrap;">
        <b style="font-size:15px;">🐟 渔舍收藏</b>
        <span style="opacity:.6;font-size:12px;">${groups.length} 组 · ${favs.length} 项 · 已收集 ${checkedTotal}</span>
        <span style="flex:1;"></span>
        <label style="display:flex;align-items:center;gap:4px;font-size:11px;opacity:.8;cursor:pointer;">
          <input type="checkbox" data-toggle-autocheck="1"${autoCheckEnabled ? " checked" : ""}
            style="accent-color:#facc15;width:13px;height:13px;margin:0;cursor:pointer;">自动勾选
        </label>
        <button type="button" data-reset-checks="1" style="${PANEL_BTN}">重置勾选</button>
        <button type="button" data-toggle-enabled="1" style="${PANEL_BTN}">${enabled ? "停用工具条" : "启用工具条"}</button>
        <button type="button" data-clear-all="1" style="${PANEL_DANGER}">${clearArmed ? "再点一次确认清空" : "清空全部"}</button>
        <span data-panel-close="1" title="关闭" style="cursor:pointer;opacity:.6;font-size:14px;padding:0 2px;">✕</span>
      </div>
      <div class="fh-lf-panel-msg" style="font-size:11px;min-height:15px;color:#7fe0b8;margin-bottom:2px;"></div>`;

    if (!favs.length) {
      html += `<div style="opacity:.55;padding:36px 0;text-align:center;line-height:1.9;">
          还没有渔舍收藏。<br>打开渔舍面板，点「直接材料」或「全链条」。
        </div>`;
    } else {
      groups.forEach((grp, gi) => {
        const key = groupKeyOf(grp);
        const open = !collapsedGroups.has(key);
        const st = groupCheckState(grp);
        html += `<div style="margin:10px 0;border:1px solid rgba(250,204,21,.18);border-radius:10px;overflow:hidden;${st.checked ? "opacity:.75;" : ""}">
          <div data-group-head="${gi}" style="display:flex;align-items:center;gap:8px;padding:7px 10px;cursor:pointer;background:rgba(250,204,21,.06);">
            <input type="checkbox" data-check-group="${gi}"${st.checked ? " checked" : ""}
              title="整组标记为已收集" style="accent-color:#facc15;width:14px;height:14px;margin:0;cursor:pointer;">
            <span style="opacity:.7;">${open ? "▾" : "▸"}</span>
            <b style="${st.checked ? "text-decoration:line-through;" : ""}">${esc(grp.label)}</b>
            <span style="opacity:.55;font-size:11px;">已 ${st.count}/${grp.items.length} 项</span>
            <span style="flex:1;"></span>
            <button type="button" data-del-group="${gi}" style="${PANEL_DANGER}">删除整组</button>
          </div>
          ${open ? grp.items.map((f) => panelRow(f, inv, cat)).join("") : ""}
        </div>`;
      });
    }
    panel.innerHTML = html;
    for (const el of panel.querySelectorAll("[data-check-group]")) {
      const gi = Number(el.dataset.checkGroup);
      const grp = panelGroups[gi];
      if (grp) el.indeterminate = groupCheckState(grp).some;
    }
    panel.scrollTop = scrollTop;
  }

  function setPanelMsg(text, tone) {
    const el = panel?.querySelector(".fh-lf-panel-msg");
    if (!el) return;
    el.textContent = text || "";
    el.style.color = tone === "err" ? "#f87171" : tone === "warn" ? "#fbbf24" : "#7fe0b8";
  }

  function startFav(f, toQueue) {
    const g = getGameStore();
    if (!g) {
      setPanelMsg("游戏数据还没加载好。", "warn");
      return;
    }
    const cat = catalogFor(g);
    const count = cat ? countOf(f, cat) : f.count;
    try {
      if (f.kind === "Gathering") {
        const r = (g.resources ?? []).find((x) => x.id === f.id);
        if (!r) {
          setPanelMsg(`资源不存在：${f.name}`, "err");
          return;
        }
        if (toQueue) {
          g.addToQueue("Gathering", r.skillType, r.locationId ?? null, r.id, null, null, null, null,
            count, null, null, null, null, null, null, null, false, 0);
        } else {
          g.startActivity(r.skillType, r.locationId ?? null, r.id, count, "keep", 0);
        }
      } else if (toQueue) {
        g.addToQueue("Crafting", null, null, null, f.prof, f.id, null, null,
          count, null, null, null, null, null, null, null, false, 0);
      } else {
        g.startCraftingActivity(f.prof, f.id, count, "keep", null);
      }
      setPanelMsg(`${toQueue ? "已入队" : "已开始"}：${f.name}${count === 0 ? "（∞）" : " ×" + count}`, "ok");
    } catch (e) {
      setPanelMsg(`启动失败：${e?.message ?? e}`, "err");
    }
  }

  function onPanelClick(ev) {
    const t = ev.target;
    if (!t?.closest) return;

    if (t.closest("[data-panel-close]")) {
      hidePanel();
      return;
    }

    const ac = t.closest("[data-toggle-autocheck]");
    if (ac) {
      ev.stopPropagation();
      setAutoCheck(ac.checked);
      return;
    }

    const resetChecks = t.closest("[data-reset-checks]");
    if (resetChecks) {
      ev.preventDefault();
      ev.stopPropagation();
      checkedItems.clear();
      autoChecked.clear();
      autoSkipped.clear();
      persistChecks();
      persistAuto();
      renderPanel(true);
      setPanelMsg("已重置勾选", "ok");
      return;
    }

    const toggle = t.closest("[data-toggle-enabled]");
    if (toggle) {
      ev.preventDefault();
      ev.stopPropagation();
      setEnabled(!enabled);
      return;
    }

    const clear = t.closest("[data-clear-all]");
    if (clear) {
      ev.preventDefault();
      ev.stopPropagation();
      if (Date.now() < clearArmUntil) {
        try {
          localStorage.removeItem(FAV_LS);
        } catch {}
        checkedItems.clear();
        autoChecked.clear();
        autoSkipped.clear();
        persistChecks();
        persistAuto();
        clearArmUntil = 0;
        lastFavJson = null;
        renderPanel(true);
      } else {
        clearArmUntil = Date.now() + 3000;
        renderPanel(true);
        setTimeout(() => {
          clearArmUntil = 0;
          if (panel) renderPanel(true);
        }, 3100);
      }
      return;
    }

    const delGroup = t.closest("[data-del-group]");
    if (delGroup) {
      ev.preventDefault();
      ev.stopPropagation();
      const gi = Number(delGroup.dataset.delGroup);
      const grp = panelGroups[gi];
      if (!grp?.items?.length) return;
      const names = new Set(grp.items.map((f) => f.name));
      const favs = loadFavs();
      const items = favs.filter((f) => names.has(f.name));
      if (!items.length) return;
      if (confirm(`删除「${grp.label}」整组 ${items.length} 项收藏？`)) {
        for (const f of items) {
          const k = favKey(f);
          checkedItems.delete(k);
          autoChecked.delete(k);
          autoSkipped.delete(k);
        }
        persistChecks();
        persistAuto();
        saveFavs(favs.filter((f) => !names.has(f.name)));
        lastFavJson = null;
        renderPanel(true);
      }
      return;
    }

    const checkGroup = t.closest("[data-check-group]");
    if (checkGroup) {
      ev.stopPropagation();
      const gi = Number(checkGroup.dataset.checkGroup);
      const grp = panelGroups[gi];
      if (!grp) return;
      const on = !groupCheckState(grp).checked;
      for (const f of grp.items) setChecked(f, on);
      const key = groupKeyOf(grp);
      if (on) collapsedGroups.add(key);
      else collapsedGroups.delete(key);
      renderPanel(true);
      return;
    }

    const checkItem = t.closest("[data-check-item]");
    if (checkItem) {
      ev.stopPropagation();
      const f = favByKey(checkItem.dataset.checkItem);
      if (!f) return;
      setChecked(f, !isChecked(f));
      const grp = panelGroups.find((gr) => gr.items.some((x) => favKey(x) === favKey(f)));
      if (grp) {
        const key = groupKeyOf(grp);
        if (groupCheckState(grp).checked) collapsedGroups.add(key);
        else collapsedGroups.delete(key);
      }
      renderPanel(true);
      return;
    }

    const head = t.closest("[data-group-head]");
    if (head && !t.closest("input, button")) {
      const gi = Number(head.dataset.groupHead);
      const grp = panelGroups[gi];
      const key = grp ? groupKeyOf(grp) : String(gi);
      if (collapsedGroups.has(key)) collapsedGroups.delete(key);
      else collapsedGroups.add(key);
      renderPanel(true);
      return;
    }

    const start = t.closest("[data-fav-start]");
    if (start) {
      ev.preventDefault();
      ev.stopPropagation();
      const f = favByKey(start.dataset.favStart);
      if (f) startFav(f, false);
      return;
    }

    const queue = t.closest("[data-fav-queue]");
    if (queue) {
      ev.preventDefault();
      ev.stopPropagation();
      const f = favByKey(queue.dataset.favQueue);
      if (f) startFav(f, true);
      return;
    }

    const del = t.closest("[data-fav-del]");
    if (del) {
      ev.preventDefault();
      ev.stopPropagation();
      const key = del.dataset.favDel;
      const f = favByKey(key);
      if (!f) return;
      checkedItems.delete(key);
      autoChecked.delete(key);
      autoSkipped.delete(key);
      persistChecks();
      persistAuto();
      saveFavs(loadFavs().filter((x) => favKey(x) !== key));
      lastFavJson = null;
      renderPanel(true);
      setPanelMsg(`已删除：${f.name}`, "ok");
    }
  }

  function installNav() {
    const existing = document.getElementById(NAV_ID);
    if (existing) {
      nav = existing;
      if (panel && !nav.classList.contains("active")) nav.classList.add("active");
      return;
    }
    const entries = [...document.querySelectorAll(".skill-entry")];
    const market = document.querySelector(".skill-entry--market");
    const anchor = market ?? entries[entries.length - 1];
    if (!anchor?.parentNode) return;
    const btn = document.createElement("button");
    btn.id = NAV_ID;
    btn.type = "button";
    btn.className = "skill-entry";
    btn.title = "渔舍收藏分组（FishIdle 渔舍一键收藏）";
    const dv = anchor.getAttributeNames().find((n) => n.startsWith("data-v-"));
    if (dv) btn.setAttribute(dv, "");
    const top = document.createElement("div");
    top.className = "sk-top";
    if (dv) top.setAttribute(dv, "");
    top.innerHTML = `<span class="sk-icon"${dv ? ` ${dv}=""` : ""}><span class="icon-root" style="font-size:22px;">🐟</span></span>` +
      `<span class="sk-name"${dv ? ` ${dv}=""` : ""}>渔舍</span>`;
    btn.appendChild(top);
    btn.onclick = (e) => {
      e.stopPropagation();
      togglePanel();
    };
    if (market) anchor.parentNode.insertBefore(btn, anchor);
    else anchor.parentNode.insertBefore(btn, anchor.nextSibling);
    nav = btn;
    if (panel) nav.classList.add("active");
  }

  window.addEventListener("resize", syncPanelPos);

  /* ============================================================
     启动
     ============================================================ */
  window[API_NAME] = {
    parseNum,
    numsIn,
    fmt,
    buildCatalog,
    gatherYield,
    gatherYieldMin,
    favoriteFor,
    computeChain,
    buildBatch,
    groupFavorites,
    currentSourceKey,
    loadFavs,
    saveFavs,
    mergeFavs,
    collectGoals,
    collectCostRows,
    isChecked,
    setChecked,
    clearChecked,
    setAutoCheck,
    groupCheckState,
    groupKeyOf,
    needOf,
    countOf,
    haveOf,
    autoCheckCollected,
    FAV_LS,
    CHECK_LS,
    FAV_MAX,
  };

  function boot() {
    if (window.__FISHIDLE_LODGE_FAV_BOOTED__) return;
    window.__FISHIDLE_LODGE_FAV_BOOTED__ = true;
    if (!document.body) {
      setTimeout(boot, 300);
      return;
    }
    try {
      if (typeof GM_registerMenuCommand === "function") {
        GM_registerMenuCommand("渔舍面板：开/关", () => setEnabled(!enabled));
      }
    } catch {}
    // 点其他侧栏入口时收起分组面板
    document.addEventListener("click", (e) => {
      if (!panel) return;
      const entry = e.target.closest?.(".skill-entry");
      if (entry && entry.id !== NAV_ID) hidePanel();
    }, true);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && panel) hidePanel();
    });
    let pending = false;
    const schedule = () => {
      if (pending) return;
      pending = true;
      setTimeout(() => {
        pending = false;
        tick();
      }, 120);
    };
    if (typeof MutationObserver === "function") {
      try {
        new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
      } catch {}
    }
    setInterval(tick, 1200);
    tick();
    ensureApiData();
    console.log(`${TAG} v1.9.5 已启动`);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();
