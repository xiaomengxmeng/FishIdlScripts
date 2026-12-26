// ==UserScript==
// @name         FishIdle 战斗统计
// @namespace    fishidle-market-tracker
// @version      5.13.1
// @description  全职业战斗检测（全玩家通用，不绑定任何玩家ID）：秒伤/承伤/回复/总伤害/经验/分均金币（只统计战斗掉落金币，交易行/邮件领取不计入）/按怪命中率/组队分块；战斗历史默认保存 72h，保留每名玩家完整统计、总览摘要与关键掉落时间；支持多选/单条删除；离线重连按战利品表补 HUD；可嵌入聊天栏右侧、拖动边界调整宽度并按宽度自动分栏；技能书与 T8 超稀有掉落提示（自己与队友名字，名称按线上物品目录补全，浮层/面板/顶栏/画中画/标题/可选提示音）；伤害与队伍表中的自己显示角色名；药剂剩余时间按游戏冷却精确计算；油猴菜单只保留“显示悬浮面板 / 显示顶部紧凑战斗条 / 调试模式 / 内存诊断”；隐藏由面板 ✕ 和顶部条“隐藏”各自完成；内容组合、命中率/技能经验贴片、死亡告警、伤害口径、重置统计都在悬浮面板的 ⚙ 选项里；聊天复读始终默认显示；秒伤使用本轮战斗会话计时与有效伤害口径（排除溢出，匹配游戏内 DPS）；手机窄屏适配；适配 messagepack 二进制协议并提示登录/连接异常；内置内存回收上限
// @updateURL    https://raw.githubusercontent.com/xiaomengxmeng/FishIdlScripts/master/FishIdleFightStatistic.user.js
// @downloadURL  https://raw.githubusercontent.com/xiaomengxmeng/FishIdlScripts/master/FishIdleFightStatistic.user.js
// @installURL   https://raw.githubusercontent.com/xiaomengxmeng/FishIdlScripts/master/FishIdleFightStatistic.user.js
// @supportURL   https://github.com/xiaomengxmeng/FishIdlScripts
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
// 8) v5.0.0 HUD 化（参考 FishIdle HUD 1.0.0）：右上角可拖动/收起的分区悬浮面板（战斗/输出与收益/
//    队伍/药剂/命中率/技能经验），画中画置顶小窗，死亡告警（面板闪烁横幅 + 标题提示），
//    保持活跃（后台伪装可见、战斗照常结算），游戏设置页新增“战斗统计”模块开关；
//    旧版顶部单行战斗条保留为可选项（默认关闭）。
// 9) v5.1.0 秒伤修正与显示组合：
//    ① 计时改用本轮战斗会话起点（CombatStarted / 重置统计时刻），与游戏内战斗统计的 session 计时对齐，
//       combatState.startedAt 作为兜底；旧版用 DOM 文本猜时长，容易抓错导致秒伤不对；
//    ② 伤害改用游戏内战斗统计的“有效伤害”（effective = amount - overflow），不再把溢出/过量算进秒伤，
//       并新增“伤害含溢出”开关可切回原始口径；
//    ③ 按 tick seq 去重、摄入 CombatPersonalProgress.events、修正怪物 spell/damage 被误记为自身输出的问题；
//    ④ 显示内容支持“极简/标准/完整/收益/自定义”预设与 8 个分区单独勾选；
//    ⑤ 顶部紧凑战斗条与悬浮面板各自独立开关，面板/顶栏都能单独显示。
// 10) v5.2.0 控制 UI 精简：
//     ① 每个 UI 一个独立开关，不做“界面模式”这种组合状态；面板 ✕ 只隐藏面板，顶栏“隐藏”只隐藏顶栏；
//     ② 油猴菜单新增“一键显示全部 UI / 一键隐藏全部 UI / 仅显示悬浮面板 / 仅显示顶部紧凑战斗条”
//        以及每个 UI 的单独开关，隐藏后随时一键恢复；
//     ③ 去掉面板上的 ▤/▦ 与设置浮层、去掉屏幕上的“战斗”恢复按钮，面板标题栏只保留 📌 ⚡ — ✕；
//     ④ 悬浮面板的显示内容组合移到游戏设置页，面板本身保持干净；手机窄屏下顶栏自动换行。
// 11) v5.3.0 入口归位：
//     ① 油猴菜单只保留“显示悬浮面板 / 显示顶部紧凑战斗条 / 调试模式”，不再有隐藏/一键/模式/组合等菜单项；
//     ② 隐藏分别由面板 ✕、顶部条“隐藏”完成；菜单只负责把对应 UI 再显示出来；
//     ③ 内容组合、命中率/技能经验贴片、死亡告警、伤害含溢出、重置统计全部收进悬浮面板的 ⚙ 选项；
//     ④ 删除游戏设置页的“战斗统计”标签，避免同一设置在两个地方；
//     ⑤ 聊天复读始终默认显示，不再有开关。
// 12) v5.3.1 布局微调：伤害与队伍改为同一张对照表（玩家 × 总伤/秒伤/承伤/回复/死亡），
//     自己的行高亮并排在最上面，队友行依次对应；置顶小窗同样按列对齐。
// 13) v5.3.2 画中画尺寸稳定：PiP 画布高度只在本次会话内向上增长、绝不回缩，
//     取消/结束战斗后内容变短也不会让画中画窗口突然放大；关闭重开重新适配。
// 14) v5.4.0 技能书提示：从 CombatPersonalProgress.events 的 loot 事件识别技能书（spellDefs 的
//     skillBookItemId 反查，900000–909999 兜底），掉书时显示金色浮层，并同步到悬浮面板、顶部紧凑条、
//     画中画、浏览器标题与可选提示音；面板新增“技能书”分区，记录本场数量/最近一本/学习状态；
//     开关放在 ⚙ 里（技能书提示、技能书提示音、技能书分区），本场计数在开战/重置时清零。
// 15) v5.4.1 队友技能书提示：自己的和队友的战利品都识别，浮层/顶栏/画中画按掉落者显示；
//     面板本场统计区分“自己 / 队友”数量，队友掉落不显示自己的背包与已学状态（客户端拿不到队友数据）；
//     同时扫描 PartyCombatState 里的 loot 事件。
// 16) v5.4.2 修复与校准：
//     ① 技能书名称改为按线上公开物品目录 /api/items 的 itemId 补全；运行时 spellDefs 缺少
//        skillBookItemId 时不再一直显示“技能书 #900051”，目录返回后自动补全已显示的记录，
//        并用书名反查技能（学习状态）；
//     ② 药剂剩余时间改用游戏槽位的 currentPotionStartedAt + cooldown（结合 combatUpcoming 最近一次
//        开始时间）计算，不再用“战斗开始至今的平均消耗”；同时修复接口/UI 更新时序造成的库存回跳，
//        保留 DOM 抓取时被丢掉的计时字段。
// 17) v5.5.0 T8 超稀有掉落提示：hook 游戏自己的“最近掉落”回调，按 isRare + tier 8 识别；
//     队友掉落用 loot 事件 + 当前 T8 超稀有 ID 兜底。提示复用技能书的浮层/面板/顶栏/画中画/标题，
//     颜色改为紫色，并在面板新增“T8 超稀有”分区；开关放在 ⚙ 里（提示/提示音/分区）。
// 18) v5.5.1 名称显示：技能书/T8 超稀有的面板明细按掉落者累计并显示队友名字；
//     伤害与队伍表里的自己改用角色名，取不到名字时才退回“自己”。
// 19) v5.5.2 分均金币修正：本场金币/分均金币改为只累加 CombatPersonalProgress.events 里的
//     type:"gold" 战斗事件（与游戏战斗统计同源）；CurrencyUpdated 只维护“累计金币”。
//     交易行领取、邮件领取、任务奖励、出售物品、炼金转化等外部金币不再计入战斗收益。
// 20) v5.5.3 部分场景 gold 事件只在 CombatTick 里，v5.5.2 只读 PersonalProgress 会导致本场金币恒为 0；
//     现在两个通道都读 gold 事件，并共享去重，同一笔金币不会重复计数。
// 21) v5.6.0 战斗历史：
//     ① 停止/结束战斗后延迟 0.8s 归档一场记录，默认保留 72h，可改 24h/7天/30天；
//     ② 每场记录时间、区域、时长、结束原因、自己/队友统计和战斗金币；
//     ③ 记录本场技能书、T8 超稀有、关注物品的绝对时间与本场偏移时间；
//     ④ 面板新增“战斗历史”分区，标题栏 📜 打开全量历史；
//     ⑤ ⚙ 里可编辑关注物品（名称或 itemId），关注掉落会提示并进入历史。
// 22) v5.6.1 区域名与命中率贴片修复：
//     ① 战斗区域优先读当前游戏的 combatState.zoneName，再用 combatZones / 顶部区域标题兜底，
//        不再一直显示“未知区域”；
//     ② 游戏战斗单位 DOM 已改为 .combat-unit--ally / .combat-unit--enemy，命中率贴片改用新选择器，
//        找不到队友卡片时退到战斗面板左上角；贴片提高层级并加背景，确保可见。
// 23) v5.6.2 聊天栏停靠：⚙ 新增“固定到聊天栏右侧”，把悬浮面板固定到聊天栏右半边
//     （.chat-messages 的右半区），随聊天栏尺寸/位置变化；关闭后恢复可拖动浮窗。
// 24) v5.7.0 聊天栏深度嵌入（替换 v5.6.2 的覆盖式停靠）：
//     ① 把 HUD 放进 .chat-panel 内新建的 .fi-chat-hud-host，聊天消息列缩到左半，HUD 占右半；
//     ② 聊天输入框保持整行，位于 HUD 下方；顶部标签/置顶公告保持整行；
//     ③ 随聊天栏缩放/切换自动重算位置；聊天栏重绘导致 host 丢失时自动补回；
//     ④ 聊天栏不存在时暂时回到浮窗，出现后自动嵌入；关闭选项恢复原浮窗位置。
// 25) v5.7.1 嵌入态自适应排版：
//     ① 嵌入时启用紧凑字号/间距，不再沿用浮窗的宽松尺寸；
//     ② 宽右半区把“概览/收益/药剂/命中率/历史”等分区改成两列，伤害表横跨整行；
//     ③ 窄右半区退回单列，并隐藏承伤/回复两列，避免挤压；
//     ④ 头部按钮、分区标题、表格行同步缩小，减少无效空白。
// 26) v5.8.0 离线重连战利品同步：
//     ① 连接从断开恢复时扫描 game.combatLoot / game.recentCombatDrops；
//     ② 整场战利品表作为总量重建技能书/T8 计数，最近掉落作为增量补充；
//     ③ 同步只更新 HUD 计数，不要求时间、不写历史、不弹旧掉落提示。
// 27) v5.8.0 命中率重做：
//     ① 同 monsterDefId/同基础名的怪物合并；
//     ② 贴片改为“总命中 + 前三类怪”紧凑卡；
//     ③ 面板改为总命中 + 分类进度条，不再每怪一行纯文本。
// 28) v5.8.1 面板选项调整：
//     ① 战利品表单独开关；战斗开始/结束自动隐藏战利品表；
//     ② 嵌入聊天栏时增加 30%~70% 宽度滑块，聊天消息与 HUD 按比例分栏；
//     ③ 附加显示移除命中率贴片，只保留面板内的命中率分区。
// 29) v5.8.2 移除宽度滑块，改为直接拖动聊天与 HUD 的边界调整宽度（30%~70%）；
//     拖动实时生效，松开后保存，边界把手有 hover 高亮。
// 30) v5.8.3 修复边界拖动无效：嵌入面板原本 z-index 极高，盖住了 6px 拖动把手；
//     嵌入态面板降到 z-index:0，把手提到 8px 并加宽/常显细线，鼠标可真正命中。
// 31) v5.9.0 嵌入宽度自适应分栏：不再固定两列，按 HUD 实际宽度自动 1/2/3/4 列；
//     伤害表始终横跨整行，其他分区按列数自动留出多排空间。
// 32) v5.9.1 战斗历史支持单条删除：📜 历史每场右侧加“删”按钮，确认后只移除这一场。
// 33) v5.9.2 战斗历史记录新增“经验/时”和“金币/时”，旧记录打开时按总经验/总金币÷时长补算。
// 34) v5.10.0 战斗历史支持多选删除：每条记录左侧勾选框，历史栏支持全选/删除选中 (N)。
// 35) v5.11.0 战斗历史记录增加到“经验明细”：按战斗技能类型保存经验、经验/时、剩余时间；
//     旧记录若只有总经验/总金币，打开时自动按总经验与时长补算。
// 36) v5.11.1 经验明细移除“剩余”列，只保留经验项、经验和经验/时。
// 37) v5.11.2 历史记录选中态优化：勾选后整条记录高亮并显示左侧蓝色标记；
//     删除按钮由粗体“删”字改为低调垃圾桶图标，悬停/选中时更明显。
// 38) v5.11.3 修复单选勾选框不显示勾：点击后延迟到原生 click 默认动作结束再写 checked，
//     避免部分浏览器在 preventDefault 后回滚勾选状态。
// 39) v5.11.4 修复画中画置顶失败：命中率自定义 HTML 分区没有 rows，画中画改为读取 pipRows；
//     同时防御 table.rows / section.rows 不是数组的情况。
// 40) v5.11.5 添加 GitHub raw 的 @updateURL / @downloadURL，后续提高版本号即可自动检查更新。
// 41) v5.11.6 发布文件重命名为 FishIdle.user.js，支持 Tampermonkey 一键安装；
//     @updateURL / @downloadURL / @installURL 同步指向新的 ASCII 文件名。
// 42) v5.11.7 发布文件最终重命名为 FishIdleFightStatistic.user.js，
//     更新地址同步改为新的 ASCII 文件名，便于一键安装与自动更新。
// 43) v5.12.0 内存占用优化：
//     ① 战斗结束/归档后释放时间线、去重 Map、命中率、经验明细等本场大对象；
//     ② 战斗结束 10 分钟后整体重置上一场数据；历史每 60 秒清理过期记录；
//     ③ 历史记录上限 2000→1000、单场掉落 300→150、时间线 500→300；
//     ④ 战利品同步明细最多 80 项，并随战斗开始/结束释放；
//     ⑤ 金币/技能书/超稀有/关注去重表增加硬上限，visibility 包装改用 WeakMap；
//     ⑥ 聊天历史一次性载入也限制为每个频道最近 200 条。
// 44) v5.13.0 历史结构与刷新进一步优化：
//     ① v2 历史保留摘要、每名玩家完整统计、经验明细和关键掉落时间，不再保存 xpByType/xpRemain 冗余 Map；
//     ② 历史上限 500 场/关键掉落 100/时间线 200，旧记录迁移后立即回写；
//     ③ 历史排序缓存，覆盖层分页 30 场，加载更多；关闭覆盖层清空选择；
//     ④ 普通掉落不构造同步对象、不进去重签名；
//     ⑤ 面板/聊天复读/技能贴片/嵌入布局降低刷新频率，隐藏页跳过 UI 绘制。
// 45) v5.13.1 修复 1 秒“界面结束”垃圾记录与未知区域：
//     ① 战斗结束检测改为以 game.combatState 为准，DOM 文案只作兜底；
//     ② 必须连续 5 秒无战斗事件且 store 无战斗才判定界面结束，避免战斗界面改版误判；
//     ③ 自动清理旧版 duration<=2 秒的“界面结束”垃圾历史；
//     ④ zoneName 从 combatState / 活动 / 战斗顶部区域多处兜底，并即时记忆。
(function () {
  "use strict";
  const RS = "\x1e";
  const POS_KEY = "fi-combat-hud-pos";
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
  // v5.4.0：技能书掉落提示的持续时间（浮层/面板横幅/标题共用）
  const BOOK_ALERT_MS = 12000;
  const BOOK_TITLE = "📖 FishIdle 技能书";
  // ============ v5.0.0 保持活跃（参考 FishIdle HUD 1.0.0） ============
  // 游戏在页面 hidden 时会暂停结算；这里把 visibilitychange 事件里的 document.hidden /
  // visibilityState 伪装成可见，让后台战斗继续跑。必须在 document-start 就安装拦截器。
  const KA_LS = "fi-combat-keepalive";
  const keepAlive = {
    on: (() => {
      try {
        return localStorage.getItem(KA_LS) === "1";
      } catch (_) {
        return false;
      }
    })(),
    installed: false,
  };
  // v5.12.0：用 WeakMap 保存 visibility 包装器，避免游戏移除监听后仍被 Map 强引用
  const wrappedVis = new WeakMap();
  function withSpoofedVisibility(fn) {
    const props = [["hidden", false], ["visibilityState", "visible"]];
    try {
      for (const [p, v] of props) Object.defineProperty(document, p, { get: () => v, configurable: true });
      return fn();
    } finally {
      for (const [p] of props) {
        try {
          delete document[p];
        } catch (_) {}
      }
    }
  }
  function installVisibilityInterceptor() {
    if (keepAlive.installed) return;
    keepAlive.installed = true;
    const origAdd = document.addEventListener.bind(document);
    const origRemove = document.removeEventListener.bind(document);
    document.addEventListener = function (type, listener, options) {
      if (type === "visibilitychange" && typeof listener === "function") {
        const wrappedListener = function (...args) {
          if (!keepAlive.on || !document.hidden) return listener.apply(this, args);
          return withSpoofedVisibility(() => listener.apply(this, args));
        };
        wrappedVis.set(listener, wrappedListener);
        return origAdd(type, wrappedListener, options);
      }
      return origAdd(type, listener, options);
    };
    document.removeEventListener = function (type, listener, options) {
      if (type === "visibilitychange" && wrappedVis.has(listener)) {
        const wrappedListener = wrappedVis.get(listener);
        wrappedVis.delete(listener);
        return origRemove(type, wrappedListener, options);
      }
      return origRemove(type, listener, options);
    };
  }
  installVisibilityInterceptor();
  function reportVisibility() {
    try {
      document.dispatchEvent(new Event("visibilitychange"));
    } catch (_) {}
  }
  function setKeepAlive(on) {
    keepAlive.on = !!on;
    try {
      localStorage.setItem(KA_LS, keepAlive.on ? "1" : "0");
    } catch (_) {}
    reportVisibility();
    syncKeepAliveUi();
  }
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
  // ============ v5.6.0 战斗历史（默认保留 72h） ============
  const HISTORY_LS = "fi-combat-history-v1";
  const HISTORY_VERSION = 2;
  const HISTORY_DEFAULT_HOURS = 72;
  // v5.13.0：历史保留“摘要 + 完整玩家统计 + 关键掉落”，场次和关键掉落上限收紧。
  const HISTORY_MAX_RECORDS = 500;
  const HISTORY_MAX_DROPS = 100;
  const HISTORY_MAX_TIMELINE = 200;
  const HISTORY_RETENTION_OPTIONS = [24, 72, 168, 720];
  const historyState = {
    version: HISTORY_VERSION,
    retentionHours: HISTORY_DEFAULT_HOURS,
    watch: [],
    records: [],
  };
  const HISTORY_PAGE_SIZE = 30;
  const historySelection = new Set();
  let historyVisibleIds = [];
  let historyRenderLimit = HISTORY_PAGE_SIZE;
  let historySortCache = null;
  let historySortDirty = true;
  function invalidateHistorySort() {
    historySortDirty = true;
    historySortCache = null;
  }
  function historyRecordId(rec) {
    return String(rec?.id ?? rec?.endedAt ?? "");
  }
  function normalizeWatchEntry(row) {
    if (!row || typeof row !== "object") return null;
    const itemId = Number(row.itemId);
    const name = String(row.name || "").trim();
    if (!Number.isFinite(itemId) && !name) return null;
    return {
      itemId: Number.isFinite(itemId) && itemId > 0 ? itemId : null,
      name: name || (Number.isFinite(itemId) ? `#${itemId}` : ""),
    };
  }
  function normalizeHistoryRecord(row) {
    if (!row || typeof row !== "object") return null;
    const startedAt = Number(row.startedAt);
    const endedAt = Number(row.endedAt);
    if (!Number.isFinite(startedAt) || !Number.isFinite(endedAt) || endedAt <= 0) return null;
    const durationSec = Number(row.durationSec) || Math.max(1, (endedAt - startedAt) / 1000);
    const reason = String(row.reason || "未知");
    // v5.13.1：旧版界面检测误判会生成 1 秒“界面结束”垃圾记录，加载时清理。
    if (reason === "界面结束" && durationSec <= 2) return null;
    const xp = Number(row.xp) || 0;
    const gold = Number(row.gold) || 0;
    const xpPerHour = Number(row.xpPerHour);
    const goldPerHour = Number(row.goldPerHour);
    const cleanXpMap = (value) => {
      if (!value || typeof value !== "object") return {};
      const out = {};
      Object.keys(value).forEach((key) => {
        const n = Number(value[key]);
        if (key && Number.isFinite(n) && n > 0) out[key] = n;
      });
      return out;
    };
    const xpByType = cleanXpMap(row.xpByType);
    const xpRemain = cleanXpMap(row.xpRemain);
    let xpBreakdown = Array.isArray(row.xpBreakdown)
      ? row.xpBreakdown.map((item) => ({
          type: String(item?.type || ""),
          name: String(item?.name || item?.type || ""),
          xp: Number(item?.xp) || 0,
          perHour: Number(item?.perHour) || (durationSec > 0 ? ((Number(item?.xp) || 0) / durationSec) * 3600 : 0),
          level: item?.level == null ? null : Number(item.level),
        })).filter((item) => item.type && item.xp > 0)
      : [];
    if (!xpBreakdown.length) {
      xpBreakdown = Object.keys(xpByType).map((type) => ({
        type,
        name: COMBAT_TYPE_CN[type] || type,
        xp: xpByType[type],
        perHour: durationSec > 0 ? (xpByType[type] / durationSec) * 3600 : 0,
        level: null,
      }));
    }
    const fighters = Array.isArray(row.fighters)
      ? row.fighters.slice(0, 20).map((f) => ({
          id: String(f?.id ?? ""),
          name: String(f?.name || ""),
          type: String(f?.type || ""),
          self: !!f?.self,
          dealt: Number(f?.dealt) || 0,
          taken: Number(f?.taken) || 0,
          healed: Number(f?.healed) || 0,
          deaths: Number(f?.deaths) || 0,
          dps: Number(f?.dps) || 0,
          takenPerSec: Number(f?.takenPerSec) || 0,
          healPerSec: Number(f?.healPerSec) || 0,
        }))
      : [];
    const drops = Array.isArray(row.drops)
      ? row.drops
          .filter((d) => d && (d.kind === "book" || d.kind === "rare" || d.watch))
          .slice(-HISTORY_MAX_DROPS)
          .map((d) => ({
            at: Number(d?.at) || endedAt,
            offsetSec: Number(d?.offsetSec) || 0,
            kind: String(d?.kind || "item"),
            itemId: Number(d?.itemId) || 0,
            name: String(d?.name || ""),
            qty: Number(d?.qty) || 1,
            ownerId: String(d?.ownerId || ""),
            ownerName: String(d?.ownerName || ""),
            self: d?.self !== false,
            watch: !!d?.watch,
          }))
      : [];
    const watchCounts = Array.isArray(row.watchCounts)
      ? row.watchCounts.slice(0, 40).map((w) => ({
          itemId: Number(w?.itemId) || 0,
          name: String(w?.name || ""),
          qty: Number(w?.qty) || 0,
        }))
      : [];
    return {
      id: String(row.id || `${startedAt}-${endedAt}`),
      startedAt,
      endedAt,
      durationSec,
      reason,
      zoneName: String(row.zoneName || ""),
      selfName: String(row.selfName || ""),
      kills: Number(row.kills) || 0,
      xp,
      gold,
      xpPerHour: Number.isFinite(xpPerHour) ? xpPerHour : (durationSec > 0 ? (xp / durationSec) * 3600 : 0),
      goldPerHour: Number.isFinite(goldPerHour) ? goldPerHour : (durationSec > 0 ? (gold / durationSec) * 3600 : 0),
      xpBreakdown,
      fighters,
      drops,
      watchCounts,
      dropsTruncated: row.dropsTruncated || undefined,
    };
  }
  function historyRetentionMs() {
    const hours = Number(historyState.retentionHours) || HISTORY_DEFAULT_HOURS;
    return Math.max(1, hours) * 3600 * 1000;
  }
  function pruneHistory(now, persist = true) {
    const before = historyState.records.length;
    const cutoff = now - historyRetentionMs();
    const records = historyState.records
      .filter((r) =>
        r &&
        Number.isFinite(Number(r.endedAt)) &&
        Number(r.endedAt) >= cutoff &&
        !(String(r.reason) === "界面结束" && Number(r.durationSec) <= 2)
      )
      .sort((a, b) => Number(a.endedAt) - Number(b.endedAt));
    if (records.length > HISTORY_MAX_RECORDS) records.splice(0, records.length - HISTORY_MAX_RECORDS);
    historyState.records = records;
    invalidateHistorySort();
    const validIds = new Set(records.map(historyRecordId));
    historySelection.forEach((id) => {
      if (!validIds.has(id)) historySelection.delete(id);
    });
    if (persist && records.length !== before) saveHistory();
  }
  function saveHistory() {
    try {
      localStorage.setItem(HISTORY_LS, JSON.stringify(historyState));
      return true;
    } catch (_) {
      // 配额不足时丢弃最旧记录再试，避免历史把整个 localStorage 占满
      while (historyState.records.length > 1) {
        historyState.records.splice(0, Math.max(1, Math.ceil(historyState.records.length * 0.1)));
        try {
          localStorage.setItem(HISTORY_LS, JSON.stringify(historyState));
          return true;
        } catch (_) {}
      }
      return false;
    }
  }
  function loadHistory() {
    let parsed = null;
    try {
      const raw = localStorage.getItem(HISTORY_LS);
      if (raw) parsed = JSON.parse(raw);
    } catch (_) {
      parsed = null;
    }
    if (!parsed || typeof parsed !== "object") return;
    const oldVersion = Number(parsed.version) || 1;
    historyState.version = HISTORY_VERSION;
    const hours = Number(parsed.retentionHours);
    historyState.retentionHours = HISTORY_RETENTION_OPTIONS.includes(hours) ? hours : HISTORY_DEFAULT_HOURS;
    historyState.watch = Array.isArray(parsed.watch)
      ? parsed.watch.map(normalizeWatchEntry).filter(Boolean).slice(0, 50)
      : [];
    const rawRecordCount = Array.isArray(parsed.records) ? parsed.records.length : 0;
    historyState.records = Array.isArray(parsed.records)
      ? parsed.records.map(normalizeHistoryRecord).filter(Boolean)
      : [];
    pruneHistory(Date.now(), false);
    // v5.13.0：旧版记录迁移后立即写回，移除 xpByType/xpRemain 等冗余字段；
    // v5.13.1：清理 1 秒“界面结束”误判记录后也回写。
    if (oldVersion !== HISTORY_VERSION || historyState.records.length !== rawRecordCount) saveHistory();
  }
  function watchEntryMatches(itemId, displayName) {
    const id = Number(itemId);
    const name = String(displayName || "").trim();
    return historyState.watch.some((w) => {
      if (w.itemId != null && Number.isFinite(id)) return Number(w.itemId) === id;
      return !!(w.name && name && w.name === name);
    });
  }
  loadHistory();
  const state = {
    ws: null,
    hudPos: loadHudPos(),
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
    // v5.4.0：技能书掉落记录（不持久化；刷新后本场统计重新开始，与战斗统计一致）
    books: {
      sessionTotal: 0,
      sessionSelf: 0,
      sessionTeam: 0,
      sessionByItem: {}, // itemId -> { itemId, name, qty, selfQty, teamQty, spellId, tier }
      recent: [], // [{ at, itemId, qty, name, spellId, tier, ownerId, ownerName, self }]
      seen: new Map(), // 去重：key -> 时间戳
    },
    // v5.5.0：T8 超稀有掉落记录
    rares: {
      sessionTotal: 0,
      sessionSelf: 0,
      sessionTeam: 0,
      sessionByItem: {}, // itemId -> { itemId, name, qty, selfQty, teamQty, tier }
      recent: [], // [{ at, itemId, qty, name, tier, ownerId, ownerName, self }]
      seen: new Map(),
    },
  };
  let DEBUG = false; // v4.3.0 调试模式：油猴菜单切换，控制台输出收到的消息
  try {
    DEBUG = localStorage.getItem("fi-combat-debug") === "1";
  } catch (_) {}
  try {
    hookWebSocket();
  } catch (err) {
    console.error("[FishIdle战斗] WebSocket 挂钩失败", err);
  }
  watchNegotiate(); // v4.4.0：监听 negotiate 返回码，401/403 时给出明确提示
  // v5.4.2：延后加载线上物品目录，避免和游戏启动抢带宽；掉书时若尚未加载完，稍后会自动补名称
  setTimeout(() => loadBookCatalog(), 1200);
  // v5.5.0：尽早 hook 游戏自己的“最近掉落”回调，拿到 isRare/tier/name 判断 T8 超稀有
  let dropHookTimer = setInterval(() => {
    if (hookDropToasts() && dropHookTimer) {
      clearInterval(dropHookTimer);
      dropHookTimer = null;
    }
  }, 300);
  setTimeout(() => {
    if (dropHookTimer) {
      clearInterval(dropHookTimer);
      dropHookTimer = null;
    }
  }, 30000);
  console.log("[FishIdle战斗] 全职业战斗检测已加载（v5.13.1 · messagepack 协议 · HUD 面板 · 修复界面结束误判）", location.href);
  function emptyCombat(active) {
    return {
      active,
      startedAt: active ? Date.now() : 0,
      lastEventAt: active ? Date.now() : 0,
      resetAt: 0,
      dealt: 0,
      taken: 0,
      healed: 0,
      gold: 0,            // v5.5.2：只累加本场战斗的 type:"gold" 事件，不再用总金币差
      goldSeen: new Map(), // 战斗 gold 事件去重
      timeline: [],        // v5.6.0：本场技能书/超稀有/关注物品掉落时间线
      timelineTruncated: false,
      watchRecent: [],     // 关注物品 12 秒提示
      watchSeen: new Map(),
      zoneName: "",
      kills: 0,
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
      hitMonsterMeta: {},
      hitMonsterDefByName: {},
      seenSeq: new Set(), // v5.1.0：按服务端 tick seq 去重，防止重复帧把伤害算两遍
      endedElapsed: null, // v5.1.0：结束瞬间按游戏 startedAt 冻结的时长，用于“上一场”
      elapsedSec: 0, // v5.1.0：本轮有效时长缓存（combatRate 统一使用）
    };
  }
  // v5.12.0：战斗结束后只保留“上一场”摘要需要的字段，释放去重 Map、时间线、命中率等大对象。
  function releaseCombatTransient() {
    const c = state.combat;
    if (!c || c.active) return;
    if (Array.isArray(c.timeline)) c.timeline.length = 0;
    c.timelineTruncated = false;
    if (Array.isArray(c.watchRecent)) c.watchRecent.length = 0;
    if (c.watchSeen instanceof Map) c.watchSeen.clear();
    if (c.goldSeen instanceof Map) c.goldSeen.clear();
    if (c.seenSeq instanceof Set) c.seenSeq.clear();
    c.hitMonsters = {};
    c.hitStats = {};
    c.hitMonsterMeta = {};
    c.hitMonsterDefByName = {};
    c.xpSeen = {};
    c.xpByType = {};
    c.xpRemain = {};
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
    // v5.0.0：旧版顶部战斗条关闭时，空闲/连接提示交给 HUD 面板显示
    if (!HUD_MODULES.legacyBar) {
      hideLegacyHud();
      if (HUD_MODULES.panel) updateCombatPanel();
      return;
    }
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
    // v5.5.2：这里只维护“累计金币”。本场金币/分均金币改由战斗 gold 事件累加，
    // 交易行、邮件、任务奖励等外部金币不会再污染战斗收益。
    state.lastGold = amount;
    if (state.combat.active) renderCombatHud();
  }
  // v5.12.0：去重表在短时间大量事件时也要有硬上限，避免只在“超过 10 秒”后才清理。
  function trimMapToSize(map, max) {
    if (!(map instanceof Map) || map.size <= max) return;
    const extra = map.size - max;
    let removed = 0;
    for (const key of map.keys()) {
      if (removed++ >= extra) break;
      map.delete(key);
    }
  }
  function claimGoldEvent(entry, idx, amount, targetId) {
    const now = Date.now();
    const seen = state.combat.goldSeen;
    if (!(seen instanceof Map)) state.combat.goldSeen = new Map();
    const map = state.combat.goldSeen;
    const stamp = pick(
      entry,
      "id", "Id", "lootId", "LootId", "eventId", "EventId",
      "timestamp", "Timestamp"
    );
    // 同一笔 gold 可能同时出现在 PersonalProgress 和 CombatTick；不把 seq/idx 放进 key，
    // 让两路共享去重键，避免重复计数。
    const key = stamp != null ? `${stamp}|${amount}|${targetId ?? ""}` : `${amount}|${targetId ?? ""}`;
    const prev = map.get(key);
    // 有稳定事件 id/时间戳时窗口长一些；没有时只防瞬时重复帧，避免把两次相同的战斗金币误杀
    const ttl = stamp != null ? 5000 : 600;
    if (prev && now - prev < ttl) return false;
    map.set(key, now);
    if (map.size > 200) {
      for (const [k, at] of map) if (now - at > 10000) map.delete(k);
    }
    trimMapToSize(map, 300);
    return true;
  }
  function ingestGoldEvent(entry, idx) {
    if (!entry || typeof entry !== "object") return;
    const type = String(pick(entry, "type", "Type") || "").toLowerCase();
    if (type !== "gold") return;
    const target = pick(entry, "target", "Target");
    if (kindOf(target) === "player" && !isSelfActor(target)) return;
    const amount = Number(pick(entry, "amount", "Amount"));
    if (!(amount > 0)) return;
    if (!claimGoldEvent(entry, idx, amount, actorId(target))) return;
    state.combat.gold += amount;
    if (state.combat.active) renderCombatHud();
  }
  function handleIncoming(msg) {
    if (!msg || msg.type !== 1 || !msg.target) return;
    const arg = (msg.arguments && msg.arguments[0]) || null;
    if (DEBUG) console.log("[FishIdle战斗][调试] 收到消息", msg.target, msg.target === "CombatTick" ? "" : arg);
    if (msg.target === "CombatPersonalProgress") {
      // v5.1.0：服务端会把一部分伤害事件放在 CombatPersonalProgress.events 里，
      // 旧版只读了技能经验，导致总伤害/秒伤偏低；这里和游戏本体一样一并摄入。
      if (arg && !Array.isArray(arg)) {
        const events = Array.isArray(arg.events) ? arg.events : Array.isArray(arg.Events) ? arg.Events : [];
        // v5.4.0：即使战斗已结束，最后一帧的 loot 事件也要处理（技能书提示）
        events.forEach(ingestLootEvent);
        // v5.5.2：本场金币只累加战斗 gold 事件（与游戏战斗统计同源）
        events.forEach((entry, idx) => ingestGoldEvent(entry, idx));
        if (state.combat.active) events.forEach(ingestEvent);
      }
      const skills = Array.isArray(arg) ? arg : skillRowsFrom(arg);
      if (skills) processCombatSkills(skills);
      if (state.combat.active) {
        renderCombatHud();
        updateCombatPanel();
      }
      return;
    }
    if (msg.target === "CurrencyUpdated") {
      processCurrencyUpdated(arg);
      return;
    }
    if (msg.target === "CombatStarted") {
      // v5.1.0：游戏自己的战斗统计在每次 CombatStarted 都会重新开始（beginSession），
      // 旧版脚本只在“未激活”时开新场，跨场伤害会累计，导致秒伤越来越高。
      const cdRaw = pick(arg, "countdownEndsAt", "CountdownEndsAt");
      const cdMs = cdRaw ? new Date(cdRaw).getTime() : NaN;
      if (!(Number.isFinite(cdMs) && cdMs > Date.now() + 500)) {
        if (state.combat.active) resetCombatMeter();
        else startCombatMeter();
      }
      syncPlayersFromArg(arg);
      rememberZoneFromArg(arg);
      return;
    }
    if (msg.target === "CombatTick") {
      onCombatTick(arg);
      return;
    }
    if (msg.target === "PartyCombatState") {
      // v5.4.1：组队战斗状态里也可能带队友的 loot 事件
      eventList(arg).forEach(ingestLootEvent);
      if (arg && (arg.players || arg.Players)?.length) {
        if (!state.combat.active) startCombatMeter();
        state.combat.lastEventAt = Date.now();
        rememberZoneFromArg(arg);
        syncPlayersFromArg(arg);
        if (state.combat.active) renderCombatHud();
      }
      return;
    }
    // v4.2.0 全职业：EncounterEnded 也作为战斗结束信号，避免个别职业/场景收不到 CombatEnded
    if (msg.target === "CombatEnded" || msg.target === "EncounterEnded") {
      const reason = pick(arg, "reason", "Reason", "endReason", "EndReason") || "战斗结束";
      stopCombatMeter(String(reason));
      return;
    }
    if (msg.target === "CombatPotionSlotsUpdated") {
      ingestPotionSlotsArg(arg);
      if (state.combat.active) renderCombatHud();
      if (HUD_MODULES.panel || HUD_MODULES.deathAlert || HUD_MODULES.bookAlert || HUD_MODULES.rareAlert || HUD_MODULES.watchAlert) updateCombatPanel();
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
    if (msg.target === "StopCombat" || msg.target === "CancelPartyCombat") stopCombatMeter("手动停止");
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
    if (pendingHistoryRecord) flushHistoryRecord();
    resetLootSyncState();
    state.combat = emptyCombat(true);
    state.combat.resetAt = Date.now(); // v5.1.0：本轮统计起点，避免游戏 combatState 尚未刷新时用旧 startedAt 算秒伤
    state.potions.watch = {};
    resetBookSession(); // v5.4.0：新一场技能书计数从 0 开始
    resetRareSession(); // v5.5.0：新一场超稀有计数从 0 开始
    hookDropToasts();
    if (bookCatalogState === "idle" || bookCatalogState === "failed") loadBookCatalog();
    ensureFighter(characterId(), "");
    fetchPotionSlots(true);
    renderCombatHud();
    updateCombatPanel(); // v5.0.0：HUD 面板立即进入战斗态
  }
  let pendingHistoryRecord = null;
  let pendingHistoryTimer = null;
  let historySeq = 0;
  function buildHistoryDrops(startedAt) {
    const timeline = Array.isArray(state.combat.timeline) ? state.combat.timeline : [];
    const normalized = timeline.map((d) => ({
      at: Number(d.at) || Date.now(),
      offsetSec: Math.max(0, Math.round(((Number(d.at) || Date.now()) - startedAt) / 1000)),
      kind: d.kind || "item",
      itemId: Number(d.itemId) || 0,
      name: String(d.name || `#${d.itemId || "?"}`),
      qty: Math.max(1, Number(d.qty) || 1),
      ownerId: d.ownerId || "",
      ownerName: d.ownerName || "",
      self: d.self !== false,
      watch: !!d.watch,
    }));
    const watchMap = new Map();
    normalized.forEach((d) => {
      if (!d.watch) return;
      const key = `${d.itemId}|${d.name}`;
      const cur = watchMap.get(key) || { itemId: d.itemId, name: d.name, qty: 0 };
      cur.qty += d.qty;
      watchMap.set(key, cur);
    });
    const drops = normalized.slice(-HISTORY_MAX_DROPS);
    return {
      drops,
      watchCounts: [...watchMap.values()].sort((a, b) => b.qty - a.qty).slice(0, 40),
      truncated: !!state.combat.timelineTruncated || timeline.length > HISTORY_MAX_DROPS,
    };
  }
  function buildHistoryRecord(reason, startedAt, endedAt, durationSec) {
    // 防止界面检测误判造成 1 秒“界面结束”垃圾历史
    if (String(reason) === "界面结束" && Number(durationSec) <= 2) return null;
    const snap = gameCombatSnapshot();
    const selfId = String(characterId() || "");
    const fighters = fighterList().map((f) => {
      const isSelf = String(f.id) === selfId;
      const dealt = Number(f.dealt) || 0;
      const taken = Number(f.taken) || 0;
      const healed = Number(f.healed) || 0;
      return {
        id: String(f.id),
        name: isSelf ? f.name || selfDisplayName() || "自己" : f.name || `#${f.id}`,
        type: f.type || "",
        self: isSelf,
        dealt,
        taken,
        healed,
        deaths: Number(f.deaths) || 0,
        dps: durationSec > 0 ? dealt / durationSec : 0,
        takenPerSec: durationSec > 0 ? taken / durationSec : 0,
        healPerSec: durationSec > 0 ? healed / durationSec : 0,
      };
    });
    const self = fighters.find((f) => f.self) || null;
    const dropsData = buildHistoryDrops(startedAt);
    const xpByType = {};
    Object.keys(state.combat.xpByType || {}).forEach((type) => {
      const value = Number(state.combat.xpByType[type]) || 0;
      if (value > 0) xpByType[type] = value;
    });
    const skillLevels = new Map(
      (snap?.skills || []).map((s) => [String(s.combatSkillType ?? s.skillType ?? ""), s.level ?? null])
    );
    const xpBreakdown = Object.keys(xpByType).map((type) => ({
      type,
      name: COMBAT_TYPE_CN[type] || type,
      xp: xpByType[type],
      perHour: durationSec > 0 ? (xpByType[type] / durationSec) * 3600 : 0,
      level: skillLevels.get(type) ?? null,
    }));
    const meaningful =
      durationSec >= 3 ||
      !!self && (self.dealt > 0 || self.taken > 0 || self.healed > 0) ||
      (Number(state.combat.gold) || 0) > 0 ||
      (Number(state.combat.xp) || 0) > 0 ||
      (Number(snap?.kills) || 0) > 0 ||
      dropsData.drops.length > 0;
    if (!meaningful) return null;
    return {
      id: `${startedAt}-${endedAt}-${++historySeq}`,
      startedAt,
      endedAt,
      durationSec,
      reason: String(reason || "战斗结束"),
      zoneName: String(snap?.zoneName || state.combat.zoneName || ""),
      selfName: self?.name || selfDisplayName() || "自己",
      kills: Number(snap?.kills ?? state.combat.kills) || 0,
      xp: Number(state.combat.xp) || 0,
      gold: Number(state.combat.gold) || 0,
      xpPerHour: durationSec > 0 ? ((Number(state.combat.xp) || 0) / durationSec) * 3600 : 0,
      goldPerHour: durationSec > 0 ? ((Number(state.combat.gold) || 0) / durationSec) * 3600 : 0,
      xpBreakdown,
      fighters,
      drops: dropsData.drops,
      watchCounts: dropsData.watchCounts,
      dropsTruncated: dropsData.truncated || undefined,
    };
  }
  function flushHistoryRecord() {
    if (pendingHistoryTimer) {
      clearTimeout(pendingHistoryTimer);
      pendingHistoryTimer = null;
    }
    if (!pendingHistoryRecord) return;
    const record = pendingHistoryRecord;
    pendingHistoryRecord = null;
    // 延迟窗口内可能还有最后一两帧掉落，重新取时间线
    const data = buildHistoryDrops(record.startedAt);
    record.drops = data.drops;
    record.watchCounts = data.watchCounts;
    if (data.truncated) record.dropsTruncated = true;
    historyState.records.push(record);
    invalidateHistorySort();
    pruneHistory(Date.now(), false);
    saveHistory();
    refreshHistoryUi();
    releaseCombatTransient();
  }
  function queueHistoryArchive(reason) {
    if (pendingHistoryRecord) flushHistoryRecord();
    const endedAt = state.combat.endedAt || Date.now();
    const startedAt = state.combat.resetAt || state.combat.startedAt || endedAt;
    const durationSec = Math.max(
      1,
      Number(state.combat.endedElapsed) || (endedAt - startedAt) / 1000
    );
    const record = buildHistoryRecord(reason, startedAt, endedAt, durationSec);
    if (!record) return;
    pendingHistoryRecord = record;
    pendingHistoryTimer = setTimeout(flushHistoryRecord, 800);
  }
  function refreshHistoryUi() {
    paintBookToast();
    if (HUD_MODULES.panel || HUD_MODULES.deathAlert || HUD_MODULES.bookAlert || HUD_MODULES.rareAlert || HUD_MODULES.watchAlert) {
      updateCombatPanel();
    }
    if (document.getElementById("fi-combat-history-overlay")) renderHistoryOverlay();
  }
  function stopCombatMeter(reason) {
    if (!state.combat.active) return;
    const endedAt = Date.now();
    const snap = gameCombatSnapshot();
    const startedMs = parseStartedMs(snap);
    state.combat.endedElapsed = state.combat.resetAt
      ? Math.max(1, (endedAt - state.combat.resetAt) / 1000)
      : Number.isFinite(startedMs)
        ? Math.max(1, (endedAt - startedMs) / 1000)
        : null;
    state.combat.active = false;
    state.combat.endedAt = endedAt; // v5.0.0：记录结束时间，HUD 面板展示“上一场”
    resetLootSyncState(); // v5.8.1：战斗结束后自动隐藏战利品表；v5.12.0 同时释放积攒的战利品项
    queueHistoryArchive(reason);
    // 归档延迟窗口结束后释放本场大对象；若已经开下一场则跳过
    const stoppedCombat = state.combat;
    setTimeout(() => {
      if (state.combat === stoppedCombat && !state.combat.active) releaseCombatTransient();
    }, 1200);
    const hud = document.getElementById("fi-combat-hud");
    if (hud) paintIdleHud(hud);
    document.getElementById("fi-hit-rate")?.remove();
    document.querySelectorAll(".fi-skill-xph").forEach((n) => n.remove());
    if (HUD_MODULES.panel || HUD_MODULES.deathAlert || HUD_MODULES.bookAlert || HUD_MODULES.rareAlert || HUD_MODULES.watchAlert) updateCombatPanel();
  }
  function resetCombatMeter(e) {
    e?.preventDefault();
    e?.stopPropagation();
    if (!state.combat.active) return;
    const prevFighters = state.combat.fighters;
    const prevOrder = state.combat.order.slice();
    resetLootSyncState();
    state.combat = emptyCombat(true);
    state.combat.resetAt = Date.now();
    resetBookSession(); // v5.4.0：重置统计同时清空本场技能书计数
    resetRareSession(); // v5.5.0：重置统计同时清空本场超稀有计数
    prevOrder.forEach((id) => ensureFighter(id, prevFighters[id]?.name, prevFighters[id]?.type));
    Object.values(state.potions.watch).forEach((w) => {
      w.used = 0;
      w.eta = 0;
      w.calcAt = 0;
    });
    renderCombatHud();
    if (HUD_MODULES.panel || HUD_MODULES.deathAlert || HUD_MODULES.bookAlert || HUD_MODULES.rareAlert || HUD_MODULES.watchAlert) updateCombatPanel(); // v5.0.0：重置后 HUD 立即刷新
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
    // 重置统计后从重置时刻算速率，不能用战斗最初开始时刻
    const started = state.combat.resetAt || state.combat.startedAt || now;
    const norm = list.map(normalizePotionSlot).filter(Boolean);
    norm.forEach((slot) => {
      if (!slot || slot.slotNumber == null) return;
      let w = state.potions.watch[slot.slotNumber];
      if (!w || (w.itemId != null && slot.itemId != null && String(w.itemId) !== String(slot.itemId))) {
        w = state.potions.watch[slot.slotNumber] = {
          itemId: slot.itemId,
          qty: slot.qty,
          used: 0,
          eta: 0,
          calcAt: 0,
        };
      } else if (slot.qty < w.qty) {
        w.used += w.qty - slot.qty;
        w.qty = slot.qty;
        const elapsed = Math.max((now - started) / 1000, 1);
        if (w.used > 0) {
          w.eta = slot.qty * (elapsed / w.used);
          w.calcAt = now;
        }
      } else if (slot.qty > w.qty) {
        // 战斗中库存一般只减不增；较大的值通常是接口/UI 更新时序不同步的旧值，
        // 不能让它回跳，否则会把已消耗的药剂算回来，剩余时间越算越长。
        if (state.combat.active && w.qty > 0) {
          slot.qty = w.qty;
        } else {
          w.qty = slot.qty;
        }
      } else {
        w.qty = slot.qty;
      }
      if (w.itemId == null) w.itemId = slot.itemId;
    });
    if (norm.length) state.potions.slots = norm;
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
      // v5.4.2：游戏自带的药剂计时字段，用于精确算“耗尽剩余时间”
      currentPotionStartedAt: pick(row, "currentPotionStartedAt", "CurrentPotionStartedAt"),
      pausedRemainingSeconds: Number(pick(row, "pausedRemainingSeconds", "PausedRemainingSeconds") ?? 0) || 0,
      effectDuration: Number(pick(row, "effectDuration", "EffectDuration") ?? 0) || 0,
      cooldown: Number(pick(row, "cooldown", "Cooldown") ?? 0) || 0,
      profession: pick(row, "profession", "Profession"),
      itemCategory: pick(row, "itemCategory", "ItemCategory"),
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
      // 保留 currentPotionStartedAt / cooldown 等计时字段，否则每次 DOM 抓取都会把精确 ETA 抹掉
      ingestPotionSlotsArg(named.map((s, i) => ({
        ...s,
        itemName: s.name,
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
      if (HUD_MODULES.panel || HUD_MODULES.deathAlert || HUD_MODULES.bookAlert || HUD_MODULES.rareAlert || HUD_MODULES.watchAlert) updateCombatPanel();
    } catch (_) {}
  }
  function potionEta(slot) {
    if (!slot) return 0;
    const qty = Math.max(0, Number(slot.qty) || 0);
    if (qty <= 0) return 0;
    const cd = Number(slot.cooldown) || 0;
    let qtyLeft = qty;
    let startMs = slot.currentPotionStartedAt
      ? new Date(slot.currentPotionStartedAt).getTime()
      : NaN;
    // 游戏自己的 combatUpcoming 里保存了最近一次药剂开始时间；
    // 服务端槽位数据有时滞后一帧，用它补上并把数量按游戏 UI 的口径减 1。
    try {
      const upcoming = getPiniaStore("combatUpcoming");
      const latest = upcoming?.potionStartedAt?.(slot.itemId, Date.now());
      if (
        latest &&
        Number.isFinite(latest.startsAtMs) &&
        (!Number.isFinite(startMs) || latest.startsAtMs > startMs + 150)
      ) {
        startMs = latest.startsAtMs;
        qtyLeft = Math.max(0, qtyLeft - 1);
      }
    } catch (_) {}
    if (cd > 0 && Number.isFinite(startMs) && qtyLeft > 0) {
      const elapsed = Math.max(0, (Date.now() - startMs) / 1000);
      // qtyLeft 瓶按 cooldown 逐瓶消耗；当前这瓶从 startMs 起算
      const eta = elapsed >= cd ? Math.max(0, (qtyLeft - 1) * cd) : qtyLeft * cd - elapsed;
      if (Number.isFinite(eta)) return Math.max(0, Math.min(eta, 86400 * 30));
    }
    // 没有 cooldown/开始时间时才退回“本场平均消耗速率”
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
      const eta = potionEta(slot);
      let bit = `${shortPotionName(slot.name)}×${slot.qty}`;
      if (eta > 0) bit += ` 剩 ${fmtSpan(eta)}`;
      parts.push(bit);
    });
    return parts.length ? `药 ${parts.join(" · ")}` : "";
  }
  function rememberZoneFromArg(arg) {
    if (!arg) return;
    const st = arg.state || arg.State || arg.combatState || arg.CombatState || arg;
    const name =
      pick(st, "zoneName", "ZoneName", "combatZoneName", "CombatZoneName") ||
      pick(arg, "zoneName", "ZoneName", "combatZoneName", "CombatZoneName");
    if (name) state.combat.zoneName = String(name);
  }
  function gameInCombatUi(snap) {
    // 优先使用游戏 store 的 combatState，DOM 只作为拿不到 store 时的兜底。
    // 战斗界面改版后 `.combat-active-panel` / “进行中” 文案可能变化，不能再据此直接结束战斗。
    const s = snap === undefined ? gameCombatSnapshot() : snap;
    if (s) return !!s.inCombat;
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
        // v5.1.0：dealt/taken/healed 为「有效值」（与游戏内战斗统计一致，不含溢出/过量），
        //         *Raw 为包含溢出的原始值，供“伤害含溢出”选项使用。
        dealt: 0,
        dealtRaw: 0,
        taken: 0,
        takenRaw: 0,
        healed: 0,
        healedRaw: 0,
        overkill: 0,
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
        const defId = pick(m, "monsterDefId", "MonsterDefId");
        if (name) rememberMonster(name, defId);
      });
    });
    scrapeMonsterNames();
  }
  function scrapeMonsterNames() {
    // v5.8.0：优先读单位名称文本，title 里可能带“精英/首领”标签，容易把同种怪拆成多行
    const nodes = document.querySelectorAll(
      ".combat-unit--enemy .combat-unit-name, .combat-unit--enemy strong[title], .combat-side--enemies .combat-member-card strong[title]"
    );
    nodes.forEach((el) => {
      const text = String(el.textContent || "").trim();
      const title = String(el.getAttribute("title") || "").trim();
      const name = text || title;
      if (name) rememberMonster(name);
    });
  }
  function monsterBaseName(name) {
    let text = String(name || "").trim();
    text = text
      .replace(/\s*(?:Lv\.?\s*\d+|\d+\s*级|#\d+|\(\d+\)|（\d+）)\s*$/i, "")
      .replace(/\s*[·\-]\s*(?:精英|首领|头目|首领怪|BOSS|Boss|Elite|Rare|稀有)\s*$/i, "")
      .replace(/\s+(?:精英|首领|头目|首领怪|BOSS|Boss|Elite|Rare|稀有)\s*$/i, "")
      .trim();
    return text || String(name || "").trim();
  }
  function monsterKey(name, defId) {
    if (defId != null && defId !== "") return `def:${defId}`;
    return `name:${monsterBaseName(name)}`;
  }
  function rememberMonster(name, defId) {
    const cleanName = String(name || "").trim();
    if (!cleanName) return "";
    const base = monsterBaseName(cleanName);
    const knownDef = defId != null && defId !== ""
      ? defId
      : state.combat.hitMonsterDefByName?.[base];
    if (knownDef != null && knownDef !== "") state.combat.hitMonsterDefByName[base] = knownDef;
    const key = monsterKey(cleanName, knownDef);
    const nameKey = `name:${base}`;
    if (knownDef != null && knownDef !== "" && key !== nameKey && state.combat.hitStats[nameKey]) {
      const old = state.combat.hitStats[nameKey];
      const targetRow = ensureHitRow(key);
      targetRow.hits += Number(old.hits) || 0;
      targetRow.misses += Number(old.misses) || 0;
      delete state.combat.hitStats[nameKey];
      delete state.combat.hitMonsters[nameKey];
      delete state.combat.hitMonsterMeta[nameKey];
    }
    if (!state.combat.hitMonsters[key]) state.combat.hitMonsters[key] = true;
    if (!state.combat.hitMonsterMeta[key]) {
      state.combat.hitMonsterMeta[key] = { name: base || cleanName, defId: knownDef ?? null };
    } else if (base && (!state.combat.hitMonsterMeta[key].name || base.length < state.combat.hitMonsterMeta[key].name.length)) {
      state.combat.hitMonsterMeta[key].name = base;
    }
    ensureHitRow(key);
    return key;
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
    const defId = pick(target, "monsterDefId", "MonsterDefId");
    const key = rememberMonster(monsterName, defId);
    const row = ensureHitRow(key);
    if (type === "hit") row.hits += 1;
    else row.misses += 1;
  }
  function hitRateSummary() {
    scrapeMonsterNames();
    const groups = new Map();
    const add = (rawKey, row) => {
      if (!row) return;
      const meta = state.combat.hitMonsterMeta[rawKey];
      const rawName = meta?.name || (String(rawKey).startsWith("name:") ? String(rawKey).slice(5) : String(rawKey));
      const name = monsterBaseName(rawName) || "未知怪物";
      const key = String(rawKey).startsWith("def:") ? String(rawKey) : `name:${name}`;
      let g = groups.get(key);
      if (!g) {
        g = { key, name, hits: 0, misses: 0 };
        groups.set(key, g);
      }
      if (!g.name || name.length < g.name.length) g.name = name;
      g.hits += Number(row.hits) || 0;
      g.misses += Number(row.misses) || 0;
    };
    Object.keys(state.combat.hitStats || {}).forEach((key) => add(key, state.combat.hitStats[key]));
    Object.keys(state.combat.hitMonsters || {}).forEach((key) => {
      if (!state.combat.hitStats[key]) add(key, { hits: 0, misses: 0 });
    });
    let totalHits = 0;
    let totalAttacks = 0;
    const list = [...groups.values()].map((g) => {
      const attacks = g.hits + g.misses;
      totalHits += g.hits;
      totalAttacks += attacks;
      return {
        ...g,
        attacks,
        pct: attacks > 0 ? Math.round((g.hits / attacks) * 1000) / 10 : 0,
      };
    }).filter((g) => g.attacks > 0).sort((a, b) => b.attacks - a.attacks);
    return {
      groups: list,
      totalHits,
      totalAttacks,
      pct: totalAttacks > 0 ? Math.round((totalHits / totalAttacks) * 1000) / 10 : 0,
    };
  }
  function hitPctColor(pct) {
    if (pct >= 95) return "#7fd4a0";
    if (pct >= 80) return "#fbbf24";
    return "#f87171";
  }
  // v5.8.1：附加显示里的命中率贴片已移除，只保留面板内的命中率分区。
  // v5.1.0：按游戏内战斗统计的口径取伤害。
  // 游戏对 hit 事件使用 effective = amount - overflow（或服务端直接给的 effective），
  // 溢出/过量部分只单独记 overkill，不计入 DPS。旧版脚本直接累加 amount，会高估秒伤。
  function hitAmounts(entry) {
    const parsed = parseLogAmount(entry);
    const declared = Number(pick(entry, "amount", "Amount"));
    const amount = Math.max(0, Number.isFinite(declared) ? declared : parsed);
    const overflowRaw = Number(pick(entry, "overflow", "Overflow") ?? 0);
    const overflow = Math.max(0, Math.min(Number.isFinite(overflowRaw) ? overflowRaw : 0, amount));
    const effectiveRaw = pick(entry, "effective", "Effective");
    const effective = effectiveRaw != null && Number.isFinite(Number(effectiveRaw))
      ? Math.max(0, Number(effectiveRaw))
      : Math.max(0, amount - overflow);
    const overkillRaw = pick(entry, "overkill", "Overkill");
    const overkill = overkillRaw != null && Number.isFinite(Number(overkillRaw))
      ? Math.max(0, Number(overkillRaw))
      : overflow;
    return { amount, effective, overkill };
  }
  function healAmount(entry) {
    const effectiveRaw = pick(entry, "effective", "Effective");
    if (effectiveRaw != null && Number.isFinite(Number(effectiveRaw))) {
      return Math.max(0, Number(effectiveRaw));
    }
    return Math.max(0, parseLogAmount(entry));
  }
  function ingestEvent(entry) {
    if (state.combat.active) state.combat.lastEventAt = Date.now();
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
    if (type === "hit") {
      const { amount, effective, overkill } = hitAmounts(entry);
      if (amount <= 0 && effective <= 0) return;
      if (sourceKind === "player") {
        const f = ensureFighter(actorId(source), actorName(source), combatTypeOf(source));
        if (f) {
          f.dealt += effective;
          f.dealtRaw += amount;
          f.overkill += overkill;
        }
      }
      if (targetKind === "player") {
        const f = ensureFighter(actorId(target), actorName(target), combatTypeOf(target));
        if (f) {
          f.taken += effective;
          f.takenRaw += amount;
        }
      }
      return;
    }
    if (type === "heal") {
      const amount = healAmount(entry);
      if (amount > 0 && (sourceKind === "player" || !sourceKind)) {
        const f = ensureFighter(actorId(source) ?? characterId(), actorName(source), combatTypeOf(source));
        if (f) {
          f.healed += amount;
          f.healedRaw += amount;
        }
      }
      return;
    }
    // 旧协议兜底类型：按 source/target 归属，避免把怪物的 spell/damage 算成自己的输出
    if (type === "damage" || type === "spell" || type === "monsterDamage" || type === "monsterSpell") {
      const { amount, effective } = hitAmounts(entry);
      if (amount <= 0 && effective <= 0) return;
      const monsterType = type === "monsterDamage" || type === "monsterSpell";
      const srcKind = sourceKind || (monsterType ? "monster" : "");
      if (srcKind === "player") {
        const f = ensureFighter(actorId(source) ?? characterId(), actorName(source), combatTypeOf(source));
        if (f) {
          f.dealt += effective;
          f.dealtRaw += amount;
        }
      }
      if (targetKind === "player") {
        const f = ensureFighter(actorId(target) ?? characterId(), actorName(target), combatTypeOf(target));
        if (f) {
          f.taken += effective;
          f.takenRaw += amount;
        }
      } else if (srcKind === "monster") {
        const f = ensureFighter(characterId(), "");
        if (f) {
          f.taken += effective;
          f.takenRaw += amount;
        }
      } else if (!srcKind) {
        const f = ensureFighter(characterId(), "");
        if (f) {
          f.dealt += effective;
          f.dealtRaw += amount;
        }
      }
    }
  }
  // ---- v5.4.0 技能书掉落识别 ----
  const BOOK_NAME_RE = /^(技能书|技能書|skill\s*book|spell\s*book)\s*[:：]/i;
  function isBookName(name) {
    return BOOK_NAME_RE.test(String(name || "").trim());
  }
  function shortBookName(name) {
    const text = String(name || "").trim();
    return text.replace(BOOK_NAME_RE, "").trim() || text || "技能书";
  }
  // v5.4.2：游戏运行时不一定保留 spellDefs.skillBookItemId，导致只能显示“技能书 #900051”。
  // 这里额外读取公开的线上物品目录 /api/items，用 itemId 反查真实名称。
  const bookCatalog = new Map();
  const itemCatalog = new Map();
  let bookCatalogState = "idle";
  let bookCatalogTriedAt = 0;
  // v5.5.0：当前线上 T8 超稀有材料 ID；客户端 hook 也会用 isRare 识别，
  // 这里用于队友掉落和 hook 尚未安装时的兜底。
  const ULTRA_T8_IDS = new Set([
    113, 114, 115, 118,
    119, 120, 121, 122, 123, 124,
    125, 126, 127, 128, 129, 130, 131, 132, 133, 134, 135, 136, 137, 138,
  ]);
  function spellByName(name) {
    const target = shortBookName(name || "");
    if (!target) return null;
    const g = getGameStore();
    for (const key of ["spellDefs", "spells"]) {
      const list = g?.[key];
      if (!Array.isArray(list)) continue;
      const hit = list.find((s) => s && String(s.name || "").trim() === target);
      if (hit) return hit;
    }
    return null;
  }
  function bookDisplayName(itemId, fallback) {
    return bookCatalog.get(Number(itemId))?.name || fallback;
  }
  function itemDisplayName(itemId, fallback) {
    return itemCatalog.get(Number(itemId))?.name || fallback || `T8 #${itemId}`;
  }
  function isT8UltraRareItem(itemId) {
    return ULTRA_T8_IDS.has(Number(itemId));
  }
  function isT8RareItem(itemId) {
    if (isT8UltraRareItem(itemId)) return true;
    const info = itemCatalog.get(Number(itemId));
    return !!info && Number(info.tier) === 8 && info.quality === "Rare";
  }
  function enrichBookRecords() {
    if (!bookCatalog.size) return;
    const apply = (rec) => {
      const cat = bookCatalog.get(Number(rec.itemId));
      if (!cat) return;
      if (cat.name) rec.name = cat.name;
      if (cat.tier != null) rec.tier = cat.tier;
      if (rec.spellId == null) {
        const spell = spellByName(cat.name);
        if (spell) rec.spellId = spell.id;
      }
    };
    state.books.recent.forEach(apply);
    Object.values(state.books.sessionByItem).forEach(apply);
  }
  function enrichRareRecords() {
    if (!itemCatalog.size) return;
    const apply = (rec) => {
      const info = itemCatalog.get(Number(rec.itemId));
      if (!info) return;
      if (info.name) rec.name = info.name;
      if (info.tier != null) rec.tier = info.tier;
    };
    state.rares.recent.forEach(apply);
    Object.values(state.rares.sessionByItem).forEach(apply);
  }
  async function loadBookCatalog() {
    if (bookCatalogState === "loading" || bookCatalogState === "ready") return;
    const now = Date.now();
    if (bookCatalogState === "failed" && now - bookCatalogTriedAt < 60000) return;
    bookCatalogTriedAt = now;
    bookCatalogState = "loading";
    try {
      const res = await fetch("/api/items", { headers: { Accept: "application/json" } });
      if (!res || !res.ok) throw new Error(`HTTP ${res?.status || "?"}`);
      const data = await res.json();
      const items = Array.isArray(data?.items) ? data.items : [];
      items.forEach((it) => {
        if (!it || it.itemId == null) return;
        const id = Number(it.itemId);
        if (!Number.isFinite(id)) return;
        const info = {
          itemId: id,
          name: it.name || `#${id}`,
          tier: it.tier ?? null,
          quality: it.quality ?? null,
          itemType: it.itemType ?? null,
          category: it.category ?? null,
        };
        itemCatalog.set(id, info);
        if (it.category === "SkillBook") {
          bookCatalog.set(id, { name: info.name || `技能书 #${id}`, tier: info.tier });
        }
      });
      bookCatalogState = itemCatalog.size ? "ready" : "failed";
      if (itemCatalog.size) {
        enrichBookRecords();
        enrichRareRecords();
        if (resolveWatchItems()) renderLayoutConfigs();
        const toast = document.getElementById("fi-book-toast");
        if (toast) toast.dataset.sig = ""; // 名称更新后强制重画
        paintBookToast();
        if (HUD_MODULES.panel || HUD_MODULES.deathAlert || HUD_MODULES.bookAlert || HUD_MODULES.rareAlert || HUD_MODULES.watchAlert) updateCombatPanel();
      }
    } catch (_) {
      bookCatalogState = "failed";
    }
  }
  function skillBookDefs() {
    const g = getGameStore();
    const map = new Map();
    for (const key of ["spellDefs", "spells"]) {
      const list = g?.[key];
      if (!Array.isArray(list)) continue;
      for (const spell of list) {
        if (!spell || typeof spell !== "object") continue;
        const bookId = Number(pick(spell, "skillBookItemId", "SkillBookItemId") ?? 0);
        const spellId = Number(pick(spell, "id", "Id") ?? 0);
        if (bookId > 0 && spellId > 0 && !map.has(bookId)) map.set(bookId, spell);
      }
    }
    return map;
  }
  function skillBookOfItem(itemId, name) {
    if (!Number.isFinite(itemId) || itemId <= 0) return null;
    const cat = bookCatalog.get(itemId) || null;
    // 优先 skillBookItemId 映射；运行时字段丢失时再用线上目录书名反查技能
    const spell = skillBookDefs().get(itemId) || spellByName(cat?.name || name) || null;
    const named = isBookName(name);
    // 兜底范围：线上目录当前所有技能书都是 900001–900108，且该区间没有其他物品。
    if (!cat && !spell && !named && !(itemId >= 900000 && itemId < 910000)) return null;
    return {
      itemId,
      spell,
      name: cat?.name || (named
        ? String(name).trim()
        : spell?.name
          ? `技能书：${spell.name}`
          : `技能书 #${itemId}`),
      tier: cat?.tier ?? spell?.tier ?? null,
      spellId: spell?.id ?? null,
    };
  }
  function spellLearnInfo(spellId) {
    if (spellId == null) return null;
    const g = getGameStore();
    const owned = Array.isArray(g?.spells) ? g.spells : [];
    const hit = owned.find((s) => Number(pick(s, "id", "Id")) === Number(spellId));
    return hit ? { known: true, level: hit.level ?? null } : { known: false, level: null };
  }
  function inventoryBookCount(itemId) {
    const inv = getGameStore()?.inventory;
    if (!Array.isArray(inv)) return null;
    let n = 0;
    inv.forEach((it) => {
      if (Number(pick(it, "itemId", "ItemId")) === Number(itemId)) {
        n += Number(pick(it, "quantity", "Quantity") ?? 0) || 0;
      }
    });
    return n;
  }
  function lootOwner(entry) {
    const self = String(characterId() || "");
    const target = pick(entry, "target", "Target");
    const targetPlayer = target && kindOf(target) === "player";
    const rawId = targetPlayer
      ? actorId(target)
      : pick(entry, "characterId", "CharacterId", "playerId", "PlayerId", "ownerId", "OwnerId");
    const id = rawId == null || rawId === "" || rawId === 0 ? self : String(rawId);
    const selfOwned = !self || !id || id === self;
    const rawName = targetPlayer
      ? actorName(target)
      : pick(entry, "characterName", "CharacterName", "playerName", "PlayerName", "ownerName", "OwnerName");
    return {
      id,
      self: selfOwned,
      name: selfOwned ? "" : String(rawName || `队友#${id}`),
    };
  }
  function claimLootDrop(entry, idx, itemId, qty, owner) {
    const now = Date.now();
    const seen = state.books.seen;
    const stamp = pick(
      entry,
      "id", "Id", "lootId", "LootId", "eventId", "EventId",
      "seq", "Seq", "timestamp", "Timestamp"
    );
    const key = `${stamp ?? ""}|${owner?.id || ""}|${idx}|${itemId}|${qty}`;
    const prev = seen.get(key);
    if (prev && now - prev < 2000) return false;
    seen.set(key, now);
    if (seen.size > 200) {
      for (const [k, at] of seen) if (now - at > 10000) seen.delete(k);
    }
    trimMapToSize(seen, 400);
    return true;
  }
  function pushTimeline(entry) {
    const list = state.combat.timeline;
    list.push(entry);
    if (list.length > HISTORY_MAX_TIMELINE) {
      list.splice(0, list.length - HISTORY_MAX_TIMELINE);
      state.combat.timelineTruncated = true;
    }
  }
  function isWatchedItem(itemId, name) {
    return watchEntryMatches(itemId, itemDisplayName(itemId, name));
  }
  function claimWatchDrop(itemId, qty, owner) {
    const now = Date.now();
    const map = state.combat.watchSeen instanceof Map ? state.combat.watchSeen : new Map();
    state.combat.watchSeen = map;
    const key = `${owner?.id || ""}|${itemId}|${qty}`;
    const prev = map.get(key);
    if (prev && now - prev < 2000) return false;
    map.set(key, now);
    if (map.size > 200) {
      for (const [k, at] of map) if (now - at > 10000) map.delete(k);
    }
    trimMapToSize(map, 400);
    return true;
  }
  function noteWatchDrop(drop, opts = {}) {
    const itemId = Number(drop?.itemId);
    if (!Number.isFinite(itemId)) return false;
    const qty = Math.max(1, Math.min(9999, Math.floor(Number(drop.qty) || 1)));
    const owner = drop.owner || { id: characterId() || "", self: true, name: "" };
    if (!opts.skipClaim && !claimWatchDrop(itemId, qty, owner)) return false;
    const quiet = !!opts.quiet;
    const now = Date.now();
    const isSelf = owner.self !== false;
    const ownerName = isSelf ? "" : owner.name || "队友";
    const name = itemDisplayName(itemId, drop.name);
    if (!quiet) {
      const rec = {
        at: now,
        itemId,
        qty,
        name,
        ownerId: owner.id || "",
        ownerName,
        self: isSelf,
      };
      state.combat.watchRecent.unshift(rec);
      if (state.combat.watchRecent.length > 20) state.combat.watchRecent.length = 20;
      if (!opts.noTimeline) pushTimeline({ ...rec, kind: "item", watch: true });
      console.log(`[FishIdle战斗] 关注物品：${isSelf ? "" : ownerName + " "}${name} ×${qty}`);
    }
    if (!quiet && HUD_MODULES.watchAlert) {
      paintBookToast();
      if (HUD_MODULES.legacyBar) renderCombatHud();
      if (
        HUD_MODULES.panel || HUD_MODULES.deathAlert ||
        HUD_MODULES.bookAlert || HUD_MODULES.rareAlert || HUD_MODULES.watchAlert
      ) updateCombatPanel();
    }
    return true;
  }
  function ingestLootEvent(entry) {
    if (!entry || typeof entry !== "object") return;
    const type = String(pick(entry, "type", "Type") || "").toLowerCase();
    if (type !== "loot") return;
    // v5.4.1：自己的和队友的战利品都提示；target 缺失时按自己处理
    const owner = lootOwner(entry);
    const rawItems = pick(entry, "items", "Items");
    const single = pick(entry, "item", "Item");
    const items = Array.isArray(rawItems) ? rawItems : single ? [single] : [];
    items.forEach((item, idx) => {
      if (!item || typeof item !== "object") return;
      const itemId = Number(pick(item, "itemId", "ItemId"));
      const qty = Math.max(
        1,
        Math.min(9999, Math.floor(Number(pick(item, "quantity", "Quantity") ?? 1)) || 1)
      );
      const rawName = pick(item, "name", "Name");
      const displayName = itemDisplayName(itemId, rawName);
      const watched = isWatchedItem(itemId, displayName);
      const book = skillBookOfItem(itemId, rawName);
      if (book) {
        if (!claimLootDrop(entry, idx, itemId, qty, owner)) return;
        noteSkillBookDrop(book, qty, owner, watched);
        return;
      }
      if (isT8RareItem(itemId)) {
        noteRareDrop({
          itemId,
          qty,
          name: displayName,
          tier: 8,
          owner,
          watch: watched,
        });
        return;
      }
      if (watched) {
        noteWatchDrop({ itemId, qty, name: displayName, owner });
      }
    });
  }
  function noteSkillBookDrop(book, qty, owner, watch, opts = {}) {
    const quiet = !!opts.quiet;
    const now = Date.now();
    const s = state.books;
    const isSelf = owner?.self !== false;
    const ownerName = isSelf ? "" : owner?.name || "队友";
    s.sessionTotal += qty;
    if (isSelf) s.sessionSelf += qty;
    else s.sessionTeam += qty;
    const agg = s.sessionByItem[book.itemId] || (s.sessionByItem[book.itemId] = {
      itemId: book.itemId,
      name: book.name,
      qty: 0,
      selfQty: 0,
      teamQty: 0,
      owners: {},
      spellId: book.spellId,
      tier: book.tier,
    });
    agg.qty += qty;
    if (isSelf) agg.selfQty += qty;
    else agg.teamQty += qty;
    addOwnerQty(agg, owner, qty, isSelf);
    agg.name = book.name;
    agg.spellId = book.spellId;
    agg.tier = book.tier;
    if (!quiet) {
      s.recent.unshift({
        at: now,
        itemId: book.itemId,
        qty,
        name: book.name,
        spellId: book.spellId,
        tier: book.tier,
        ownerId: owner?.id || "",
        ownerName,
        self: isSelf,
        watch: !!watch,
      });
      if (s.recent.length > 20) s.recent.length = 20;
      if (!opts.noTimeline) {
        pushTimeline({
          at: now,
          kind: "book",
          itemId: book.itemId,
          name: book.name,
          qty,
          ownerId: owner?.id || "",
          ownerName,
          self: isSelf,
          watch: !!watch,
        });
      }
      console.log(
        `[FishIdle战斗] ${isSelf ? "" : ownerName + " "}出技能书：${shortBookName(book.name)} ×${qty}` +
          `${watch ? " ★关注" : ""}（本场 ${s.sessionTotal} 本，自己 ${s.sessionSelf} / 队友 ${s.sessionTeam}）`
      );
      playBookChime();
      paintBookToast();
    }
    if (HUD_MODULES.legacyBar) renderCombatHud();
    if (
      HUD_MODULES.panel || HUD_MODULES.deathAlert ||
      HUD_MODULES.bookAlert || HUD_MODULES.rareAlert || HUD_MODULES.watchAlert
    ) updateCombatPanel();
  }
  function resetBookSession() {
    state.books.sessionTotal = 0;
    state.books.sessionSelf = 0;
    state.books.sessionTeam = 0;
    state.books.sessionByItem = {};
  }
  // v5.5.1：按掉落者累计，面板明细可以显示队友名字
  function addOwnerQty(agg, owner, qty, isSelf) {
    if (!agg.owners) agg.owners = {};
    const key = isSelf ? "__self" : String(owner?.id || owner?.name || "team");
    const rec = agg.owners[key] || (agg.owners[key] = {
      self: isSelf,
      name: isSelf ? "自己" : owner?.name || "队友",
      qty: 0,
    });
    rec.qty += qty;
    if (!isSelf && rec.name === "队友" && owner?.name) rec.name = owner.name;
  }
  function ownerBreakdown(agg, limit = 3) {
    const list = Object.values(agg?.owners || {}).sort(
      (a, b) => (a.self === b.self ? 0 : a.self ? -1 : 1) || b.qty - a.qty
    );
    const parts = list.map((o) => `${o.self ? "自己" : o.name} ${o.qty}`);
    if (parts.length > limit) return parts.slice(0, limit).join(" / ") + ` 等${list.length}人`;
    return parts.join(" / ");
  }
  // ---- v5.5.0 T8 超稀有掉落 ----
  function claimRareDrop(itemId, qty, owner) {
    const now = Date.now();
    const seen = state.rares.seen;
    const key = `${owner?.id || ""}|${itemId}|${qty}`;
    const prev = seen.get(key);
    if (prev && now - prev < 2000) return false;
    seen.set(key, now);
    if (seen.size > 200) {
      for (const [k, at] of seen) if (now - at > 10000) seen.delete(k);
    }
    trimMapToSize(seen, 400);
    return true;
  }
  function noteRareDrop(drop, opts = {}) {
    const itemId = Number(drop?.itemId);
    if (!Number.isFinite(itemId)) return false;
    const qty = Math.max(1, Math.min(9999, Math.floor(Number(drop.qty) || 1)));
    const owner = drop.owner || { id: characterId() || "", self: true, name: "" };
    const isSelf = owner.self !== false;
    const quiet = !!opts.quiet;
    if (!opts.skipClaim && !claimRareDrop(itemId, qty, owner)) return false;
    const name = itemDisplayName(itemId, drop.name) || `T8 #${itemId}`;
    const tier = Number(drop.tier) || 8;
    const watch = !!drop.watch;
    const now = Date.now();
    const s = state.rares;
    const ownerName = isSelf ? "" : owner.name || "队友";
    s.sessionTotal += qty;
    if (isSelf) s.sessionSelf += qty;
    else s.sessionTeam += qty;
    const agg = s.sessionByItem[itemId] || (s.sessionByItem[itemId] = {
      itemId,
      name,
      qty: 0,
      selfQty: 0,
      teamQty: 0,
      owners: {},
      tier,
    });
    agg.qty += qty;
    if (isSelf) agg.selfQty += qty;
    else agg.teamQty += qty;
    addOwnerQty(agg, owner, qty, isSelf);
    agg.name = name;
    agg.tier = tier;
    if (!quiet) {
      s.recent.unshift({
        at: now,
        itemId,
        qty,
        name,
        tier,
        ownerId: owner.id || "",
        ownerName,
        self: isSelf,
        watch,
      });
      if (s.recent.length > 20) s.recent.length = 20;
      if (!opts.noTimeline) {
        pushTimeline({
          at: now,
          kind: "rare",
          itemId,
          name,
          qty,
          ownerId: owner.id || "",
          ownerName,
          self: isSelf,
          watch,
        });
      }
      console.log(
        `[FishIdle战斗] ${isSelf ? "" : ownerName + " "}T8 超稀有：${name} ×${qty}` +
          `${watch ? " ★关注" : ""}（本场 ${s.sessionTotal} 个，自己 ${s.sessionSelf} / 队友 ${s.sessionTeam}）`
      );
      playRareChime();
      paintBookToast();
    }
    if (HUD_MODULES.legacyBar) renderCombatHud();
    if (
      HUD_MODULES.panel || HUD_MODULES.deathAlert ||
      HUD_MODULES.bookAlert || HUD_MODULES.rareAlert || HUD_MODULES.watchAlert
    ) {
      updateCombatPanel();
    }
    return true;
  }
  function resetRareSession() {
    state.rares.sessionTotal = 0;
    state.rares.sessionSelf = 0;
    state.rares.sessionTeam = 0;
    state.rares.sessionByItem = {};
  }
  // 游戏自己的最近掉落条目带 isRare/tier/name，hook 它最准确；
  // 队友掉落不在这个回调里，由 loot 事件 + Ultra T8 ID 兜底。
  const dropHookStores = typeof WeakSet === "function" ? new WeakSet() : null;
  let dropHookLegacy = false;
  function ingestRareChips(entries) {
    if (!Array.isArray(entries)) return;
    markRecentDropSignatures(entries);
    entries.forEach((e) => {
      if (!e || e.kind !== "item") return;
      if (Number(e.tier) !== 8) return;
      if (!(e.isRare === true || isT8RareItem(e.itemId))) return;
      if (e.category === "SkillBook") return;
      const itemId = Number(e.itemId);
      if (!Number.isFinite(itemId)) return;
      const m = String(e.label || "").match(/×\s*(\d+)/);
      const qty = Math.max(1, Math.min(9999, Number(m?.[1]) || 1));
      noteRareDrop({
        itemId,
        qty,
        name: e.name || itemDisplayName(itemId),
        tier: 8,
        watch: isWatchedItem(itemId, e.name || itemDisplayName(itemId)),
        owner: { id: characterId() || "", self: true, name: "" },
      });
    });
  }
  // ---- v5.8.0：离线重连战利品表同步 ----
  const LOOT_SYNC_MAX_ITEMS = 80;
  const lootSyncState = { at: 0, books: 0, rares: 0, watch: 0, items: [], source: "", visible: false };
  const recentDropSeen = new Map();
  function resetLootSyncState() {
    lootSyncState.at = 0;
    lootSyncState.books = 0;
    lootSyncState.rares = 0;
    lootSyncState.watch = 0;
    lootSyncState.items = [];
    lootSyncState.source = "";
    lootSyncState.visible = false;
  }
  let lastOnlineState = null;
  let onlineLootSyncPending = false;
  let lootSyncBusy = false;
  let lastLootSyncAt = 0;

  function lootQuantity(item) {
    const qty = Number(pick(item, "quantity", "Quantity"));
    if (Number.isFinite(qty) && qty > 0) return Math.max(1, Math.min(9999, Math.floor(qty)));
    const label = String(pick(item, "label", "Label") || "");
    const m = label.match(/×\s*(\d+)/);
    return Math.max(1, Math.min(9999, Number(m?.[1]) || 1));
  }
  function recentDropSignature(entry) {
    const itemId = Number(pick(entry, "itemId", "ItemId"));
    const qty = lootQuantity(entry);
    const label = String(pick(entry, "label", "Label") || "");
    const name = String(pick(entry, "name", "Name") || "");
    return `${itemId}|${qty}|${label}|${name}`;
  }
  function isKeyLootEntry(itemId, name, tier, isRare, category) {
    const id = Number(itemId);
    if (!Number.isFinite(id)) return false;
    if (category === "SkillBook" || skillBookOfItem(id, name)) return true;
    if (Number(tier) === 8 && (isRare === true || isT8RareItem(id))) return true;
    return isWatchedItem(id, itemDisplayName(id, name));
  }
  function markRecentDropSignatures(entries) {
    if (!Array.isArray(entries)) return;
    entries.forEach((entry) => {
      if (!entry || entry.kind !== "item") return;
      if (!isKeyLootEntry(
        entry.itemId,
        entry.name,
        entry.tier,
        entry.isRare,
        entry.category
      )) return;
      const sig = recentDropSignature(entry);
      recentDropSeen.set(sig, (recentDropSeen.get(sig) || 0) + 1);
    });
    if (recentDropSeen.size > 500) recentDropSeen.clear();
  }
  function lootOwnerFromRecipient(rec) {
    const self = String(characterId() || "");
    const id = String(pick(rec, "characterId", "CharacterId", "id", "Id") || "");
    const selfOwned = !self || !id || id === self;
    return {
      id,
      self: selfOwned,
      name: selfOwned ? "" : String(pick(rec, "characterName", "CharacterName", "name", "Name") || `队友#${id}`),
    };
  }
  function gameLootTable(g) {
    const loot = g?.combatLoot;
    if (loot && typeof loot === "object") {
      const recipients = Array.isArray(loot.recipients) && loot.recipients.length
        ? loot.recipients
        : [{
            ...loot,
            characterId: loot.viewerCharacterId ?? loot.ViewerCharacterId ?? characterId(),
            characterName: loot.viewerCharacterName ?? loot.ViewerCharacterName ?? "",
          }];
      const items = [];
      recipients.forEach((rec) => {
        if (!rec || typeof rec !== "object") return;
        const owner = lootOwnerFromRecipient(rec);
        const lists = [
          rec.items,
          rec.scavengeItems,
          rec.Items,
          rec.ScavengeItems,
        ];
        lists.forEach((list) => {
          if (!Array.isArray(list)) return;
          list.forEach((item) => {
            if (!item || typeof item !== "object") return;
            const itemId = Number(pick(item, "itemId", "ItemId"));
            if (!Number.isFinite(itemId)) return;
            const name = pick(item, "name", "Name");
            const tier = Number(pick(item, "tier", "Tier")) || null;
            const category = pick(item, "category", "Category");
            const isRare = pick(item, "isRare", "IsRare") === true;
            // 普通掉落不构造对象、不进入战利品同步
            if (!isKeyLootEntry(itemId, name, tier, isRare, category)) return;
            items.push({
              itemId,
              qty: lootQuantity(item),
              name,
              tier,
              category,
              isRare,
              owner,
            });
          });
        });
      });
      if (items.length) return { full: true, items, source: "combatLoot" };
    }
    const recent = Array.isArray(g?.recentCombatDrops) ? g.recentCombatDrops : [];
    const items = [];
    recent.forEach((entry) => {
      if (!entry || entry.kind !== "item") return;
      const itemId = Number(pick(entry, "itemId", "ItemId"));
      if (!Number.isFinite(itemId)) return;
      const name = pick(entry, "name", "Name");
      const tier = Number(pick(entry, "tier", "Tier")) || null;
      const category = pick(entry, "category", "Category");
      const isRare = pick(entry, "isRare", "IsRare") === true;
      if (!isKeyLootEntry(itemId, name, tier, isRare, category)) return;
      items.push({
        itemId,
        qty: lootQuantity(entry),
        name,
        tier,
        category,
        isRare,
        owner: { id: characterId() || "", self: true, name: "" },
        sig: recentDropSignature(entry),
      });
    });
    return { full: false, items, source: "recentCombatDrops" };
  }
  function lootSyncItemKey(itemId, name) {
    return `${itemId}|${name || ""}`;
  }
  function addLootSyncItem(entry) {
    const key = lootSyncItemKey(entry.itemId, entry.name);
    let rec = lootSyncState.items.find((it) => it.key === key);
    if (!rec) {
      rec = { key, itemId: entry.itemId, name: entry.name, qty: 0, kind: entry.kind };
      lootSyncState.items.push(rec);
      if (lootSyncState.items.length > LOOT_SYNC_MAX_ITEMS) {
        lootSyncState.items.splice(0, lootSyncState.items.length - LOOT_SYNC_MAX_ITEMS);
      }
    }
    rec.qty += entry.qty;
    if (entry.kind !== "item") rec.kind = entry.kind;
  }
  function applyLootTableItems(items, full) {
    const recentCounts = new Map();
    if (!full) {
      items.forEach((item) => {
        const sig = item.sig || lootSyncItemKey(item.itemId, item.name);
        recentCounts.set(sig, (recentCounts.get(sig) || 0) + 1);
      });
    }
    let books = 0;
    let rares = 0;
    let watch = 0;
    let applied = false;
    if (full) {
      resetBookSession();
      resetRareSession();
      lootSyncState.items = [];
    }
    items.forEach((item) => {
      let apply = true;
      if (!full) {
        const sig = item.sig || lootSyncItemKey(item.itemId, item.name);
        const seen = recentDropSeen.get(sig) || 0;
        const current = recentCounts.get(sig) || 0;
        if (current <= seen) apply = false;
        else recentCounts.set(sig, current - 1);
      }
      if (!apply) return;
      const name = itemDisplayName(item.itemId, item.name);
      const watched = isWatchedItem(item.itemId, name);
      const book = skillBookOfItem(item.itemId, item.name);
      if (book) {
        noteSkillBookDrop(book, item.qty, item.owner, watched, { quiet: true, noTimeline: true, skipClaim: true });
        books += item.qty;
        if (watched) watch += item.qty;
        addLootSyncItem({ ...item, name: book.name, kind: "book" });
        applied = true;
        return;
      }
      if (isT8RareItem(item.itemId)) {
        noteRareDrop({
          itemId: item.itemId,
          qty: item.qty,
          name,
          tier: 8,
          owner: item.owner,
          watch: watched,
        }, { quiet: true, noTimeline: true, skipClaim: true });
        rares += item.qty;
        if (watched) watch += item.qty;
        addLootSyncItem({ ...item, name, kind: "rare" });
        applied = true;
        return;
      }
      if (watched) {
        noteWatchDrop({ itemId: item.itemId, qty: item.qty, name, owner: item.owner }, {
          quiet: true,
          noTimeline: true,
          skipClaim: true,
        });
        watch += item.qty;
        addLootSyncItem({ ...item, name, kind: "item" });
        applied = true;
      }
    });
    if (!applied) return false;
    lootSyncState.at = Date.now();
    lootSyncState.visible = true;
    lootSyncState.books = full ? state.books.sessionTotal : (lootSyncState.books || 0) + books;
    lootSyncState.rares = full ? state.rares.sessionTotal : (lootSyncState.rares || 0) + rares;
    lootSyncState.watch = full ? watch : (lootSyncState.watch || 0) + watch;
    lootSyncState.source = full ? "离线战利品表" : "最近掉落";
    if (!full) {
      const seenCounts = new Map();
      items.forEach((item) => {
        const sig = item.sig || lootSyncItemKey(item.itemId, item.name);
        seenCounts.set(sig, (seenCounts.get(sig) || 0) + 1);
      });
      seenCounts.forEach((count, sig) => recentDropSeen.set(sig, count));
    }
    return true;
  }
  function isOnlineConnection(status) {
    const s = String(status || "").toLowerCase();
    if (!s) return false;
    if (/(disconnect|reconnect|connecting|offline|error|closed)/.test(s)) return false;
    return /connected|online|已连接|在线/.test(s);
  }
  function syncLootFromGame(reason) {
    if (lootSyncBusy) return false;
    if (Date.now() - lastLootSyncAt < 2000) return false;
    const g = getGameStore();
    if (!g) return false;
    if (!itemCatalog.size) {
      if (bookCatalogState !== "loading") loadBookCatalog();
      onlineLootSyncPending = true;
      return false;
    }
    const table = gameLootTable(g);
    if (!table.items.length) return false;
    lootSyncBusy = true;
    try {
      const changed = applyLootTableItems(table.items, table.full);
      lastLootSyncAt = Date.now();
      if (!changed) return false;
      console.log(`[FishIdle战斗] 战利品表同步（${reason || table.source}）：技能书 ${lootSyncState.books} / 超稀有 ${lootSyncState.rares}`);
      updateCombatPanel();
      if (HUD_MODULES.legacyBar) renderCombatHud();
      return true;
    } catch (err) {
      console.warn("[FishIdle战斗] 战利品表同步失败", err);
      return false;
    } finally {
      lootSyncBusy = false;
    }
  }
  function checkLootReconnect() {
    const g = getGameStore();
    if (!g) return;
    const online = isOnlineConnection(g.connectionStatus);
    if (online && (lastOnlineState === false || onlineLootSyncPending)) {
      const synced = syncLootFromGame("重连");
      onlineLootSyncPending = !synced && !itemCatalog.size;
    }
    lastOnlineState = online;
  }
  function hookDropToasts() {
    const g = getGameStore();
    if (!g) return false;
    if (dropHookStores && dropHookStores.has(g)) return true;
    if (!dropHookStores && dropHookLegacy) return true;
    const orig = g.showRecentCombatDrops;
    if (typeof orig !== "function") return false;
    const wrapped = function (entries) {
      try {
        ingestRareChips(entries);
      } catch (_) {}
      return orig.apply(this, arguments);
    };
    try {
      g.showRecentCombatDrops = wrapped;
    } catch (_) {
      return false;
    }
    if (dropHookStores) dropHookStores.add(g);
    else dropHookLegacy = true;
    return true;
  }
  function onCombatTick(arg) {
    if (!arg) return;
    // v5.1.0：服务端 tick 带 seq，网络重发/乱序时同一帧会被收到多次；
    // 游戏自己的战斗统计也按 seq 去重，这里保持一致，避免伤害翻倍。
    if (typeof arg.seq === "number") {
      if (!(state.combat.seenSeq instanceof Set)) state.combat.seenSeq = new Set();
      const st = arg.state || arg.State;
      const enc = arg.encounterId ?? arg.EncounterId ?? st?.encounterId ?? st?.EncounterId;
      const key = enc != null ? `${enc}:${arg.seq}` : arg.seq;
      if (state.combat.seenSeq.has(key)) return;
      state.combat.seenSeq.add(key);
      if (state.combat.seenSeq.size > 2500) state.combat.seenSeq.clear();
    }
    if (!state.combat.active) startCombatMeter();
    state.combat.lastEventAt = Date.now();
    rememberZoneFromArg(arg);
    syncPlayersFromArg(arg);
    syncMonstersFromArg(arg);
    eventList(arg).forEach(ingestEvent);
    eventList(arg).forEach(ingestLootEvent); // v5.4.0：loot 事件也可能随 tick 到达
    // v5.5.3：部分场景 gold 事件只在 CombatTick 里；与 PersonalProgress 共享去重
    eventList(arg).forEach((entry, idx) => ingestGoldEvent(entry, idx));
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
      stopCombatMeter("遭遇结束");
      return;
    }
    renderCombatHud();
    if (HUD_MODULES.panel || HUD_MODULES.deathAlert || HUD_MODULES.bookAlert || HUD_MODULES.rareAlert || HUD_MODULES.watchAlert) updateCombatPanel();
  }
  function combatRate(total) {
    // v5.1.0：统一使用本轮渲染算好的有效时长（游戏 startedAt / 重置时刻），
    // 不再直接用脚本 startedAt，避免重置或中途刷新后秒伤漂移。
    const sec = Math.max(
      Number.isFinite(state.combat.elapsedSec) && state.combat.elapsedSec > 0
        ? state.combat.elapsedSec
        : (Date.now() - (state.combat.resetAt || state.combat.startedAt)) / 1000,
      1
    );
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
    if (hud) {
      hud.style.display = ""; // v5.0.0：重新启用旧版战斗条时恢复显示
      return hud;
    }
    if (!document.body) return null;
    hud = document.createElement("div");
    hud.id = "fi-combat-hud";
    hud.innerHTML = `<div class="fi-blocks"></div>`;
    document.body.appendChild(hud);
    applyHudPos(hud, state.hudPos);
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
      <div class="fi-row fi-row-book" style="display:none"></div>
      <div class="fi-row fi-row-rare" style="display:none"></div>
      <div class="fi-row fi-row-watch" style="display:none"></div>
    `;
    block.querySelector(".fi-reset").addEventListener("click", resetCombatMeter);
    block.querySelector(".fi-hide").addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      setPanelModule("legacyBar", false); // v5.2.0：只隐藏顶部条本身，不影响面板
    });
    return block;
  }
  function renderCombatHud() {
    // v5.0.0：旧版顶部战斗条作为可选项（默认关闭，由 HUD 面板取代）
    if (!HUD_MODULES.legacyBar) {
      hideLegacyHud();
      return;
    }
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
    clearIdleHud(wrap);
    const list = fighterList();
    const selfId = String(characterId() || "");
    const bookModel = bookAlertModel(Date.now()); // v5.4.0：顶栏也显示最近 12 秒的技能书提示
    const rareModel = rareAlertModel(Date.now()); // v5.5.0：T8 超稀有提示
    const watchModel = watchAlertModel(Date.now()); // v5.6.0：关注物品提示
    // v5.1.0：优先用游戏的 combatState.startedAt（与游戏内“战斗时长”完全一致），
    // 重置后以重置时刻为起点；旧版用 DOM 文本猜时长，容易抓错，导致秒伤不对。
    const elapsedSec = combatElapsedSec(gameCombatSnapshot());
    state.combat.elapsedSec = elapsedSec;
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
      block.querySelector(".fi-dps").textContent = `秒伤 ${fmtRate(combatRate(dealtOf(f)))}`;
      block.querySelector(".fi-taken").textContent = `承伤 ${fmtRate(combatRate(takenOf(f)))}`;
      block.querySelector(".fi-heal").textContent = `回复 ${fmtRate(combatRate(f.healed))}`;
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
      const bookEl = block.querySelector(".fi-row-book");
      if (bookEl) {
        const showBook = isSelf && bookModel;
        bookEl.style.display = showBook ? "" : "none";
        if (showBook) bookEl.textContent = bookAlertText(bookModel);
      }
      const rareEl = block.querySelector(".fi-row-rare");
      if (rareEl) {
        const showRare = isSelf && rareModel;
        rareEl.style.display = showRare ? "" : "none";
        if (showRare) rareEl.textContent = rareAlertText(rareModel);
      }
      const watchEl = block.querySelector(".fi-row-watch");
      if (watchEl) {
        const showWatch = isSelf && watchModel;
        watchEl.style.display = showWatch ? "" : "none";
        if (showWatch) watchEl.textContent = watchAlertText(watchModel);
      }
    });
    while (wrap.children.length > list.length) wrap.lastChild.remove();
    // v5.2.0：侧栏贴片也按各自开关重绘，避免顶部条刷新时把刚隐藏的贴片又建出来
    if (HUD_MODULES.skillXph) paintCombatSkillXph();
    else document.querySelectorAll(".fi-skill-xph").forEach((n) => n.remove());
    document.getElementById("fi-hit-rate")?.remove(); // v5.8.1：移除旧版命中率贴片
  }
  function getGameCombatSeconds() {
    const els = document.querySelectorAll("div, span, p");
    for (const el of els) {
      if (el.children.length > 0) continue;
      // 只从游戏战斗面板里取，跳过脚本浮窗/聊天/设置，避免抓到聊天或自身文案
      if (el.closest?.("#fi-combat-panel, #fi-combat-hud, .chat-messages, .settings-panel")) continue;
      const text = el.textContent.trim();
      if (!text.includes("击杀") || (!text.includes("分") && !text.includes(":"))) continue;
      if (text.length > 80) continue;
      let m = text.match(/(\d+)分(\d+)秒/);
      if (m) return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
      m = text.match(/(\d+):(\d{2})/);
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
      const title = perHour > 0 && remain > 0 ? `按当前速度约 ${fmtEta(remain / (perHour / 3600))} 升1级` : "";
      if (el.textContent !== text) el.textContent = text;
      if (el.title !== title) el.title = title;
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
  // v5.1.0：秒伤/承伤/回复这类每秒数值保留一位小数，避免 5.8 被四舍五入成 6 看起来“算错了”
  function fmtRate(n) {
    const v = Number(n) || 0;
    if (Math.abs(v) >= 1000) return fmtGold(v);
    if (Math.abs(v) >= 100) return String(Math.round(v));
    if (v === 0) return "0";
    return (Math.round(v * 10) / 10).toFixed(1);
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
      ? list.map(normalizeChatMessage).filter(Boolean).slice(-200)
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
      #fi-combat-hud .fi-row-book {
        color: #fbbf24;
        font-size: 13px;
        min-height: 1.2em;
        flex-wrap: wrap;
        white-space: normal;
      }
      #fi-combat-hud .fi-row-rare {
        color: #c084fc;
        font-size: 13px;
        min-height: 1.2em;
        flex-wrap: wrap;
        white-space: normal;
      }
      #fi-combat-hud .fi-row-watch {
        color: #67e8f9;
        font-size: 13px;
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
      #fi-combat-panel .fi-hit-sum {
        display: flex;
        align-items: baseline;
        gap: 6px;
        margin-bottom: 3px;
        font-size: 10px;
        opacity: .8;
      }
      #fi-combat-panel .fi-hit-sum b { font-size: 15px; font-weight: 800; font-variant-numeric: tabular-nums; }
      #fi-combat-panel .fi-hit-sum span:last-child { margin-left: auto; opacity: .6; }
      #fi-combat-panel .fi-hit-prow {
        display: grid;
        grid-template-columns: minmax(0, 1fr) 54px 40px 42px;
        align-items: center;
        gap: 4px;
        font-size: 10px;
        line-height: 1.55;
      }
      #fi-combat-panel .fi-hit-pname {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      #fi-combat-panel .fi-hit-pbar {
        height: 3px;
        overflow: hidden;
        border-radius: 99px;
        background: rgba(255,255,255,.1);
      }
      #fi-combat-panel .fi-hit-pbar i { display: block; height: 100%; border-radius: 99px; }
      #fi-combat-panel .fi-hit-ppct {
        text-align: right;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
      }
      #fi-combat-panel .fi-hit-pcnt {
        text-align: right;
        color: rgba(223,230,240,.55);
        font-variant-numeric: tabular-nums;
      }
      #fi-combat-panel .fi-hit-pmore { margin-top: 2px; font-size: 9px; opacity: .5; }
      /* v5.2.0：手机窄屏下的顶部紧凑条，允许换行，避免超出屏幕 */
      @media (max-width: 640px) {
        #fi-combat-hud {
          top: 6px;
          max-width: calc(100vw - 12px);
          font-size: 12px;
          gap: 6px;
        }
        #fi-combat-hud .fi-block { padding: 6px 8px; gap: 4px; border-radius: 8px; }
        #fi-combat-hud .fi-row { gap: 8px; }
        #fi-combat-hud .fi-row-stats {
          flex-wrap: wrap;
          white-space: normal;
          justify-content: center;
          row-gap: 3px;
        }
        #fi-combat-hud .fi-row-potion { font-size: 11px; }
        #fi-combat-hud .fi-row-book { font-size: 11px; }
        #fi-combat-hud .fi-row-rare { font-size: 11px; }
        #fi-combat-hud .fi-row-watch { font-size: 11px; }
        #fi-combat-hud .fi-reset,
        #fi-combat-hud .fi-hide { font-size: 10px; padding: 0 5px; }
      }
    `;
    (document.head || document.documentElement).appendChild(css);
  }
  // =====================================================================
  // v5.0.0 HUD 面板（参考 FishIdle HUD 1.0.0）
  //  · 分区展示战斗/输出/队伍/药剂/命中率/技能经验
  //  · 可拖动、可收起，位置与收起状态记忆
  //  · 置顶小窗（画中画）、死亡告警、保持活跃
  //  · 游戏设置页新增“战斗统计”模块开关
  // =====================================================================
  const PANEL_ID = "fi-combat-panel";
  const PANEL_POS_KEY = "fi-combat-panel-pos";
  const PANEL_COLLAPSE_KEY = "fi-combat-panel-collapse";
  const HUD_MODULES_LS = "fi-combat-hud-modules";
  // v5.3.0：清理旧版本注入的游戏设置页残留（新版本不再提供设置页入口）
  setTimeout(() => {
    try {
      document.getElementById("fi-settings-tab")?.remove();
      document.getElementById("fi-settings-pane")?.remove();
      document.getElementById("fi-settings-style")?.remove();
    } catch (_) {}
  }, 0);
  const HUD_MODULES = {
    panel: true,
    legacyBar: false,
    deathAlert: true,
    bookAlert: true, // v5.4.0：技能书掉落时的浮层/面板/顶栏/画中画/标题提示
    bookSound: false, // v5.4.0：技能书提示音（默认关闭，可在 ⚙ 里打开）
    rareAlert: true, // v5.5.0：T8 超稀有掉落提示
    rareSound: false, // v5.5.0：超稀有提示音（默认关闭）
    watchAlert: true, // v5.6.0：重点关注物品提示
    lootTable: true, // v5.8.1：离线重连战利品表分区单独开关
    dockChat: false, // v5.7.0：深度嵌入聊天栏右侧（聊天消息左半，HUD 右半）
    dockWidth: 50, // v5.8.1：嵌入聊天栏时 HUD 占聊天栏宽度的百分比
    skillXph: true,
  };
  try {
    const saved = JSON.parse(localStorage.getItem(HUD_MODULES_LS) || "{}");
    for (const key of Object.keys(HUD_MODULES)) {
      if (typeof saved[key] === "boolean") HUD_MODULES[key] = saved[key];
    }
    const savedDockWidth = Number(saved.dockWidth);
    if (Number.isFinite(savedDockWidth)) HUD_MODULES.dockWidth = clampDockWidth(savedDockWidth);
  } catch (_) {}
  // ---- v5.1.0：HUD 显示内容组合（分区开关 + 预设） ----
  const LAYOUT_LS = "fi-combat-hud-layout";
  const HUD_GROUPS = [
    { key: "overview", label: "战斗概览", desc: "区域、生命、击杀、时长、死亡" },
    { key: "damage", label: "伤害与队伍", desc: "自己与队友的总伤/秒伤/承伤/回复/死亡对照表" },
    { key: "economy", label: "经验与金币", desc: "总经验、经验/时、分均金币、累计金币" },
    { key: "potions", label: "药剂", desc: "药剂余量与耗尽预计" },
    { key: "hits", label: "命中率", desc: "按怪实战命中率（面板内）" },
    { key: "skills", label: "技能经验", desc: "各战斗技能经验/时与升级预计" },
    { key: "books", label: "技能书", desc: "本场技能书掉落数量、最近一本与学习状态" },
    { key: "rares", label: "T8 超稀有", desc: "本场 T8 超稀有材料掉落数量与最近一件" },
    { key: "history", label: "战斗历史", desc: "最近 72 小时每场战斗与掉落时间线" },
    { key: "last", label: "上一场摘要", desc: "战斗结束后显示上一场统计" },
  ];
  const LAYOUT_PRESETS = {
    minimal: { label: "极简", groups: ["damage"] },
    standard: { label: "标准", groups: ["overview", "damage", "economy", "potions", "books", "rares", "history"] },
    full: { label: "完整", groups: HUD_GROUPS.map((g) => g.key) },
    profit: { label: "收益", groups: ["economy", "potions", "skills", "books", "rares", "history"] },
    custom: { label: "自定义", groups: null },
  };
  const LAYOUT_PRESET_ORDER = ["minimal", "standard", "full", "profit"];
  const hudLayout = {
    preset: "full", // 默认完整：与 v5.0.0 首次安装看到的内容一致，用户可切到极简/标准/收益
    groups: {},
    rawDamage: false, // true = 伤害含溢出（原始口径）；false = 有效伤害（与游戏内 DPS 一致）
  };
  for (const g of HUD_GROUPS) hudLayout.groups[g.key] = true;
  try {
    const saved = JSON.parse(localStorage.getItem(LAYOUT_LS) || "null");
    if (saved && typeof saved === "object") {
      if (saved.preset && LAYOUT_PRESETS[saved.preset]) hudLayout.preset = saved.preset;
      if (saved.groups && typeof saved.groups === "object") {
        for (const g of HUD_GROUPS) {
          if (typeof saved.groups[g.key] === "boolean") hudLayout.groups[g.key] = saved.groups[g.key];
        }
      }
      if (typeof saved.rawDamage === "boolean") hudLayout.rawDamage = saved.rawDamage;
    }
  } catch (_) {}
  function persistLayout() {
    try {
      localStorage.setItem(LAYOUT_LS, JSON.stringify(hudLayout));
    } catch (_) {}
  }
  // 伤害取值：默认有效伤害（排除溢出，和游戏内战斗统计一致）；勾选“伤害含溢出”后用原始值。
  function dealtOf(f) {
    if (!f) return 0;
    return Number(hudLayout.rawDamage ? f.dealtRaw || 0 : f.dealt || 0) || 0;
  }
  function takenOf(f) {
    if (!f) return 0;
    return Number(hudLayout.rawDamage ? f.takenRaw || 0 : f.taken || 0) || 0;
  }
  // v5.3.0：HUD ⚙ 选项里的“附加显示”，复读不在其中（始终开启）
  const EXTRA_TOGGLES = [
    { key: "skillXph", label: "技能经验贴片", desc: "在战斗技能条目上显示经验速率与升级预计" },
    { key: "deathAlert", label: "死亡告警", desc: "死亡时面板闪烁红色横幅，并在浏览器标题上提示" },
    { key: "bookAlert", label: "技能书提示", desc: "掉落技能书时弹出金色浮层，并同步到面板/顶栏/画中画/标题" },
    { key: "bookSound", label: "技能书提示音", desc: "掉落技能书时播放一声短提示音" },
    { key: "rareAlert", label: "T8 超稀有提示", desc: "掉落 T8 超稀有材料时弹出紫色浮层，并同步到面板/顶栏/画中画/标题" },
    { key: "rareSound", label: "T8 超稀有提示音", desc: "掉落 T8 超稀有材料时播放一声短提示音" },
    { key: "watchAlert", label: "关注物品提示", desc: "掉落重点关注物品时弹出青色浮层，并记录到战斗历史" },
    { key: "lootTable", label: "战利品表", desc: "重连后显示离线战利品表分区；战斗结束后自动隐藏" },
    { key: "dockChat", label: "嵌入聊天栏右侧", desc: "聊天消息缩到左边，HUD 嵌入右侧；拖动中间边界可调宽度，关闭后恢复浮窗" },
  ];
  let panelEl = null;
  let panelLastHtml = null;
  let panelLastStatus = null;
  let panelCollapsed = false;
  let pipVideo = null;
  let pipCanvas = null;
  let pipCtx = null;
  let pipStream = null;
  let pipError = null;
  let pipLockedH = 0; // v5.3.2：本次画中画会话已使用过的最大高度，只增不减，避免结束后窗口突然放大
  const PIP_SCALE = 2;
  const PIP_W = 340;
  const PIP_MIN_H = 220;
  let titleAlertOn = false;
  let titleBase = "";
  let titleAliveSince = 0;
  let titleAlertText = ""; // 当前写入的告警标题，恢复时只改回自己写过的那个
  const TITLE_ALERT = "☠ FishIdle 死亡告警"; // 与 FishIdle HUD 使用同一标题，避免两个脚本互相覆盖
  const TITLE_RARE = "✦ FishIdle T8 超稀有";
  const TITLE_WATCH = "★ FishIdle 关注物品";

  function getPiniaStore(id) {
    const app = document.querySelector("#app")?.__vue_app__;
    return app?.config?.globalProperties?.$pinia?._s?.get(id) ?? null;
  }
  function getGameStore() {
    return getPiniaStore("game");
  }
  function scrapeZoneName() {
    // v5.6.1：游戏战斗顶部回合标题/区域 chip 作为最后兜底
    const nodes = document.querySelectorAll(
      ".combat-round-title, .zone-chip, .zone-chipbar .zone-chip, .zone-tree-leaf-name"
    );
    for (const el of nodes) {
      const text = String(el.textContent || "").trim();
      if (!text) continue;
      const name = text.split("·")[0].trim();
      if (name && name.length <= 30 && !/^Lv\.?\s*\d+$/i.test(name)) return name;
    }
    return "";
  }
  function gameCombatSnapshot() {
    const g = getGameStore();
    if (!g) return null;
    // 单人战斗在 game.combatState；组队战斗有时挂在 game.party.combatState 下
    const cs = g.combatState || g.party?.combatState || null;
    const p = cs?.player || null;
    const hp = Number(p?.currentHp ?? cs?.currentHp);
    const maxHp = Number(p?.maxHp ?? cs?.maxHp);
    const deadUntil = cs?.deadUntil ? new Date(cs.deadUntil).getTime() : 0;
    const zoneId = pick(cs, "zoneId", "ZoneId", "combatZoneId", "CombatZoneId") ?? cs?.zone?.id;
    const zone = zoneId != null
      ? (g.combatZones || []).find(
          (z) => String(pick(z, "id", "Id", "zoneId", "ZoneId")) === String(zoneId)
        )
      : null;
    // 当前游戏的 combatState 自带 zoneName，优先使用，避免 combatZones 尚未加载时显示未知
    const zoneName =
      pick(cs, "zoneName", "ZoneName", "combatZoneName", "CombatZoneName") ||
      zone?.name ||
      cs?.zone?.name ||
      cs?.dungeon?.name ||
      g.currentActivity?.zoneName ||
      g.currentActivity?.zone?.name ||
      scrapeZoneName() ||
      (zoneId != null ? `#${zoneId}` : "");
    if (zoneName && !String(zoneName).startsWith("#")) state.combat.zoneName = String(zoneName);
    const kills = Number(cs?.killCount);
    const gold = Number(g.gold);
    return {
      inCombat: !!cs,
      hp: Number.isFinite(hp) ? hp : null,
      maxHp: Number.isFinite(maxHp) ? maxHp : null,
      deadUntil: Number.isFinite(deadUntil) ? deadUntil : 0,
      zoneName: String(zoneName || ""),
      zoneId: zoneId ?? null,
      kills: Number.isFinite(kills) ? kills : null,
      connection: g.connectionStatus ?? "",
      gold: Number.isFinite(gold) ? gold : null,
      startedAt: cs?.startedAt ?? null, // v5.1.0：游戏内的战斗开始时间，用于秒伤计时
      skills: g.combatSkills || [],
    };
  }
  const escHtml = (value) =>
    String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const panelRow = (label, value, o = {}) =>
    `<div class="fi-p-row${o.stale ? " fi-p-stale" : ""}">
       <span class="fi-p-label"${o.lo ? ` style="opacity:${o.lo};"` : ""}>${escHtml(label)}</span>
       <span class="fi-p-val"${o.accent ? ` style="color:${o.accentColor || "#7fd4a0"};${o.bold ? "font-weight:600;" : ""}"` : ""}>${escHtml(value)}</span>
     </div>`;
  function panelSection(s) {
    const title = `<div class="fi-p-sec-title">${escHtml(s.title)}</div>`;
    if (s.html) {
      return `<div class="fi-p-sec fi-p-sec--hits">${title}${s.html}</div>`;
    }
    if (s.table) {
      const head = s.table.columns
        .map(
          (c) =>
            `<span class="fi-p-td" data-col="${c.key}"${c.title ? ` title="${escHtml(c.title)}"` : ""}>${escHtml(c.label)}</span>`
        )
        .join("");
      const rows = s.table.rows
        .map((r) => {
          const cells = s.table.columns
            .map((c) => {
              const value = c.key === "name" ? r.name : r[c.key];
              const titleAttr = c.key === "name" && r.title
                ? ` title="${escHtml(r.title)}"`
                : c.title
                  ? ` title="${escHtml(c.title)}"`
                  : "";
              return `<span class="fi-p-td" data-col="${c.key}"${titleAttr}>${escHtml(value)}</span>`;
            })
            .join("");
          return `<div class="fi-p-tr${r.self ? " fi-p-tr-self" : ""}" data-player="${escHtml(r.id)}">${cells}</div>`;
        })
        .join("");
      return `<div class="fi-p-sec fi-p-sec--table">${title}<div class="fi-p-table"><div class="fi-p-tr fi-p-th">${head}</div>${rows}</div></div>`;
    }
    return `<div class="fi-p-sec">${title}${s.rows
      .map((r) => (r.sub ? `<div class="fi-p-sub">${escHtml(r.sub)}</div>` : panelRow(r.label, r.value, r)))
      .join("")}</div>`;
  }
  function fmtSpan(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "—";
    sec = Math.round(sec);
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (d > 0) return `${d}天${h}时`;
    if (h > 0) return `${h}时${m}分`;
    if (m > 0) return `${m}分${s}秒`;
    return `${s}秒`;
  }
  // ---- v5.4.0 技能书提示模型 / 浮层 / 提示音 ----
  function recentBookItems(now) {
    const map = new Map();
    for (const d of state.books.recent) {
      if (now - d.at > BOOK_ALERT_MS) continue;
      // 同一个物品按“书 + 掉落者”合并：自己的和队友的分开显示
      const key = `${d.itemId}|${d.ownerId || ""}`;
      const cur = map.get(key);
      if (cur) {
        cur.qty += d.qty;
        if (d.at > cur.at) {
          cur.at = d.at;
          cur.name = d.name;
          cur.spellId = d.spellId;
          cur.tier = d.tier;
          cur.ownerName = d.ownerName;
          cur.self = d.self;
        }
      } else {
        map.set(key, { ...d });
      }
    }
    return [...map.values()].sort((a, b) => b.at - a.at);
  }
  function bookAlertModel(now) {
    if (!HUD_MODULES.bookAlert) return null;
    const items = recentBookItems(now).map((d) => {
      const selfDrop = d.self !== false;
      const learn = selfDrop ? spellLearnInfo(d.spellId) : null;
      return {
        ...d,
        self: selfDrop,
        known: learn ? learn.known : null,
        level: learn ? learn.level : null,
        // 队友背包/已学状态在客户端拿不到，不能拿自己的库存冒充
        stock: selfDrop ? inventoryBookCount(d.itemId) : null,
      };
    });
    return items.length ? { items } : null;
  }
  function bookAlertText(m, max = 52) {
    if (!m || !m.items || !m.items.length) return "";
    const parts = m.items.slice(0, 3).map((i) => {
      const who = i.self === false ? `${i.ownerName || "队友"} · ` : "";
      return `${i.watch ? "★ " : ""}${who}${shortBookName(bookDisplayName(i.itemId, i.name))} ×${i.qty}`;
    });
    let text = `📖 出技能书：${parts.join("、")}${m.items.length > 3 ? ` 等${m.items.length}种` : ""}`;
    if (text.length > max) text = text.slice(0, max - 1) + "…";
    return text;
  }
  function bookMetaText(item) {
    const bits = [];
    const display = bookDisplayName(item.itemId, item.name);
    if (item.spellId != null) {
      const spell = getGameStore()?.spellById?.(item.spellId);
      if (spell?.name) bits.push(`技能：${spell.name}`);
    } else if (isBookName(display)) {
      bits.push(`技能：${shortBookName(display)}`);
    }
    if (item.watch) bits.push("★ 关注");
    if (item.self !== false) {
      if (item.known === true) bits.push(item.level != null ? `Lv.${item.level}` : "已学");
      else if (item.known === false) bits.push("未学习");
      if (item.stock != null && item.stock > 0) bits.push(`背包 ${item.stock} 本`);
    }
    return bits.join(" · ");
  }
  function booksSection(now) {
    if (!hudLayout.groups.books) return null;
    const s = state.books;
    if (!s.sessionTotal) return null;
    const teamTotal = s.sessionTeam || 0;
    const summary = teamTotal > 0
      ? `${s.sessionTotal} 本 · 自己 ${s.sessionSelf} / 队友 ${teamTotal}`
      : `${s.sessionTotal} 本`;
    const rows = [{ label: "本场掉落", value: summary, accent: true, accentColor: "#fbbf24" }];
    const list = Object.values(s.sessionByItem).sort((a, b) => b.qty - a.qty);
    list.slice(0, 6).forEach((it) => {
      let value = `×${it.qty}`;
      const teamQty = it.teamQty || 0;
      if (teamQty > 0) {
        const detail = ownerBreakdown(it);
        if (detail) value += ` · ${detail}`;
      } else {
        const learn = spellLearnInfo(it.spellId);
        if (learn) value += learn.known ? (learn.level != null ? ` · Lv.${learn.level}` : " · 已学") : " · 未学";
      }
      rows.push({ label: shortBookName(bookDisplayName(it.itemId, it.name)), value });
    });
    if (list.length > 6) rows.push({ label: `…另有 ${list.length - 6} 种`, value: "" });
    const last = s.recent[0];
    if (last) {
      const who = last.self === false ? `${last.ownerName || "队友"} · ` : "";
      const lastName = shortBookName(bookDisplayName(last.itemId, last.name));
      rows.push({
        label: "最近",
        value: `${who}${lastName} ×${last.qty} · ${fmtSpan(Math.max(1, (now - last.at) / 1000))}前`,
      });
    }
    return { title: "技能书", rows };
  }
  function recentRareItems(now) {
    const map = new Map();
    for (const d of state.rares.recent) {
      if (now - d.at > BOOK_ALERT_MS) continue;
      const key = `${d.itemId}|${d.ownerId || ""}`;
      const cur = map.get(key);
      if (cur) {
        cur.qty += d.qty;
        if (d.at > cur.at) {
          cur.at = d.at;
          cur.name = d.name;
          cur.tier = d.tier;
          cur.ownerName = d.ownerName;
          cur.self = d.self;
        }
      } else {
        map.set(key, { ...d });
      }
    }
    return [...map.values()].sort((a, b) => b.at - a.at);
  }
  function rareAlertModel(now) {
    if (!HUD_MODULES.rareAlert) return null;
    const items = recentRareItems(now).map((d) => ({
      ...d,
      name: itemDisplayName(d.itemId, d.name),
      tier: Number(d.tier) || 8,
    }));
    return items.length ? { items } : null;
  }
  function rareAlertText(m, max = 52) {
    if (!m || !m.items || !m.items.length) return "";
    const parts = m.items.slice(0, 3).map((i) => {
      const who = i.self === false ? `${i.ownerName || "队友"} · ` : "";
      return `${i.watch ? "★ " : ""}${who}${itemDisplayName(i.itemId, i.name)} ×${i.qty}`;
    });
    let text = `✦ T8 超稀有：${parts.join("、")}${m.items.length > 3 ? ` 等${m.items.length}种` : ""}`;
    if (text.length > max) text = text.slice(0, max - 1) + "…";
    return text;
  }
  function recentWatchItems(now) {
    const map = new Map();
    for (const d of state.combat.watchRecent || []) {
      if (now - d.at > BOOK_ALERT_MS) continue;
      const key = `${d.itemId}|${d.ownerId || ""}`;
      const cur = map.get(key);
      if (cur) {
        cur.qty += d.qty;
        if (d.at > cur.at) {
          cur.at = d.at;
          cur.name = d.name;
          cur.ownerName = d.ownerName;
          cur.self = d.self;
        }
      } else {
        map.set(key, { ...d });
      }
    }
    return [...map.values()].sort((a, b) => b.at - a.at);
  }
  function watchAlertModel(now) {
    if (!HUD_MODULES.watchAlert) return null;
    const items = recentWatchItems(now).map((d) => ({
      ...d,
      name: itemDisplayName(d.itemId, d.name),
    }));
    return items.length ? { items } : null;
  }
  function watchAlertText(m, max = 52) {
    if (!m || !m.items || !m.items.length) return "";
    const parts = m.items.slice(0, 3).map((i) => {
      const who = i.self === false ? `${i.ownerName || "队友"} · ` : "";
      return `${who}${itemDisplayName(i.itemId, i.name)} ×${i.qty}`;
    });
    let text = `★ 关注物品：${parts.join("、")}${m.items.length > 3 ? ` 等${m.items.length}种` : ""}`;
    if (text.length > max) text = text.slice(0, max - 1) + "…";
    return text;
  }
  function rareMetaText(item) {
    return `T${Number(item.tier) || 8} · 超稀有${item.watch ? " · ★ 关注" : ""}${item.self === false ? " · 队友掉落" : ""}`;
  }
  function raresSection(now) {
    if (!hudLayout.groups.rares) return null;
    const s = state.rares;
    if (!s.sessionTotal) return null;
    const teamTotal = s.sessionTeam || 0;
    const summary = teamTotal > 0
      ? `${s.sessionTotal} 个 · 自己 ${s.sessionSelf} / 队友 ${teamTotal}`
      : `${s.sessionTotal} 个`;
    const rows = [{ label: "本场掉落", value: summary, accent: true, accentColor: "#c084fc" }];
    const list = Object.values(s.sessionByItem).sort((a, b) => b.qty - a.qty);
    list.slice(0, 6).forEach((it) => {
      let value = `×${it.qty}`;
      const teamQty = it.teamQty || 0;
      if (teamQty > 0) {
        const detail = ownerBreakdown(it);
        if (detail) value += ` · ${detail}`;
      }
      rows.push({ label: itemDisplayName(it.itemId, it.name), value });
    });
    if (list.length > 6) rows.push({ label: `…另有 ${list.length - 6} 种`, value: "" });
    const last = s.recent[0];
    if (last) {
      const who = last.self === false ? `${last.ownerName || "队友"} · ` : "";
      rows.push({
        label: "最近",
        value: `${who}${itemDisplayName(last.itemId, last.name)} ×${last.qty} · ${fmtSpan(Math.max(1, (now - last.at) / 1000))}前`,
      });
    }
    return { title: "T8 超稀有", rows };
  }
  function fmtHistoryTime(ms) {
    const d = new Date(Number(ms) || 0);
    if (Number.isNaN(d.getTime())) return "--";
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function fmtHistoryTimeSec(ms) {
    const d = new Date(Number(ms) || 0);
    if (Number.isNaN(d.getTime())) return "--";
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }
  function historyRecordsNewest() {
    if (!historySortCache || historySortDirty) {
      historySortCache = historyState.records
        .slice()
        .sort((a, b) => Number(b.endedAt) - Number(a.endedAt));
      historySortDirty = false;
    }
    return historySortCache;
  }
  function recordDropCounts(rec) {
    let book = 0;
    let rare = 0;
    let watch = 0;
    (rec.drops || []).forEach((d) => {
      if (d.kind === "book") book += Number(d.qty) || 0;
      else if (d.kind === "rare") rare += Number(d.qty) || 0;
      else if (d.watch) watch += Number(d.qty) || 0;
      if (d.watch && d.kind !== "item") watch += Number(d.qty) || 0;
    });
    if (!watch) watch = (rec.watchCounts || []).reduce((n, w) => n + (Number(w.qty) || 0), 0);
    return { book, rare, watch };
  }
  function historySection(now) {
    if (!hudLayout.groups.history) return null;
    const records = historyRecordsNewest().slice(0, 5);
    if (!records.length) {
      return { title: "战斗历史", rows: [{ label: "暂无记录", value: `保留 ${historyState.retentionHours}h` }] };
    }
    const rows = records.map((rec) => {
      const c = recordDropCounts(rec);
      const flags = [c.book ? `📖${c.book}` : "", c.rare ? `✦${c.rare}` : "", c.watch ? `★${c.watch}` : ""].filter(Boolean).join(" ");
      return {
        label: `${fmtHistoryTime(rec.endedAt)} ${rec.zoneName || "未知区域"}`,
        value: `${fmtSpan(rec.durationSec)} · ${fmtGold(rec.fighters?.find((f) => f.self)?.dealt || 0)}${flags ? ` · ${flags}` : ""}`,
      };
    });
    rows.push({ label: `共 ${historyState.records.length} 场`, value: `点击 📜 查看全部` });
    return { title: "战斗历史", rows };
  }
  let bookAudioCtx = null;
  let lastBookChimeAt = 0;
  function primeBookAudio() {
    try {
      const AC = win.AudioContext || win.webkitAudioContext;
      if (!AC) return;
      bookAudioCtx = bookAudioCtx || new AC();
      if (bookAudioCtx.state === "suspended") bookAudioCtx.resume?.()?.catch?.(() => {});
    } catch (_) {}
  }
  function playBookChime() {
    if (!HUD_MODULES.bookSound) return;
    const now = Date.now();
    if (now - lastBookChimeAt < 400) return;
    lastBookChimeAt = now;
    try {
      primeBookAudio();
      const ctx = bookAudioCtx;
      if (!ctx) return;
      const start = ctx.currentTime;
      [880, 1174.66].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = freq;
        const t = start + i * 0.12;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.07, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.18);
      });
    } catch (_) {}
  }
  let lastRareChimeAt = 0;
  function playRareChime() {
    if (!HUD_MODULES.rareSound) return;
    const now = Date.now();
    if (now - lastRareChimeAt < 400) return;
    lastRareChimeAt = now;
    try {
      primeBookAudio();
      const ctx = bookAudioCtx;
      if (!ctx) return;
      const start = ctx.currentTime;
      [1046.5, 1568].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.value = freq;
        const t = start + i * 0.14;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.09, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.22);
      });
    } catch (_) {}
  }
  function injectBookStyle() {
    if (document.getElementById("fi-book-toast-style")) return;
    const css = document.createElement("style");
    css.id = "fi-book-toast-style";
    css.textContent = `
      #fi-book-toast {
        position: fixed;
        top: 64px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 2147483001;
        pointer-events: none;
        max-width: min(92vw, 420px);
        padding: 8px 14px 9px;
        border-radius: 10px;
        border: 1px solid #f59e0b;
        background: rgba(40, 28, 8, .96);
        color: #fde68a;
        font: 12px/1.5 system-ui, sans-serif;
        box-shadow: 0 8px 28px rgba(0, 0, 0, .5);
        animation: fi-book-pop .18s ease-out;
      }
      #fi-book-toast .fi-book-title {
        font-weight: 800;
        font-size: 13px;
        letter-spacing: .02em;
        color: #fbbf24;
        margin-bottom: 2px;
      }
      #fi-book-toast .fi-rare-title { color: #c084fc; }
      #fi-book-toast .fi-watch-title { color: #67e8f9; }
      #fi-book-toast .fi-book-title:not(:first-child) {
        margin-top: 6px;
        padding-top: 5px;
        border-top: 1px solid rgba(192, 132, 252, .25);
      }
      #fi-book-toast .fi-book-item {
        font-weight: 700;
        color: #fef3c7;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      #fi-book-toast .fi-book-meta {
        font-size: 11px;
        color: rgba(253, 230, 138, .75);
        margin-bottom: 2px;
      }
      #fi-book-toast .fi-book-meta:last-child { margin-bottom: 0; }
      @keyframes fi-book-pop {
        from { opacity: 0; transform: translate(-50%, -8px); }
        to { opacity: 1; transform: translate(-50%, 0); }
      }
      @media (max-width: 640px) {
        #fi-book-toast { top: 56px; font-size: 11px; padding: 7px 10px; }
      }
    `;
    (document.head || document.documentElement).appendChild(css);
  }
  function ensureBookToast() {
    injectBookStyle();
    let el = document.getElementById("fi-book-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "fi-book-toast";
      document.body.appendChild(el);
    }
    return el;
  }
  function removeBookToast() {
    document.getElementById("fi-book-toast")?.remove();
  }
  function paintBookToast() {
    const now = Date.now();
    const bookM = bookAlertModel(now);
    const rareM = rareAlertModel(now);
    const watchM = watchAlertModel(now);
    if (!bookM && !rareM && !watchM) {
      removeBookToast();
      return;
    }
    if (!document.body) return;
    const el = ensureBookToast();
    const sig = [
      ...(bookM ? bookM.items.map((i) => `b:${i.itemId}:${i.ownerId}:${i.qty}:${i.known}:${i.level}:${i.stock}:${i.watch}`) : []),
      ...(rareM ? rareM.items.map((i) => `r:${i.itemId}:${i.ownerId}:${i.qty}:${i.tier}:${i.watch}`) : []),
      ...(watchM ? watchM.items.map((i) => `w:${i.itemId}:${i.ownerId}:${i.qty}`) : []),
    ].join("|");
    if (el.dataset.sig === sig) return;
    el.dataset.sig = sig;
    let html = "";
    if (rareM) {
      const items = rareM.items.slice(0, 3).map((i) => {
        const meta = rareMetaText(i);
        const who = i.self === false ? `${i.ownerName || "队友"} · ` : "";
        const name = itemDisplayName(i.itemId, i.name);
        return `<div class="fi-book-item">${i.watch ? "★ " : ""}${escHtml(who + name)} ×${i.qty}</div>${meta ? `<div class="fi-book-meta">${escHtml(meta)}</div>` : ""}`;
      });
      const more = rareM.items.length > 3 ? `<div class="fi-book-meta">…等 ${rareM.items.length} 种</div>` : "";
      html += `<div class="fi-book-title fi-rare-title">✦ T8 超稀有</div>${items.join("")}${more}`;
    }
    if (bookM) {
      const items = bookM.items.slice(0, 3).map((i) => {
        const meta = bookMetaText(i);
        const who = i.self === false ? `${i.ownerName || "队友"} · ` : "";
        const name = bookDisplayName(i.itemId, i.name);
        return `<div class="fi-book-item">${i.watch ? "★ " : ""}${escHtml(who + name)} ×${i.qty}</div>${meta ? `<div class="fi-book-meta">${escHtml(meta)}</div>` : ""}`;
      });
      const more = bookM.items.length > 3 ? `<div class="fi-book-meta">…等 ${bookM.items.length} 种</div>` : "";
      html += `<div class="fi-book-title">📖 出技能书</div>${items.join("")}${more}`;
    }
    if (watchM) {
      const items = watchM.items.slice(0, 3).map((i) => {
        const who = i.self === false ? `${i.ownerName || "队友"} · ` : "";
        const name = itemDisplayName(i.itemId, i.name);
        return `<div class="fi-book-item">${escHtml(who + name)} ×${i.qty}</div><div class="fi-book-meta">★ 关注物品</div>`;
      });
      const more = watchM.items.length > 3 ? `<div class="fi-book-meta">…等 ${watchM.items.length} 种</div>` : "";
      html += `<div class="fi-book-title fi-watch-title">★ 关注掉落</div>${items.join("")}${more}`;
    }
    el.innerHTML = html;
  }
  function parseStartedMs(snap) {
    const t = snap?.startedAt;
    if (t == null) return NaN;
    if (typeof t === "number") return t;
    if (t instanceof Date) return t.getTime();
    const ms = Date.parse(t);
    return Number.isFinite(ms) ? ms : NaN;
  }
  function combatElapsedSec(snap) {
    const now = Date.now();
    // 重置统计后，以重置时刻为起点（游戏 startedAt 还是整场战斗的开始，不能再用）
    if (state.combat.resetAt) return Math.max(0.001, (now - state.combat.resetAt) / 1000);
    // 重置/开战时刻优先（与游戏战斗统计的 session 计时一致）；缺失时用游戏 startedAt 兜底
    const startedMs = parseStartedMs(snap);
    if (Number.isFinite(startedMs)) {
      const sec = (now - startedMs) / 1000;
      if (sec > 0 && sec < 86400 * 7) return sec;
    }
    const scriptSec = Math.max((now - state.combat.startedAt) / 1000, 0.001);
    // 最后才用 DOM 文本兜底，并且只在与脚本计时大致吻合时采信，防止抓到聊天里的数字
    const gameSec = getGameCombatSeconds();
    if (gameSec > 0 && Math.abs(gameSec - scriptSec) <= Math.max(10, scriptSec * 0.5)) return gameSec;
    return scriptSec;
  }
  function panelStatusText(now, snap) {
    let status = "";
    if (state.authFailAt && now - state.authFailAt < 300000) {
      status = `⚠ 登录失效 ${state.authStatus}`;
    } else if (snap?.connection && String(snap.connection).toLowerCase() !== "connected") {
      status = `⚠ 连接: ${snap.connection}`;
    } else if (document.hidden) {
      status = keepAlive.on ? "⏸ 后台·保持活跃" : "⏸ 后台";
    }
    if (pipError && now < pipError.until) status = (status ? status + " · " : "") + `📌 ${pipError.text}`;
    return status;
  }
  function panelDeathAlert(now, snap) {
    if (!HUD_MODULES.deathAlert) return null;
    if (snap) {
      if (snap.deadUntil && snap.deadUntil > now) return { reviveIn: (snap.deadUntil - now) / 1000 };
      if (snap.hp != null && snap.hp <= 0) return { reviveIn: null };
    }
    const self = state.combat.fighters[String(characterId() || "")];
    if (state.combat.active && self?.lastDeathAt && now - self.lastDeathAt < 8000) return { reviveIn: null };
    return null;
  }
  function alertText(a) {
    return a?.reviveIn != null ? `☠ 已死亡（${fmtSpan(a.reviveIn)} 后复活）` : "☠ 已死亡";
  }
  function applyPanelTitle(alert, bookAlert, rareAlert, watchAlert, now) {
    if (!HUD_MODULES.deathAlert) alert = null;
    if (!HUD_MODULES.bookAlert) bookAlert = null;
    if (!HUD_MODULES.rareAlert) rareAlert = null;
    if (!HUD_MODULES.watchAlert) watchAlert = null;
    const wanted = alert
      ? TITLE_ALERT
      : rareAlert
        ? TITLE_RARE
        : watchAlert
          ? TITLE_WATCH
          : bookAlert
            ? BOOK_TITLE
            : "";
    if (!wanted) {
      if (titleAlertOn) {
        if (!titleAliveSince) titleAliveSince = now;
        if (now - titleAliveSince > 3000) {
          const ours = document.title === TITLE_ALERT || (titleAlertText && document.title === titleAlertText);
          titleAlertOn = false;
          titleAlertText = "";
          if (ours && titleBase) document.title = titleBase;
        }
      }
      return;
    }
    if (!titleAlertOn) {
      // 如果标题已经被 FishIdle HUD 的告警占用，则不要把它记成“原本的标题”，让 HUD 负责恢复
      titleBase = document.title === TITLE_ALERT ? "" : document.title;
      titleAlertOn = true;
    }
    titleAlertText = wanted;
    titleAliveSince = 0;
    if (document.title !== wanted) document.title = wanted;
  }
  function selfDisplayName() {
    const selfId = String(characterId() || "");
    const fighter = state.combat.fighters[selfId];
    if (fighter?.name) return String(fighter.name);
    const g = getGameStore();
    const candidates = [
      g?.combatState?.player?.name,
      g?.party?.combatState?.player?.name,
      g?.activeCharacter?.name,
      g?.character?.name,
    ];
    for (const name of candidates) {
      if (name) return String(name);
    }
    return "";
  }
  function damageTableSection(rate) {
    const selfId = String(characterId() || "");
    const selfName = selfDisplayName();
    const tableRows = fighterList().map((f) => {
      const isSelf = String(f.id) === selfId;
      const type = f.type ? COMBAT_TYPE_CN[f.type] || f.type : "";
      const shownName = isSelf ? f.name || selfName || "自己" : f.name || `#${f.id}`;
      return {
        id: String(f.id),
        self: isSelf,
        name: shownName,
        title: [shownName, type].filter(Boolean).join(" · "),
        total: fmtGold(dealtOf(f)),
        dps: fmtRate(rate(dealtOf(f))),
        taken: fmtRate(rate(takenOf(f))),
        heal: fmtRate(rate(f.healed)),
        deaths: String(f.deaths || 0),
      };
    });
    if (!tableRows.length) return null;
    return {
      title: tableRows.length > 1 ? "伤害与队伍" : "伤害",
      table: {
        columns: [
          { key: "name", label: "玩家" },
          { key: "total", label: "总伤" },
          { key: "dps", label: "秒伤" },
          { key: "taken", label: "承伤", title: "每秒承伤" },
          { key: "heal", label: "回复", title: "每秒回复" },
          { key: "deaths", label: "死亡" },
        ],
        rows: tableRows,
      },
    };
  }
  function hitRateSection() {
    const summary = hitRateSummary();
    if (!summary.totalAttacks) return null;
    const shown = summary.groups.slice(0, 8);
    const rows = shown.map((g) => {
      const color = hitPctColor(g.pct);
      return `<div class="fi-hit-prow" title="${escHtml(g.name)} ${g.hits}/${g.attacks}">
        <span class="fi-hit-pname">${escHtml(g.name)}</span>
        <span class="fi-hit-pbar"><i style="width:${Math.max(0, Math.min(100, g.pct))}%;background:${color}"></i></span>
        <span class="fi-hit-ppct" style="color:${color}">${g.pct}%</span>
        <span class="fi-hit-pcnt">${g.hits}/${g.attacks}</span>
      </div>`;
    }).join("");
    const extra = summary.groups.length > 8
      ? `<div class="fi-hit-pmore">另有 ${summary.groups.length - 8} 种怪</div>`
      : "";
    const color = hitPctColor(summary.pct);
    const pipRows = [
      { label: "总命中", value: `${summary.pct}%（${summary.totalAttacks} 次）`, accent: true, accentColor: color },
      ...summary.groups.slice(0, 3).map((g) => ({
        label: g.name,
        value: `${g.pct}%（${g.hits}/${g.attacks}）`,
        accent: true,
        accentColor: hitPctColor(g.pct),
      })),
    ];
    return {
      title: "命中率",
      html: `<div class="fi-hit-sum"><span>总命中</span><b style="color:${color}">${summary.pct}%</b><span>${summary.totalAttacks} 次</span></div>${rows}${extra}`,
      pipRows,
    };
  }
  function lootSyncSection(now) {
    if (!HUD_MODULES.lootTable || !lootSyncState.visible) return null;
    if (!lootSyncState.at || now - lootSyncState.at > 600000) return null;
    if (!lootSyncState.books && !lootSyncState.rares && !lootSyncState.watch) return null;
    const rows = [
      { label: "技能书", value: `${lootSyncState.books || 0} 本` },
      { label: "T8 超稀有", value: `${lootSyncState.rares || 0} 个` },
      { label: "关注物品", value: `${lootSyncState.watch || 0} 个` },
    ];
    if (lootSyncState.source) rows.push({ label: "来源", value: lootSyncState.source });
    const items = lootSyncState.items
      .slice()
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 5);
    items.forEach((it) => {
      rows.push({ label: it.name || `#${it.itemId}`, value: `×${it.qty}` });
    });
    return { title: "战利品表", rows };
  }
  function buildPanelModel() {
    const now = Date.now();
    const snap = gameCombatSnapshot();
    if (snap?.zoneName) state.combat.zoneName = snap.zoneName;
    if (snap?.kills != null) state.combat.kills = Number(snap.kills) || 0;
    const alert = panelDeathAlert(now, snap);
    const bookAlert = bookAlertModel(now); // v5.4.0：最近 12 秒的技能书掉落横幅
    const rareAlert = rareAlertModel(now); // v5.5.0：最近 12 秒的 T8 超稀有横幅
    const watchAlert = watchAlertModel(now); // v5.6.0：最近 12 秒的关注物品横幅
    const status = panelStatusText(now, snap);
    const sections = [];
    const G = hudLayout.groups;
    const active = state.combat.active;
    const selfId = String(characterId() || "");
    const self = state.combat.fighters[selfId] || null;
    const startedAt = state.combat.resetAt || state.combat.startedAt || 0;
    const elapsed = active
      ? combatElapsedSec(snap)
      : Number.isFinite(state.combat.endedElapsed) && state.combat.endedElapsed > 0
        ? state.combat.endedElapsed
        : state.combat.endedAt && startedAt
          ? Math.max(1, (state.combat.endedAt - startedAt) / 1000)
          : 0;
    state.combat.elapsedSec = elapsed;
    const rate = (v) => (elapsed > 0 ? (Number(v) || 0) / elapsed : 0);
    if (!active) {
      // 战斗结束后 10 分钟内展示“上一场”摘要，之后只显示空闲提示
      const recent = state.combat.endedAt && now - state.combat.endedAt < 600000;
      if (G.last && startedAt && recent) {
        sections.push({
          title: "上一场",
          rows: [
            { label: "时长", value: fmtSpan(elapsed) },
            { label: "总经验", value: fmtGold(state.combat.xp || 0) },
            { label: "分均金币", value: fmtGold(rate(state.combat.gold) * 60) },
            { label: "状态", value: "等待下一场战斗" },
          ],
        });
        if (G.damage) {
          const tableSection = damageTableSection(rate);
          if (tableSection) sections.push(tableSection);
        }
        if (G.books) {
          const books = booksSection(now);
          if (books) sections.push(books);
        }
        if (G.rares) {
          const rares = raresSection(now);
          if (rares) sections.push(rares);
        }
        const lootSync = lootSyncSection(now);
        if (lootSync) sections.push(lootSync);
        if (G.history) {
          const history = historySection(now);
          if (history) sections.push(history);
        }
        return { status, sections, alert, bookAlert, rareAlert, watchAlert, empty: null };
      }
      const lootSync = lootSyncSection(now);
      if (lootSync) sections.push(lootSync);
      if (G.history) {
        const history = historySection(now);
        if (history) sections.push(history);
      }
      return {
        status,
        sections,
        alert,
        bookAlert,
        rareAlert,
        watchAlert,
        empty: sections.length ? null : idleHudText(),
      };
    }
    if (G.overview) {
      const fightRows = [];
      if (snap?.zoneName) fightRows.push({ label: "区域", value: snap.zoneName, accent: true, accentColor: "#93c5fd" });
      if (snap?.hp != null) {
        const pct = snap.maxHp > 0 ? Math.round((snap.hp / snap.maxHp) * 100) : null;
        const hpNow = Math.round(snap.hp).toLocaleString("zh-CN");
        const hpMax = snap.maxHp != null ? Math.round(snap.maxHp).toLocaleString("zh-CN") : "?";
        fightRows.push({
          label: "生命",
          value: pct == null ? hpNow : `${hpNow} / ${hpMax}（${pct}%）`,
          accent: true,
          accentColor: pct != null && pct <= 30 ? "#f87171" : "#7fd4a0",
        });
      }
      fightRows.push({ label: "时长", value: fmtSpan(elapsed) });
      if (snap?.kills != null) fightRows.push({ label: "击杀", value: String(snap.kills) });
      fightRows.push({ label: "死亡", value: String(self?.deaths || state.combat.deaths || 0), accent: (self?.deaths || 0) > 0, accentColor: "#fda4af" });
      sections.push({ title: "战斗概览", rows: fightRows });
    }

    // v5.3.1：自己与队友用同一张表逐项对照（总伤/秒伤/承伤/回复/死亡）
    if (G.damage) {
      const tableSection = damageTableSection(rate);
      if (tableSection) sections.push(tableSection);
    }

    if (G.economy) {
      const outRows = [
        { label: "总经验", value: fmtGold(state.combat.xp || 0) },
        { label: "经验/时", value: fmtGold(rate(state.combat.xp || 0) * 3600), accent: true, accentColor: "#60a5fa" },
        { label: "分均金币", value: fmtGold(rate(state.combat.gold) * 60) },
        { label: "本场金币", value: fmtGold(state.combat.gold || 0) },
      ];
      if (state.lastGold) outRows.push({ label: "累计金币", value: fmtGold(state.lastGold) });
      sections.push({ title: "收益", rows: outRows });
    }

    if (G.potions) {
      const slots = state.potions.slots.filter((s) => s && s.itemId && s.unlocked && s.qty > 0);
      if (slots.length) {
        const rows = slots.map((s) => {
          const eta = potionEta(s);
          return {
            label: shortPotionName(s.name),
            value: `×${s.qty}` + (eta > 0 ? ` · 剩 ${fmtSpan(eta)}` : ""),
          };
        });
        sections.push({ title: "药剂", rows });
      }
    }

    if (G.hits) {
      const hitSection = hitRateSection();
      if (hitSection) sections.push(hitSection);
    }

    if (G.skills) {
      const types = Object.keys(state.combat.xpByType || {}).filter((ty) => (state.combat.xpByType[ty] || 0) > 0);
      if (types.length) {
        const byType = new Map((snap?.skills || []).map((s) => [s.combatSkillType ?? s.skillType, s]));
        const rows = types.map((ty) => {
          const gained = state.combat.xpByType[ty] || 0;
          const perHour = rate(gained) * 3600;
          const remain = state.combat.xpRemain[ty] || 0;
          const level = byType.get(ty)?.level;
          let value = `${fmtGold(perHour)}/时`;
          if (perHour > 0 && remain > 0) value += ` · ${fmtEta(remain / (perHour / 3600))}`;
          return { label: `${COMBAT_TYPE_CN[ty] || ty}${level != null ? ` Lv.${level}` : ""}`, value, accent: true, accentColor: "#60a5fa" };
        });
        sections.push({ title: "技能经验", rows });
      }
    }

    if (G.books) {
      const books = booksSection(now);
      if (books) sections.push(books);
    }
    if (G.rares) {
      const rares = raresSection(now);
      if (rares) sections.push(rares);
    }
    const lootSync = lootSyncSection(now);
    if (lootSync) sections.push(lootSync);
    if (G.history) {
      const history = historySection(now);
      if (history) sections.push(history);
    }
    return { status, sections, alert, bookAlert, rareAlert, watchAlert, empty: sections.length ? null : "未选择显示内容（点击 ⚙ 设置）" };
  }
  function injectPanelStyle() {
    if (document.getElementById("fi-combat-panel-style")) return;
    const css = document.createElement("style");
    css.id = "fi-combat-panel-style";
    css.textContent = `
      @keyframes fi-p-blink { from { opacity: 1 } to { opacity: .55 } }
      #fi-combat-panel {
        position: fixed;
        top: 12px;
        right: 12px;
        z-index: 2147483000;
        min-width: 280px;
        max-width: 380px;
        max-height: calc(100vh - 24px);
        display: flex;
        flex-direction: column;
        background: rgba(16, 20, 28, .92);
        color: #dfe6f0;
        font: 12px/1.55 system-ui, sans-serif;
        border: 1px solid rgba(120, 160, 255, .25);
        border-radius: 10px;
        box-shadow: 0 6px 24px rgba(0, 0, 0, .45);
        backdrop-filter: blur(6px);
        user-select: none;
        overflow: hidden;
        touch-action: none;
      }
      .chat-panel.fi-hud-split { position: relative; overflow: hidden; }
      .chat-panel.fi-hud-split > .chat-messages {
        width: calc(100% - var(--fi-chat-hud-width, 50%));
        box-sizing: border-box;
        min-height: 0;
      }
      .chat-panel.fi-hud-split > .chat-reply-preview {
        width: calc(100% - var(--fi-chat-hud-width, 50%));
        box-sizing: border-box;
      }
      .chat-panel.fi-hud-split > .chat-scroll-to-bottom {
        right: calc(var(--fi-chat-hud-width, 50%) + 1rem);
      }
      .chat-panel.fi-hud-split.is-collapsed > .fi-chat-hud-host { display: none; }
      .fi-chat-hud-host {
        position: absolute;
        right: 0;
        width: var(--fi-chat-hud-width, 50%);
        z-index: 3;
        display: flex;
        min-width: 0;
        overflow: hidden;
        border-left: 1px solid var(--divider, rgba(120, 160, 255, .2));
        background: var(--ui-bg, #0f1420);
      }
      .fi-chat-hud-resizer {
        position: absolute;
        left: 0;
        top: 0;
        bottom: 0;
        z-index: 20;
        width: 8px;
        cursor: col-resize;
        touch-action: none;
        pointer-events: auto;
        background: transparent;
      }
      .fi-chat-hud-resizer::after {
        content: "";
        position: absolute;
        left: 3px;
        top: 0;
        bottom: 0;
        width: 1px;
        background: rgba(120, 160, 255, .22);
        transition: background .12s, box-shadow .12s;
      }
      .fi-chat-hud-resizer:hover::after,
      body.fi-chat-resizing .fi-chat-hud-resizer::after { background: #60a5fa; }
      body.fi-chat-resizing,
      body.fi-chat-resizing * {
        cursor: col-resize !important;
        user-select: none !important;
      }
      #fi-combat-panel.fi-embedded-chat {
        position: relative;
        inset: auto;
        z-index: 0; /* 不能盖住左侧宽度拖动把手 */
        width: 100%;
        height: 100%;
        min-width: 0;
        max-width: none;
        max-height: none;
        border: 0;
        border-radius: 0;
        box-shadow: none;
        backdrop-filter: none;
        touch-action: auto;
      }
      #fi-combat-panel.fi-embedded-chat .fi-p-inner {
        height: 100%;
        max-height: 100%;
      }
      #fi-combat-panel.fi-embedded-chat .fi-p-head {
        cursor: default;
        gap: 4px;
        padding: 4px 7px;
      }
      #fi-combat-panel.fi-embedded-chat .fi-p-title { font-size: 11px; letter-spacing: .2px; }
      #fi-combat-panel.fi-embedded-chat .fi-p-status { font-size: 9px; }
      #fi-combat-panel.fi-embedded-chat .fi-p-btn { padding: 0 2px; font-size: 12px; }
      #fi-combat-panel.fi-embedded-chat .fi-p-body {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        align-content: start;
        gap: 0 10px;
        padding: 4px 7px 7px;
      }
      #fi-combat-panel.fi-embedded-chat.fi-embed-cols-2 .fi-p-body {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      #fi-combat-panel.fi-embedded-chat.fi-embed-cols-3 .fi-p-body {
        grid-template-columns: repeat(3, minmax(0, 1fr));
      }
      #fi-combat-panel.fi-embedded-chat.fi-embed-cols-4 .fi-p-body {
        grid-template-columns: repeat(4, minmax(0, 1fr));
      }
      #fi-combat-panel.fi-embedded-chat .fi-p-sec { min-width: 0; }
      #fi-combat-panel.fi-embedded-chat .fi-p-sec--table {
        grid-column: 1 / -1;
        order: -1;
      }
      #fi-combat-panel.fi-embedded-chat .fi-p-body > .fi-p-alert,
      #fi-combat-panel.fi-embedded-chat .fi-p-body > .fi-p-empty {
        grid-column: 1 / -1;
        order: -2;
      }
      #fi-combat-panel.fi-embedded-chat .fi-p-sec-title {
        margin: 4px 0 1px;
        font-size: 9px;
        letter-spacing: .5px;
      }
      #fi-combat-panel.fi-embedded-chat .fi-p-sec-title:first-child { margin-top: 0; }
      #fi-combat-panel.fi-embedded-chat .fi-p-row {
        gap: 5px;
        font-size: 10.5px;
        line-height: 1.35;
      }
      #fi-combat-panel.fi-embedded-chat .fi-p-label { max-width: 56%; }
      #fi-combat-panel.fi-embedded-chat .fi-p-table { gap: 1px; }
      #fi-combat-panel.fi-embedded-chat .fi-p-tr {
        grid-template-columns: minmax(42px, 1.25fr) repeat(5, minmax(0, 1fr));
        gap: 3px;
        min-width: 0;
        font-size: 10px;
      }
      #fi-combat-panel.fi-embedded-chat .fi-p-th { font-size: 8px; }
      #fi-combat-panel.fi-embed-narrow .fi-p-td[data-col="taken"],
      #fi-combat-panel.fi-embed-narrow .fi-p-td[data-col="heal"] { display: none; }
      #fi-combat-panel.fi-embed-narrow .fi-p-tr {
        grid-template-columns: minmax(38px, 1.3fr) repeat(3, minmax(0, 1fr));
      }
      #fi-combat-panel.fi-embedded-chat .fi-p-sub {
        margin: 3px 0 1px;
        padding-top: 2px;
        font-size: 9px;
      }
      #fi-combat-panel.fi-embedded-chat .fi-p-alert {
        margin: 1px 0 3px;
        padding: 4px 7px;
        font-size: 10.5px;
      }
      #fi-combat-panel .fi-p-inner {
        display: flex;
        flex-direction: column;
        min-height: 0;
        max-height: calc(100vh - 24px);
      }
      #fi-combat-panel .fi-p-head {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 7px 10px;
        cursor: move;
        border-bottom: 1px solid rgba(120, 160, 255, .18);
        flex: 0 0 auto;
      }
      #fi-combat-panel.dragging .fi-p-head { cursor: grabbing; }
      #fi-combat-panel .fi-p-title { font-weight: 600; letter-spacing: .5px; white-space: nowrap; flex: 0 0 auto; }
      #fi-combat-panel .fi-p-status {
        font-size: 10px;
        opacity: .6;
        color: #e8b45a;
        white-space: nowrap;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        flex: 1 1 auto;
      }
      #fi-combat-panel .fi-p-spacer { flex: 1; }
      #fi-combat-panel .fi-p-btn {
        all: unset;
        cursor: pointer;
        padding: 0 4px;
        opacity: .7;
        font-size: 13px;
        line-height: 1;
      }
      #fi-combat-panel .fi-p-btn:hover { opacity: 1; }
      #fi-combat-panel .fi-p-body {
        padding: 8px 10px 10px;
        overflow-y: auto;
        min-height: 0;
        flex: 1 1 auto;
        touch-action: pan-y;
        overscroll-behavior: contain;
      }
      #fi-combat-panel .fi-p-row { display: flex; justify-content: space-between; gap: 12px; }
      #fi-combat-panel .fi-p-stale { opacity: .55; }
      #fi-combat-panel .fi-p-label {
        opacity: .75;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: 60%;
      }
      #fi-combat-panel .fi-p-val {
        text-align: right;
        font-variant-numeric: tabular-nums;
        color: #dfe6f0;
      }
      #fi-combat-panel .fi-p-sec-title {
        margin: 7px 0 2px;
        font-size: 10px;
        letter-spacing: 1px;
        opacity: .5;
      }
      #fi-combat-panel .fi-p-sub {
        margin: 6px 0 2px;
        padding-top: 4px;
        border-top: 1px solid rgba(255, 255, 255, .06);
        font-size: 10px;
        letter-spacing: 1px;
        opacity: .5;
      }
      #fi-combat-panel .fi-p-table {
        display: flex;
        flex-direction: column;
        gap: 2px;
        overflow-x: auto;
      }
      #fi-combat-panel .fi-p-tr {
        display: grid;
        grid-template-columns: minmax(58px, 1.5fr) repeat(5, minmax(0, 1fr));
        gap: 4px;
        align-items: center;
        min-width: 250px;
        font-size: 11px;
        font-variant-numeric: tabular-nums;
      }
      #fi-combat-panel .fi-p-th {
        font-size: 9px;
        letter-spacing: .5px;
        opacity: .45;
        padding-bottom: 2px;
        border-bottom: 1px solid rgba(255, 255, 255, .06);
      }
      #fi-combat-panel .fi-p-tr-self { color: #7fd4a0; font-weight: 600; }
      #fi-combat-panel .fi-p-td {
        text-align: right;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      #fi-combat-panel .fi-p-td:first-child { text-align: left; }
      #fi-combat-panel .fi-p-td[data-col="deaths"] { color: #fda4af; }
      #fi-combat-panel .fi-p-empty { opacity: .55; }
      #fi-combat-panel .fi-hit-sum {
        display: flex;
        align-items: baseline;
        gap: 6px;
        margin-bottom: 3px;
        font-size: 10px;
        opacity: .8;
      }
      #fi-combat-panel .fi-hit-sum b { font-size: 15px; font-weight: 800; font-variant-numeric: tabular-nums; }
      #fi-combat-panel .fi-hit-sum span:last-child { margin-left: auto; opacity: .6; }
      #fi-combat-panel .fi-hit-prow {
        display: grid;
        grid-template-columns: minmax(0, 1fr) 54px 40px 42px;
        align-items: center;
        gap: 4px;
        font-size: 10px;
        line-height: 1.55;
      }
      #fi-combat-panel .fi-hit-pname {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      #fi-combat-panel .fi-hit-pbar {
        height: 3px;
        overflow: hidden;
        border-radius: 99px;
        background: rgba(255,255,255,.1);
      }
      #fi-combat-panel .fi-hit-pbar i { display: block; height: 100%; border-radius: 99px; }
      #fi-combat-panel .fi-hit-ppct {
        text-align: right;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
      }
      #fi-combat-panel .fi-hit-pcnt {
        text-align: right;
        color: rgba(223,230,240,.55);
        font-variant-numeric: tabular-nums;
      }
      #fi-combat-panel .fi-hit-pmore { margin-top: 2px; font-size: 9px; opacity: .5; }
      #fi-combat-panel .fi-p-alert {
        margin: 2px 0 6px;
        padding: 6px 10px;
        border-radius: 6px;
        font-weight: 700;
        background: #7f1d1d;
        color: #fecaca;
        text-align: center;
        animation: fi-p-blink 1s infinite alternate;
      }
      #fi-combat-panel .fi-p-alert--book {
        background: #92400e;
        color: #fef3c7;
        animation: none;
      }
      #fi-combat-panel .fi-p-alert--rare {
        background: #5b21b6;
        color: #ede9fe;
        animation: none;
      }
      #fi-combat-panel .fi-p-alert--watch {
        background: #155e75;
        color: #cffafe;
        animation: none;
      }
      #fi-combat-panel .fi-p-options {
        padding: 8px 10px;
        border-bottom: 1px solid rgba(120, 160, 255, .14);
        background: rgba(255, 255, 255, .025);
        flex: 0 0 auto;
        max-height: 42vh;
        overflow-y: auto;
        touch-action: pan-y;
        overscroll-behavior: contain;
      }
      .fi-cfg-head {
        display: flex;
        align-items: baseline;
        gap: 6px;
        font-size: 10px;
        letter-spacing: 1px;
        opacity: .6;
        margin-bottom: 6px;
      }
      .fi-cfg-head span { font-size: 10px; letter-spacing: 0; opacity: .8; }
      .fi-cfg-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
      .fi-cfg-chip {
        all: unset;
        cursor: pointer;
        padding: 2px 9px;
        border-radius: 6px;
        font-size: 11px;
        background: rgba(255, 255, 255, .06);
        color: #c9d1d9;
      }
      .fi-cfg-chip:hover { background: rgba(255, 255, 255, .12); }
      .fi-cfg-chip.active { background: #1d4ed8; color: #fff; }
      .fi-cfg-groups { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 10px; margin-bottom: 8px; }
      .fi-cfg-group { display: flex; align-items: center; gap: 5px; font-size: 11px; cursor: pointer; white-space: nowrap; }
      .fi-cfg-group input { margin: 0; accent-color: #60a5fa; }
      .fi-cfg-foot {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        font-size: 11px;
        border-top: 1px solid rgba(255, 255, 255, .06);
        padding-top: 7px;
      }
      .fi-cfg-foot label { display: flex; align-items: center; gap: 5px; cursor: pointer; }
      .fi-cfg-foot input { margin: 0; accent-color: #60a5fa; }
      .fi-cfg-btn {
        all: unset;
        cursor: pointer;
        margin-left: auto;
        padding: 2px 8px;
        border-radius: 5px;
        background: rgba(255, 255, 255, .06);
        color: #c9d1d9;
        font-size: 11px;
      }
      .fi-cfg-btn:hover { background: rgba(255, 255, 255, .12); }
      @media (max-width: 520px) {
        #fi-combat-panel { min-width: 240px; max-width: calc(100vw - 16px); }
        #fi-combat-panel .fi-p-head { gap: 4px; padding: 6px 8px; }
        #fi-combat-panel .fi-p-title { font-size: 11px; letter-spacing: 0; }
        #fi-combat-panel .fi-p-btn { padding: 0 2px; font-size: 12px; }
        #fi-combat-panel .fi-p-status { max-width: 64px; }
        #fi-combat-panel .fi-p-tr { font-size: 10px; gap: 3px; min-width: 240px; }
        #fi-combat-panel .fi-p-th { font-size: 9px; }
        .fi-cfg-groups { gap: 4px 6px; }
      }
    `;
    (document.head || document.documentElement).appendChild(css);
  }
  function loadPanelPos() {
    try {
      const raw = localStorage.getItem(PANEL_POS_KEY);
      const pos = raw ? JSON.parse(raw) : null;
      if (pos && Number.isFinite(Number(pos.x)) && Number.isFinite(Number(pos.y))) {
        return { x: Number(pos.x), y: Number(pos.y) };
      }
    } catch (_) {}
    return null;
  }
  let chatDockObserver = null;
  let chatDockObserverTarget = null;
  function ensureChatDockObserver(chatPanel) {
    if (typeof ResizeObserver !== "function" || !chatPanel) return;
    if (chatDockObserverTarget === chatPanel) return;
    try {
      chatDockObserver?.disconnect();
    } catch (_) {}
    chatDockObserverTarget = chatPanel;
    chatDockObserver = new ResizeObserver(() => applyChatDock());
    chatDockObserver.observe(chatPanel);
  }
  function disconnectChatDockObserver() {
    try {
      chatDockObserver?.disconnect();
    } catch (_) {}
    chatDockObserver = null;
    chatDockObserverTarget = null;
  }
  function clampDockWidth(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return 50;
    return Math.max(30, Math.min(70, Math.round(n / 5) * 5));
  }

  function getChatPanel() {
    return document.querySelector(".chat-container .chat-panel") || document.querySelector(".chat-panel");
  }
  function applyEmbedColumns(hostWidth) {
    if (!panelEl) return;
    const width = Number(hostWidth) || 0;
    const cols = width >= 920 ? 4 : width >= 660 ? 3 : width >= 500 ? 2 : 1;
    panelEl.style.setProperty("--fi-embed-cols", String(cols));
    panelEl.dataset.embedCols = String(cols);
    panelEl.classList.toggle("fi-embed-cols-2", cols === 2);
    panelEl.classList.toggle("fi-embed-cols-3", cols === 3);
    panelEl.classList.toggle("fi-embed-cols-4", cols === 4);
    panelEl.classList.toggle("fi-embed-wide", cols >= 2);
    panelEl.classList.toggle("fi-embed-narrow", width < 380);
  }
  function setChatHudWidth(value, persist) {
    const width = clampDockWidth(value);
    HUD_MODULES.dockWidth = width;
    const chatPanel = getChatPanel();
    if (chatPanel) chatPanel.style.setProperty("--fi-chat-hud-width", `${width}%`);
    const host = chatPanel?.querySelector(".fi-chat-hud-host");
    if (host) host.style.width = `${width}%`;
    if (host && panelEl) {
      const hostWidth = host.getBoundingClientRect().width
        || (chatPanel.getBoundingClientRect().width * width) / 100;
      applyEmbedColumns(hostWidth);
    }
    if (persist) persistHudModules();
  }
  function ensureChatResizer(host) {
    let handle = [...host.children].find((el) => el.classList?.contains("fi-chat-hud-resizer"));
    if (!handle) {
      handle = document.createElement("div");
      handle.className = "fi-chat-hud-resizer";
      handle.title = "拖动调整聊天栏 HUD 宽度";
      host.insertBefore(handle, host.firstChild);
    }
    if (handle.dataset.bound) return;
    handle.dataset.bound = "1";
    handle.addEventListener("pointerdown", (e) => {
      if (!HUD_MODULES.dockChat) return;
      const chatPanel = getChatPanel();
      if (!chatPanel) return;
      e.preventDefault();
      e.stopPropagation();
      try {
        handle.setPointerCapture(e.pointerId);
      } catch (_) {}
      document.body.classList.add("fi-chat-resizing");
      const onMove = (ev) => {
        const rect = chatPanel.getBoundingClientRect();
        if (!rect.width) return;
        const percent = ((rect.right - ev.clientX) / rect.width) * 100;
        setChatHudWidth(percent, false);
      };
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        window.removeEventListener("pointermove", onMove, true);
        window.removeEventListener("pointerup", finish, true);
        window.removeEventListener("pointercancel", finish, true);
        handle.removeEventListener("pointermove", onMove);
        handle.removeEventListener("pointerup", finish);
        handle.removeEventListener("pointercancel", finish);
        document.body.classList.remove("fi-chat-resizing");
        setChatHudWidth(HUD_MODULES.dockWidth, true);
        try {
          handle.releasePointerCapture(e.pointerId);
        } catch (_) {}
      };
      window.addEventListener("pointermove", onMove, true);
      window.addEventListener("pointerup", finish, true);
      window.addEventListener("pointercancel", finish, true);
      // pointer capture 下部分浏览器只把事件投递给 handle，这里再挂一份兜底
      handle.addEventListener("pointermove", onMove);
      handle.addEventListener("pointerup", finish);
      handle.addEventListener("pointercancel", finish);
    });
  }
  function ensureChatHost(chatPanel) {
    let host = [...chatPanel.children].find((el) => el.classList?.contains("fi-chat-hud-host"));
    if (!host) {
      host = document.createElement("div");
      host.className = "fi-chat-hud-host";
      chatPanel.appendChild(host);
    }
    ensureChatResizer(host);
    chatPanel.classList.add("fi-hud-split");
    return host;
  }
  function clearPanelInlinePosition() {
    if (!panelEl) return;
    ["left", "top", "right", "width", "height", "maxWidth", "maxHeight", "transform"].forEach((key) => {
      panelEl.style[key] = "";
    });
  }
  function detachChatHud() {
    const embedded = panelEl?.classList.contains("fi-embedded-chat");
    const inHost = panelEl?.parentElement?.classList?.contains("fi-chat-hud-host");
    if (embedded || inHost) {
      panelEl.classList.remove(
        "fi-embedded-chat", "fi-embed-wide", "fi-embed-narrow",
        "fi-embed-cols-2", "fi-embed-cols-3", "fi-embed-cols-4"
      );
      panelEl.style.removeProperty("--fi-embed-cols");
      panelEl.dataset.embedCols = "";
      if (panelEl.parentElement) document.body.appendChild(panelEl);
      clearPanelInlinePosition();
      applyPanelPos(loadPanelPos());
    }
    document.querySelectorAll(".fi-chat-hud-host").forEach((host) => host.remove());
    document.querySelectorAll(".chat-panel.fi-hud-split").forEach((panel) => {
      panel.classList.remove("fi-hud-split");
      panel.style.removeProperty("--fi-chat-hud-width");
    });
    disconnectChatDockObserver();
  }
  function applyChatDock() {
    if (!panelEl) return;
    if (!HUD_MODULES.dockChat) {
      detachChatHud();
      return;
    }
    const chatPanel = getChatPanel();
    if (!chatPanel) {
      // 聊天栏暂时不存在：先回到浮窗，聊天栏出现后自动再次嵌入
      detachChatHud();
      return;
    }
    const dockWidth = clampDockWidth(HUD_MODULES.dockWidth);
    chatPanel.style.setProperty("--fi-chat-hud-width", `${dockWidth}%`);
    ensureChatDockObserver(chatPanel);
    const host = ensureChatHost(chatPanel);
    host.style.width = `${dockWidth}%`;
    if (panelEl.parentElement !== host) host.appendChild(panelEl);
    panelEl.classList.add("fi-embedded-chat");
    clearPanelInlinePosition();
    const messages = chatPanel.querySelector(".chat-messages");
    if (!messages || chatPanel.classList.contains("is-collapsed")) {
      host.style.display = "none";
      return;
    }
    const chatRect = chatPanel.getBoundingClientRect();
    const messageRect = messages.getBoundingClientRect();
    if (!messageRect || messageRect.height < 80) {
      host.style.display = "none";
      return;
    }
    const inputRow = chatPanel.querySelector(".chat-input-row");
    const replyPreview = chatPanel.querySelector(".chat-reply-preview");
    const bottoms = [];
    const inputRect = inputRow?.getBoundingClientRect();
    if (inputRect && inputRect.height > 0) bottoms.push(inputRect.top);
    const replyRect = replyPreview?.getBoundingClientRect();
    if (replyRect && replyRect.height > 0) bottoms.push(replyRect.top);
    const bottomTop = bottoms.length ? Math.min(...bottoms) : chatRect.bottom;
    const top = Math.max(0, Math.round(messageRect.top - chatRect.top));
    const height = Math.max(40, Math.round(bottomTop - messageRect.top));
    host.style.display = "flex";
    host.style.top = `${top}px`;
    host.style.height = `${height}px`;
    host.style.bottom = "auto";
    const hostWidth = host.getBoundingClientRect().width || messageRect.width / 2;
    applyEmbedColumns(hostWidth);
  }
  function applyPanelPos(pos) {
    if (!panelEl) return;
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) {
      panelEl.style.left = "";
      panelEl.style.top = "";
      panelEl.style.right = "";
      return;
    }
    const w = panelEl.offsetWidth || 300;
    const h = panelEl.offsetHeight || 60;
    const x = Math.max(0, Math.min(window.innerWidth - Math.min(w, 60), pos.x));
    const y = Math.max(0, Math.min(window.innerHeight - Math.min(h, 30), pos.y));
    panelEl.style.left = x + "px";
    panelEl.style.top = y + "px";
    panelEl.style.right = "auto";
  }
  function bindPanelDrag() {
    const head = panelEl.querySelector(".fi-p-head");
    if (!head || head.dataset.dragBound) return;
    head.dataset.dragBound = "1";
    let dragging = false;
    let ox = 0;
    let oy = 0;
    head.addEventListener("pointerdown", (e) => {
      if (panelEl.classList.contains("fi-embedded-chat") || e.button !== 0 || e.target.closest("button")) return;
      const rect = panelEl.getBoundingClientRect();
      dragging = true;
      ox = e.clientX - rect.left;
      oy = e.clientY - rect.top;
      panelEl.classList.add("dragging");
      try {
        head.setPointerCapture(e.pointerId);
      } catch (_) {}
      e.preventDefault();
    });
    head.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const x = Math.max(0, Math.min(window.innerWidth - 60, e.clientX - ox));
      const y = Math.max(0, Math.min(window.innerHeight - 28, e.clientY - oy));
      panelEl.style.left = x + "px";
      panelEl.style.top = y + "px";
      panelEl.style.right = "auto";
    });
    const end = () => {
      if (!dragging) return;
      dragging = false;
      panelEl.classList.remove("dragging");
      const rect = panelEl.getBoundingClientRect();
      try {
        localStorage.setItem(PANEL_POS_KEY, JSON.stringify({ x: rect.left, y: rect.top }));
      } catch (_) {}
    };
    head.addEventListener("pointerup", end);
    head.addEventListener("pointercancel", end);
  }
  function applyPanelCollapsed() {
    if (!panelEl) return;
    const body = panelEl.querySelector(".fi-p-body");
    const btn = panelEl.querySelector(".fi-p-min");
    if (body) body.style.display = panelCollapsed ? "none" : "";
    if (btn) btn.textContent = panelCollapsed ? "＋" : "—";
  }
  function syncKeepAliveUi() {
    if (!panelEl) return;
    const btn = panelEl.querySelector(".fi-p-ka");
    if (!btn) return;
    btn.style.opacity = keepAlive.on ? "1" : ".45";
    btn.style.color = keepAlive.on ? "#7fd4a0" : "";
    btn.title = keepAlive.on
      ? "保持活跃：开（后台时对游戏保持可见，战斗照常结算，点击关闭）"
      : "保持活跃：关（后台时游戏暂停结算，点击开启）";
  }
  function syncPipBtn() {
    if (!panelEl) return;
    const btn = panelEl.querySelector(".fi-p-pip");
    if (!btn) return;
    const on = !!(pipVideo && document.pictureInPictureElement === pipVideo);
    btn.textContent = on ? "↩" : "📌";
    btn.style.opacity = on ? "1" : ".7";
  }
  function ensurePanel() {
    if (!HUD_MODULES.panel) return null;
    if (panelEl) {
      // 深度嵌入时聊天栏重绘可能把 host 一起移除；保留原面板，下一轮 applyChatDock 再挂回去
      if (!panelEl.isConnected && document.body) document.body.appendChild(panelEl);
      return panelEl;
    }
    if (!document.body) return null;
    injectPanelStyle();
    panelEl = document.createElement("div");
    panelEl.id = PANEL_ID;
    panelLastHtml = null;
    panelLastStatus = null;
    panelEl.innerHTML = `
      <div class="fi-p-inner">
        <div class="fi-p-head">
          <span class="fi-p-title">⚔ 战斗统计</span>
          <span class="fi-p-status"></span>
          <span class="fi-p-spacer"></span>
          <button type="button" class="fi-p-btn fi-p-history" title="战斗历史（默认保留 72 小时）">📜</button>
          <button type="button" class="fi-p-btn fi-p-pip" title="置顶小窗（无网址栏，浏览器最小化仍可见）">📌</button>
          <button type="button" class="fi-p-btn fi-p-ka" title="保持活跃">⚡</button>
          <button type="button" class="fi-p-btn fi-p-opt" title="显示选项（内容组合 / 贴片 / 伤害口径）">⚙</button>
          <button type="button" class="fi-p-btn fi-p-min" title="收起/展开">—</button>
          <button type="button" class="fi-p-btn fi-p-close" title="隐藏悬浮面板（在油猴菜单点“显示悬浮面板”恢复）">✕</button>
        </div>
        <div class="fi-p-options" data-fi-layout hidden></div>
        <div class="fi-p-body"></div>
      </div>`;
    document.body.appendChild(panelEl);
    try {
      const raw = localStorage.getItem(PANEL_POS_KEY);
      const pos = raw ? JSON.parse(raw) : null;
      if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
        applyPanelPos(pos);
      } else {
        // 与 FishIdle HUD 同屏时，默认停靠在它的下方，避免两个面板重叠
        const hudPanel = document.getElementById("fishidle-hud");
        if (hudPanel) {
          const rect = hudPanel.getBoundingClientRect();
          if (rect.height > 0) {
            const top = Math.min(Math.max(12, rect.bottom + 10), Math.max(12, window.innerHeight - 200));
            panelEl.style.top = top + "px";
            panelEl.style.right = "12px";
            panelEl.style.left = "";
          }
        }
      }
    } catch (_) {}
    panelCollapsed = (() => {
      try {
        return localStorage.getItem(PANEL_COLLAPSE_KEY) === "1";
      } catch (_) {
        return false;
      }
    })();
    panelEl.querySelector(".fi-p-min").addEventListener("click", () => {
      panelCollapsed = !panelCollapsed;
      try {
        localStorage.setItem(PANEL_COLLAPSE_KEY, panelCollapsed ? "1" : "0");
      } catch (_) {}
      applyPanelCollapsed();
    });
    panelEl.querySelector(".fi-p-history").addEventListener("click", openHistoryOverlay);
    panelEl.querySelector(".fi-p-pip").addEventListener("click", togglePanelPip);
    panelEl.querySelector(".fi-p-ka").addEventListener("click", () => setKeepAlive(!keepAlive.on));
    panelEl.querySelector(".fi-p-opt").addEventListener("click", () => {
      const host = panelEl.querySelector(".fi-p-options");
      if (!host) return;
      const show = host.hidden;
      host.hidden = !show;
      panelEl.querySelector(".fi-p-opt").style.opacity = show ? "1" : ".7";
      if (show) renderLayoutConfigs();
    });
    panelEl.querySelector(".fi-p-close").addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      setPanelModule("panel", false); // v5.2.0：只隐藏悬浮面板本身
    });
    bindPanelDrag();
    applyPanelCollapsed();
    applyChatDock();
    syncKeepAliveUi();
    syncPipBtn();
    return panelEl;
  }
  async function togglePanelPip() {
    if (document.pictureInPictureElement) {
      const ours = !!(pipVideo && document.pictureInPictureElement === pipVideo);
      try {
        await document.exitPictureInPicture();
      } catch (_) {}
      // 如果当前是别的窗口（例如 FishIdle HUD 的小窗），关掉后继续打开本面板的小窗
      if (ours) return;
    }
    try {
      pipLockedH = 0; // 新会话重新按当前内容适配
      pipCanvas = document.createElement("canvas");
      pipCanvas.width = PIP_W * PIP_SCALE;
      pipCanvas.height = PIP_MIN_H * PIP_SCALE;
      pipStream = pipCanvas.captureStream(2);
      pipCtx = pipCanvas.getContext("2d");
      pipVideo = document.createElement("video");
      pipVideo.muted = true;
      pipVideo.playsInline = true;
      pipVideo.autoplay = true;
      pipVideo.style.cssText = "position:fixed;left:-9999px;width:1px;height:1px;";
      pipVideo.srcObject = pipStream;
      pipVideo.addEventListener("leavepictureinpicture", cleanupPanelPip);
      document.body.appendChild(pipVideo);
      drawPanelPip(buildPanelModel());
      await pipVideo.play();
      await pipVideo.requestPictureInPicture();
      syncPipBtn();
    } catch (e) {
      cleanupPanelPip();
      pipError = { text: "置顶失败: " + (e?.message || e?.name || "不支持"), until: Date.now() + 5000 };
    }
  }
  function cleanupPanelPip() {
    if (pipStream) pipStream.getTracks().forEach((t) => t.stop());
    if (pipVideo) pipVideo.remove();
    pipVideo = null;
    pipCanvas = null;
    pipCtx = null;
    pipStream = null;
    pipLockedH = 0;
    syncPipBtn();
  }
  function drawPanelPip(m) {
    if (!pipCtx || !pipCanvas) return;
    const W = PIP_W;
    const PAD = 12;
    const LH = 20;
    const lines = [{ text: "⚔ 战斗统计" + (m.status ? `  ${m.status}` : ""), font: "600 13px system-ui", color: "#dfe6f0" }];
    if (m.alert) lines.push({ banner: alertText(m.alert) });
    if (m.rareAlert) lines.push({ banner: rareAlertText(m.rareAlert, 28), rare: true });
    if (m.watchAlert) lines.push({ banner: watchAlertText(m.watchAlert, 28), watch: true });
    if (m.bookAlert) lines.push({ banner: bookAlertText(m.bookAlert, 28), book: true });
    if (m.empty) lines.push({ text: m.empty, font: "12px system-ui", color: "rgba(223,230,240,.5)" });
    for (const s of m.sections) {
      lines.push({ text: s.title, font: "10px system-ui", color: "rgba(223,230,240,.45)", gap: 8 });
      if (s.table) {
        lines.push({ tableHead: true });
        const tableRows = Array.isArray(s.table.rows) ? s.table.rows : [];
        for (const row of tableRows) lines.push({ tableRow: row });
        continue;
      }
      // 命中率等自定义 HTML 分区没有 rows，画中画使用 pipRows 或跳过
      const sectionRows = Array.isArray(s.rows)
        ? s.rows
        : Array.isArray(s.pipRows)
          ? s.pipRows
          : [];
      for (const r of sectionRows) {
        if (r.sub) {
          lines.push({ text: r.sub, font: "10px system-ui", color: "rgba(223,230,240,.45)", gap: 4 });
          continue;
        }
        lines.push({
          text: String(r.label),
          value: String(r.value),
          font: "12px system-ui",
          color: r.stale ? "rgba(223,230,240,.5)" : "rgba(223,230,240,.8)",
          vcolor: r.accent ? r.accentColor || "#7fd4a0" : "#dfe6f0",
        });
      }
    }
    // v5.3.2：画中画高度只增不减。取消战斗后内容变短时不再缩小 canvas，
    // 避免 Chrome 对变小后的视频重新缩放，出现“画中画突然变大很多”。
    const naturalH = Math.min(680, 34 + lines.length * LH + PAD * 2 + 8);
    const H = Math.max(pipLockedH, naturalH, PIP_MIN_H);
    pipLockedH = H;
    if (pipCanvas.height < H * PIP_SCALE) pipCanvas.height = H * PIP_SCALE;
    const c = pipCtx;
    c.setTransform(PIP_SCALE, 0, 0, PIP_SCALE, 0, 0);
    c.fillStyle = "#10141c";
    c.fillRect(0, 0, W, H);
    let y = PAD + 4;
    for (const l of lines) {
      if (l.gap) y += l.gap;
      if (l.tableHead) {
        const right = W - PAD;
        c.font = "9px system-ui";
        c.fillStyle = "rgba(223,230,240,.45)";
        c.textBaseline = "middle";
        c.textAlign = "left";
        c.fillText("玩家", PAD, y + LH / 2);
        c.textAlign = "right";
        ["总伤", "秒伤", "承伤", "回复", "死亡"].forEach((label, i) =>
          c.fillText(label, right - (4 - i) * 38, y + LH / 2)
        );
        c.textAlign = "left";
        y += LH;
        continue;
      }
      if (l.tableRow) {
        const r = l.tableRow;
        const right = W - PAD;
        c.font = "11px system-ui";
        c.textBaseline = "middle";
        c.textAlign = "left";
        c.fillStyle = r.self ? "#7fd4a0" : "#dfe6f0";
        c.fillText(String(r.name), PAD, y + LH / 2, 150);
        c.textAlign = "right";
        c.fillStyle = r.self ? "#7fd4a0" : "rgba(223,230,240,.8)";
        c.fillText(String(r.total), right - 4 * 38, y + LH / 2);
        c.fillText(String(r.dps), right - 3 * 38, y + LH / 2);
        c.fillText(String(r.taken), right - 2 * 38, y + LH / 2);
        c.fillText(String(r.heal), right - 1 * 38, y + LH / 2);
        c.fillStyle = "#fda4af";
        c.fillText(String(r.deaths), right, y + LH / 2);
        c.textAlign = "left";
        y += LH;
        continue;
      }
      if (l.banner) {
        c.fillStyle = l.rare ? "#6d28d9" : l.watch ? "#155e75" : l.book ? "#92400e" : "#b91c1c";
        c.fillRect(PAD - 4, y, W - (PAD - 4) * 2, LH);
        c.fillStyle = "#fff";
        c.font = "700 12px system-ui";
        c.textBaseline = "middle";
        const tw = Math.min(c.measureText(l.banner).width, W - PAD * 2);
        c.fillText(l.banner, (W - tw) / 2, y + LH / 2, W - PAD * 2);
        y += LH;
        continue;
      }
      c.font = l.font;
      c.fillStyle = l.color;
      c.textBaseline = "middle";
      c.fillText(l.text, PAD, y + LH / 2);
      if (l.value) {
        c.fillStyle = l.vcolor;
        const labelW = c.measureText(l.text).width;
        const avail = Math.max(40, W - PAD * 2 - labelW - 10);
        const vw = Math.min(c.measureText(l.value).width, avail);
        c.fillText(l.value, W - PAD - vw, y + LH / 2, avail);
      }
      y += LH;
    }
  }
  function renderPanelPip(m) {
    if (!pipCtx || !pipVideo || document.pictureInPictureElement !== pipVideo) return;
    drawPanelPip(m);
  }
  function renderCombatPanel(m) {
    if (!HUD_MODULES.panel) {
      removePanel();
      return;
    }
    m = m || buildPanelModel();
    const el = ensurePanel();
    if (!el) return;
    const statusEl = el.querySelector(".fi-p-status");
    if (statusEl && m.status !== panelLastStatus) {
      statusEl.textContent = m.status;
      panelLastStatus = m.status;
    }
    const banner = m.alert ? `<div class="fi-p-alert">${escHtml(alertText(m.alert))}</div>` : "";
    const bookBanner = m.bookAlert
      ? `<div class="fi-p-alert fi-p-alert--book">${escHtml(bookAlertText(m.bookAlert))}</div>`
      : "";
    const rareBanner = m.rareAlert
      ? `<div class="fi-p-alert fi-p-alert--rare">${escHtml(rareAlertText(m.rareAlert))}</div>`
      : "";
    const watchBanner = m.watchAlert
      ? `<div class="fi-p-alert fi-p-alert--watch">${escHtml(watchAlertText(m.watchAlert))}</div>`
      : "";
    const html = banner + rareBanner + watchBanner + bookBanner + (m.empty
      ? `<div class="fi-p-empty">${escHtml(m.empty)}</div>`
      : m.sections.map(panelSection).join(""));
    const body = el.querySelector(".fi-p-body");
    if (body && html !== panelLastHtml) {
      const scrollTop = body.scrollTop; // 内容每 700ms 刷新时保留滚动位置
      body.innerHTML = html;
      body.scrollTop = scrollTop;
      panelLastHtml = html;
    }
    applyPanelCollapsed();
    syncKeepAliveUi();
    syncPipBtn();
    renderPanelPip(m);
  }
  function updateCombatPanel() {
    if (!document.body) return;
    // 保持活跃：顺便清理后台堆积的战斗特效（与 FishIdle HUD 相同的处理）
    if (keepAlive.on && document.hidden) {
      try {
        getPiniaStore("combatVfx")?.prune?.();
      } catch (_) {}
    }
    if (!HUD_MODULES.panel && !HUD_MODULES.deathAlert && !HUD_MODULES.bookAlert && !HUD_MODULES.rareAlert && !HUD_MODULES.watchAlert) {
      if (panelEl) removePanel();
      return;
    }
    const hasData = state.combat.active || state.hubFrameAt || state.authFailAt ||
      (state.combat.startedAt && state.combat.endedAt);
    if (!hasData) {
      if (!HUD_MODULES.panel && panelEl) removePanel();
      return;
    }
    const m = buildPanelModel();
    applyPanelTitle(m.alert, m.bookAlert, m.rareAlert, m.watchAlert, Date.now());
    if (!HUD_MODULES.panel) {
      if (panelEl) removePanel();
      return;
    }
    renderCombatPanel(m);
  }
  function removePanel() {
    if (pipVideo && document.pictureInPictureElement === pipVideo) {
      try {
        document.exitPictureInPicture().catch(() => {});
      } catch (_) {}
    }
    if (panelEl) panelEl.remove();
    panelEl = null;
    panelLastHtml = null;
    panelLastStatus = null;
    document.querySelectorAll(".fi-chat-hud-host").forEach((host) => host.remove());
    document.querySelectorAll(".chat-panel.fi-hud-split").forEach((panel) => panel.classList.remove("fi-hud-split"));
  }
  function hideLegacyHud() {
    const hud = document.getElementById("fi-combat-hud");
    if (hud) hud.style.display = "none";
  }
  // ---- v5.3.0：悬浮面板的 ⚙ 选项（内容组合 + 附加贴片），菜单不再管这些 ----
  function syncModuleCheckboxes() {
    document.querySelectorAll("input[data-fi-module]").forEach((cb) => {
      const key = cb.dataset.fiModule;
      if (key && key in HUD_MODULES) cb.checked = !!HUD_MODULES[key];
    });
  }
  function injectHistoryStyle() {
    if (document.getElementById("fi-history-style")) return;
    const css = document.createElement("style");
    css.id = "fi-history-style";
    css.textContent = `
      #fi-combat-history-overlay {
        position: fixed; inset: 0; z-index: 2147483002;
        display: flex; align-items: center; justify-content: center;
        font: 12px/1.55 system-ui, sans-serif; color: #dfe6f0;
      }
      #fi-combat-history-overlay .fi-hist-backdrop {
        position: absolute; inset: 0; background: rgba(0, 0, 0, .62);
      }
      #fi-combat-history-overlay .fi-hist-dialog {
        position: relative; width: min(920px, 94vw); max-height: 86vh;
        display: flex; flex-direction: column; border-radius: 12px;
        background: #10141c; border: 1px solid rgba(120, 160, 255, .28);
        box-shadow: 0 18px 60px rgba(0, 0, 0, .6); overflow: hidden;
      }
      #fi-combat-history-overlay .fi-hist-head {
        display: flex; align-items: center; gap: 8px; padding: 10px 14px;
        border-bottom: 1px solid rgba(120, 160, 255, .18); flex: 0 0 auto;
      }
      #fi-combat-history-overlay .fi-hist-title { font-weight: 700; font-size: 14px; }
      #fi-combat-history-overlay .fi-hist-meta { opacity: .55; font-size: 11px; }
      #fi-combat-history-overlay .fi-hist-actions { margin-left: auto; display: flex; gap: 6px; }
      #fi-combat-history-overlay button {
        all: unset; cursor: pointer; padding: 3px 9px; border-radius: 6px;
        background: #1e293b; border: 1px solid #475569; color: #e2e8f0; font-size: 11px;
      }
      #fi-combat-history-overlay button:hover { background: #334155; }
      #fi-combat-history-overlay .fi-hist-list {
        padding: 8px 12px 14px; overflow: auto; min-height: 0;
        touch-action: pan-y; overscroll-behavior: contain;
      }
      #fi-combat-history-overlay .fi-hist-item {
        border: 1px solid rgba(255,255,255,.07); border-radius: 8px;
        margin-bottom: 6px; background: rgba(255,255,255,.02);
      }
      #fi-combat-history-overlay summary {
        cursor: pointer; padding: 7px 10px; font-weight: 600;
        list-style: none; display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap;
      }
      #fi-combat-history-overlay summary::-webkit-details-marker { display: none; }
      #fi-combat-history-overlay .fi-hist-check {
        flex: 0 0 auto;
        margin: 0 2px 0 0;
        accent-color: #60a5fa;
      }
      #fi-combat-history-overlay .fi-hist-selectall {
        display: flex;
        align-items: center;
        gap: 3px;
        font-size: 10px;
        opacity: .7;
        cursor: pointer;
        white-space: nowrap;
      }
      #fi-combat-history-overlay .fi-hist-selectall input { margin: 0; accent-color: #60a5fa; }
      #fi-combat-history-overlay .fi-hist-actions button:disabled {
        opacity: .35;
        cursor: not-allowed;
      }
      #fi-combat-history-overlay [hidden] { display: none !important; }
      #fi-combat-history-overlay .fi-hist-zone { color: #93c5fd; }
      #fi-combat-history-overlay .fi-hist-reason { color: #e8b45a; font-size: 11px; }
      #fi-combat-history-overlay .fi-hist-nums { color: rgba(223,230,240,.65); font-size: 11px; }
      #fi-combat-history-overlay .fi-hist-del {
        all: unset;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 20px;
        height: 20px;
        margin-left: auto;
        border-radius: 4px;
        color: rgba(253, 164, 175, .65);
        font-size: 12px;
        line-height: 1;
        opacity: .55;
        transition: opacity .12s, background .12s, color .12s;
      }
      #fi-combat-history-overlay .fi-hist-item:hover .fi-hist-del,
      #fi-combat-history-overlay .fi-hist-item--selected .fi-hist-del,
      #fi-combat-history-overlay .fi-hist-del:focus-visible { opacity: 1; }
      #fi-combat-history-overlay .fi-hist-del:hover {
        color: #fecdd3;
        background: rgba(127, 29, 29, .45);
      }
      #fi-combat-history-overlay .fi-hist-item--selected {
        background: rgba(96, 165, 250, .1);
        border-color: rgba(96, 165, 250, .5);
        box-shadow: inset 2px 0 0 #60a5fa;
      }
      #fi-combat-history-overlay .fi-hist-item--selected summary {
        color: #dbeafe;
      }
      #fi-combat-history-overlay .fi-hist-body { padding: 0 10px 10px; }
      #fi-combat-history-overlay .fi-hist-kv {
        display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
        gap: 4px 10px; margin: 4px 0 8px;
      }
      #fi-combat-history-overlay .fi-hist-kv span { opacity: .65; }
      #fi-combat-history-overlay .fi-hist-xp {
        display: grid;
        gap: 2px;
        margin: 2px 0 8px;
      }
      #fi-combat-history-overlay .fi-hist-xp-title {
        font-size: 9px;
        letter-spacing: .8px;
        opacity: .5;
        margin-bottom: 1px;
      }
      #fi-combat-history-overlay .fi-hist-xp-row {
        display: grid;
        grid-template-columns: minmax(70px, 1.4fr) repeat(2, minmax(0, 1fr));
        gap: 6px;
        font-size: 10px;
        font-variant-numeric: tabular-nums;
      }
      #fi-combat-history-overlay .fi-hist-xp-row.head {
        opacity: .45;
        font-size: 9px;
      }
      #fi-combat-history-overlay .fi-hist-xp-row span:not(:first-child) {
        text-align: right;
      }
      #fi-combat-history-overlay .fi-hist-team { display: grid; gap: 3px; margin-bottom: 8px; }
      #fi-combat-history-overlay .fi-hist-team-row {
        display: grid; grid-template-columns: minmax(70px, 1.4fr) repeat(3, minmax(0, 1fr));
        gap: 6px; font-variant-numeric: tabular-nums; font-size: 11px;
      }
      #fi-combat-history-overlay .fi-hist-team-row.head { opacity: .45; }
      #fi-combat-history-overlay .fi-hist-drop {
        padding: 3px 0; border-top: 1px solid rgba(255,255,255,.05);
        display: flex; gap: 7px; align-items: baseline; flex-wrap: wrap;
      }
      #fi-combat-history-overlay .fi-hist-offset { color: rgba(223,230,240,.45); font-variant-numeric: tabular-nums; }
      #fi-combat-history-overlay .fi-hist-drop.watch { color: #67e8f9; }
      #fi-combat-history-overlay .fi-hist-empty { opacity: .45; padding: 4px 0; }
      #fi-combat-history-overlay .fi-hist-foot { opacity: .45; font-size: 10px; margin-top: 5px; }
      #fi-combat-panel .fi-watch-row { display: flex; gap: 5px; margin-bottom: 5px; }
      #fi-combat-panel .fi-watch-row input {
        all: unset; box-sizing: border-box; flex: 1; min-width: 0;
        padding: 3px 7px; border-radius: 6px; background: rgba(255,255,255,.06);
        color: #dfe6f0; border: 1px solid rgba(255,255,255,.12); font-size: 11px;
      }
      #fi-combat-panel .fi-watch-row input::placeholder { color: rgba(223,230,240,.35); }
      #fi-combat-panel .fi-watch-row select {
        all: unset; box-sizing: border-box; padding: 2px 6px; border-radius: 6px;
        background: rgba(255,255,255,.06); color: #dfe6f0;
        border: 1px solid rgba(255,255,255,.12); font-size: 11px; cursor: pointer;
      }
      #fi-combat-panel .fi-watch-row button {
        all: unset; cursor: pointer; padding: 2px 8px; border-radius: 6px;
        background: #1e293b; border: 1px solid #475569; color: #e2e8f0; font-size: 11px;
      }
      #fi-combat-panel .fi-watch-chips { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 4px; }
      #fi-combat-panel .fi-watch-chip {
        display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px;
        border-radius: 999px; background: rgba(34,211,238,.12); color: #67e8f9;
        border: 1px solid rgba(34,211,238,.35); font-size: 10px;
      }
      #fi-combat-panel .fi-watch-chip button {
        all: unset; cursor: pointer; color: #a5f3fc; font-weight: 700;
      }
      #fi-combat-panel .fi-watch-status { font-size: 10px; opacity: .55; min-height: 1em; }
      #fi-combat-panel .fi-hist-open-btn { margin-top: 4px; }
      @media (max-width: 640px) {
        #fi-combat-history-overlay .fi-hist-dialog { width: 96vw; max-height: 90vh; }
        #fi-combat-history-overlay .fi-hist-kv { grid-template-columns: 1fr 1fr; }
      }
    `;
    (document.head || document.documentElement).appendChild(css);
  }
  function historyDropHtml(d) {
    const icon = d.kind === "book" ? "📖" : d.kind === "rare" ? "✦" : "★";
    const owner = d.self === false ? `${d.ownerName || "队友"} · ` : "";
    const cls = d.watch ? "fi-hist-drop watch" : "fi-hist-drop";
    return `<div class="${cls}">
      <span class="fi-hist-offset">+${escHtml(fmtSpan(Number(d.offsetSec) || 0))}</span>
      <span>${icon} ${escHtml(owner)}${escHtml(d.name)} ×${d.qty}</span>
      <span class="fi-hist-offset">${escHtml(fmtHistoryTimeSec(d.at))}</span>
    </div>`;
  }
  function historyRecordHtml(rec) {
    const c = recordDropCounts(rec);
    const self = rec.fighters.find((f) => f.self);
    const team = rec.fighters
      .map(
        (f) =>
          `<div class="fi-hist-team-row"><span>${escHtml(f.name)}</span><span>${fmtGold(f.dealt || 0)}</span><span>${fmtRate(f.dps || 0)}</span><span>${f.deaths || 0}</span></div>`
      )
      .join("");
    const xpPerHour = Number(rec.xpPerHour) || (rec.durationSec > 0 ? (rec.xp || 0) / rec.durationSec * 3600 : 0);
    const goldPerHour = Number(rec.goldPerHour) || (rec.durationSec > 0 ? (rec.gold || 0) / rec.durationSec * 3600 : 0);
    const xpItems = (rec.xpBreakdown || []).slice().sort((a, b) => (b.xp || 0) - (a.xp || 0));
    const xpRows = xpItems.map((item) => {
      return `<div class="fi-hist-xp-row" title="${escHtml(item.name || item.type)}">
        <span>${escHtml(item.name || item.type)}${item.level != null ? ` Lv.${item.level}` : ""}</span>
        <span>${escHtml(fmtGold(item.xp || 0))}</span>
        <span>${escHtml(fmtGold(item.perHour || 0))}/时</span>
      </div>`;
    }).join("");
    const xpHtml = xpRows
      ? `<div class="fi-hist-xp">
          <div class="fi-hist-xp-title">经验明细</div>
          <div class="fi-hist-xp-row head"><span>经验项</span><span>经验</span><span>经验/时</span></div>
          ${xpRows}
        </div>`
      : "";
    const drops = (rec.drops || []).slice().sort((a, b) => a.at - b.at);
    const dropsHtml = drops.length
      ? drops.map(historyDropHtml).join("")
      : `<div class="fi-hist-empty">无技能书 / 超稀有 / 关注掉落</div>`;
    const flags = [
      c.book ? `📖 ${c.book}` : "",
      c.rare ? `✦ ${c.rare}` : "",
      c.watch ? `★ ${c.watch}` : "",
    ].filter(Boolean).join(" · ");
    const recordId = historyRecordId(rec);
    const checked = historySelection.has(recordId);
    return `<details class="fi-hist-item${checked ? " fi-hist-item--selected" : ""}">
      <summary>
        <input type="checkbox" class="fi-hist-check" data-fi-history-select="${escHtml(recordId)}" aria-label="选择这条记录"${checked ? " checked" : ""}>
        <span>${escHtml(fmtHistoryTimeSec(rec.endedAt))}</span>
        <span class="fi-hist-zone">${escHtml(rec.zoneName || "未知区域")}</span>
        <span class="fi-hist-nums">${escHtml(fmtSpan(rec.durationSec))} · ${escHtml(rec.reason)}${flags ? ` · ${escHtml(flags)}` : ""}</span>
        <button type="button" class="fi-hist-del" data-fi-history-delete="${escHtml(recordId)}" title="删除这条记录" aria-label="删除这条记录">🗑</button>
      </summary>
      <div class="fi-hist-body">
        <div class="fi-hist-kv">
          <div><span>总伤</span> ${escHtml(fmtGold(self?.dealt || 0))}（${escHtml(fmtRate(rec.durationSec > 0 ? (self?.dealt || 0) / rec.durationSec : 0))}/秒）</div>
          <div><span>本场金币</span> ${escHtml(fmtGold(rec.gold || 0))}（分均 ${escHtml(fmtGold(rec.durationSec > 0 ? (rec.gold || 0) / rec.durationSec * 60 : 0))}）</div>
          <div><span>经验</span> ${escHtml(fmtGold(rec.xp || 0))}</div>
          <div><span>经验/时</span> ${escHtml(fmtGold(xpPerHour))}</div>
          <div><span>金币/时</span> ${escHtml(fmtGold(goldPerHour))}</div>
          <div><span>击杀</span> ${rec.kills || 0}</div>
        </div>
        ${xpHtml}
        <div class="fi-hist-team">
          <div class="fi-hist-team-row head"><span>玩家</span><span>总伤</span><span>秒伤</span><span>死亡</span></div>
          ${team}
        </div>
        ${dropsHtml}
        ${rec.dropsTruncated ? `<div class="fi-hist-foot">掉落过多，仅保留最近 ${HISTORY_MAX_DROPS} 条</div>` : ""}
      </div>
    </details>`;
  }
  function renderHistoryOverlay() {
    const overlay = document.getElementById("fi-combat-history-overlay");
    if (!overlay) return;
    const list = overlay.querySelector(".fi-hist-list");
    if (!list) return;
    const allRecords = historyRecordsNewest();
    const records = allRecords.slice(0, historyRenderLimit);
    historyVisibleIds = records.map(historyRecordId);
    const visibleSet = new Set(historyVisibleIds);
    historySelection.forEach((id) => {
      if (!visibleSet.has(id)) historySelection.delete(id);
    });
    const scrollTop = list.scrollTop;
    list.innerHTML = records.length
      ? records.map(historyRecordHtml).join("")
      : `<div class="fi-hist-empty">暂无战斗记录。结束一场战斗后会自动保存。</div>`;
    list.scrollTop = scrollTop;
    const meta = overlay.querySelector(".fi-hist-meta");
    if (meta) {
      meta.textContent = `已显示 ${records.length}/${allRecords.length} 场 · 保留 ${historyState.retentionHours}h`;
    }
    const more = overlay.querySelector("[data-fi-history-more]");
    if (more) {
      const remaining = allRecords.length - records.length;
      more.hidden = remaining <= 0;
      more.style.display = remaining > 0 ? "" : "none";
      more.textContent = remaining > 0 ? `加载更多 (${remaining})` : "加载更多";
    }
    syncHistorySelectionUi();
  }
  function syncHistorySelectionUi() {
    const overlay = document.getElementById("fi-combat-history-overlay");
    if (!overlay) return;
    const selected = historyVisibleIds.filter((id) => historySelection.has(id)).length;
    const total = historyVisibleIds.length;
    const selectAll = overlay.querySelector("[data-fi-history-select-all]");
    if (selectAll) {
      selectAll.checked = total > 0 && selected === total;
      selectAll.indeterminate = selected > 0 && selected < total;
      selectAll.disabled = total === 0;
    }
    const btn = overlay.querySelector("[data-fi-history-delete-selected]");
    if (btn) {
      btn.disabled = selected === 0;
      btn.textContent = selected > 0 ? `删除选中 (${selected})` : "删除选中";
    }
  }
  function setHistorySelection(id, checked) {
    const key = String(id || "");
    if (!key) return;
    if (checked) historySelection.add(key);
    else historySelection.delete(key);
    document.querySelectorAll("[data-fi-history-select]").forEach((cb) => {
      if (String(cb.dataset.fiHistorySelect || "") !== key) return;
      cb.checked = checked;
      cb.closest(".fi-hist-item")?.classList.toggle("fi-hist-item--selected", checked);
    });
    syncHistorySelectionUi();
  }
  function setHistorySelectionAll(checked) {
    historyVisibleIds.forEach((id) => {
      if (checked) historySelection.add(id);
      else historySelection.delete(id);
    });
    document.querySelectorAll("[data-fi-history-select]").forEach((cb) => {
      const selected = historySelection.has(String(cb.dataset.fiHistorySelect || ""));
      cb.checked = selected;
      cb.closest(".fi-hist-item")?.classList.toggle("fi-hist-item--selected", selected);
    });
    syncHistorySelectionUi();
  }
  function openHistoryOverlay() {
    injectHistoryStyle();
    historyRenderLimit = HISTORY_PAGE_SIZE;
    let overlay = document.getElementById("fi-combat-history-overlay");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "fi-combat-history-overlay";
      overlay.innerHTML = `
        <div class="fi-hist-backdrop" data-fi-history-close></div>
        <div class="fi-hist-dialog">
          <div class="fi-hist-head">
            <span class="fi-hist-title">📜 战斗历史</span>
            <span class="fi-hist-meta"></span>
            <span class="fi-hist-actions">
              <label class="fi-hist-selectall"><input type="checkbox" data-fi-history-select-all>全选</label>
              <button type="button" data-fi-history-more hidden>加载更多</button>
              <button type="button" data-fi-history-delete-selected disabled>删除选中</button>
              <button type="button" data-fi-history-clear>清空历史</button>
              <button type="button" data-fi-history-close>关闭</button>
            </span>
          </div>
          <div class="fi-hist-list"></div>
        </div>`;
      document.body.appendChild(overlay);
    }
    renderHistoryOverlay();
  }
  function closeHistoryOverlay() {
    document.getElementById("fi-combat-history-overlay")?.remove();
    historySelection.clear();
    historyVisibleIds = [];
    historyRenderLimit = HISTORY_PAGE_SIZE;
  }
  function deleteHistoryRecord(id) {
    const target = String(id ?? "");
    const index = historyState.records.findIndex((rec) => historyRecordId(rec) === target);
    if (index < 0) return;
    if (typeof confirm === "function" && !confirm("删除这条战斗记录？")) return;
    historyState.records.splice(index, 1);
    invalidateHistorySort();
    historySelection.delete(target);
    saveHistory();
    refreshHistoryUi();
    renderHistoryOverlay();
  }
  function deleteSelectedHistory() {
    if (!historySelection.size) return;
    if (typeof confirm === "function" && !confirm(`删除选中的 ${historySelection.size} 条战斗记录？`)) return;
    const selected = new Set(historySelection);
    historyState.records = historyState.records.filter((rec) => !selected.has(historyRecordId(rec)));
    invalidateHistorySort();
    historySelection.clear();
    saveHistory();
    refreshHistoryUi();
    renderHistoryOverlay();
  }
  function clearHistory() {
    if (!historyState.records.length) return;
    if (typeof confirm === "function" && !confirm("确定清空全部战斗历史？")) return;
    historyState.records = [];
    invalidateHistorySort();
    historySelection.clear();
    saveHistory();
    refreshHistoryUi();
    renderHistoryOverlay();
  }
  function resolveWatchItems() {
    if (!itemCatalog.size || !historyState.watch.length) return false;
    let changed = false;
    historyState.watch.forEach((w) => {
      const info =
        (w.itemId != null && itemCatalog.get(Number(w.itemId))) ||
        [...itemCatalog.values()].find((it) => it.name === w.name);
      if (!info) return;
      if (w.itemId == null && info.itemId != null) {
        w.itemId = Number(info.itemId);
        changed = true;
      }
      if (info.name && w.name !== info.name) {
        w.name = info.name;
        changed = true;
      }
    });
    if (changed) saveHistory();
    return changed;
  }
  function watchListHtml() {
    const chips = historyState.watch
      .map(
        (w, i) =>
          `<span class="fi-watch-chip">${escHtml(w.name || `#${w.itemId}`)}<button type="button" data-fi-watch-remove="${i}" title="移除关注">×</button></span>`
      )
      .join("");
    const options = [...itemCatalog.values()]
      .slice(0, 900)
      .map((it) => `<option value="${escHtml(it.name)}"></option>`)
      .join("");
    return `<div class="fi-cfg-head">战斗历史 <span>默认保留 72 小时，结束一场战斗后自动记录</span></div>
      <div class="fi-watch-row">
        <select data-fi-retention title="战斗历史保留时长">
          ${HISTORY_RETENTION_OPTIONS.map((h) => `<option value="${h}"${historyState.retentionHours === h ? " selected" : ""}>${h < 168 ? h + "h" : h / 24 + "天"}</option>`).join("")}
        </select>
        <button type="button" data-fi-history-open>查看全部</button>
      </div>
      <div class="fi-cfg-head">重点关注物品 <span>物品名或 ID，掉落后会提示并记入历史</span></div>
      <div class="fi-watch-row">
        <input type="text" data-fi-watch-input list="fi-watch-datalist" placeholder="如 王座碎冕 / 125">
        <button type="button" data-fi-watch-add>添加</button>
      </div>
      <datalist id="fi-watch-datalist">${options}</datalist>
      <div class="fi-watch-chips">${chips || `<span class="fi-watch-status">暂未关注物品</span>`}</div>
      <div class="fi-watch-status" data-fi-watch-status></div>`;
  }
  function setWatchStatus(text) {
    document.querySelectorAll("[data-fi-watch-status]").forEach((el) => {
      el.textContent = text || "";
    });
  }
  function addWatchItem(raw) {
    const text = String(raw || "").trim();
    if (!text) return;
    let itemId = null;
    let name = text;
    if (/^\d+$/.test(text)) {
      itemId = Number(text);
      name = itemCatalog.get(itemId)?.name || `#${itemId}`;
    } else {
      const info = [...itemCatalog.values()].find(
        (it) => it.name === text || shortBookName(it.name) === text
      );
      if (info) {
        itemId = Number(info.itemId);
        name = info.name;
      } else {
        setWatchStatus("未找到该物品，请用目录中的名称或 itemId");
        return;
      }
    }
    if (historyState.watch.some((w) => (itemId != null && w.itemId === itemId) || w.name === name)) {
      setWatchStatus("已经在关注列表中");
      return;
    }
    historyState.watch.push({ itemId, name });
    if (historyState.watch.length > 50) historyState.watch.length = 50;
    saveHistory();
    renderLayoutConfigs();
    setWatchStatus(`已关注：${name}`);
    refreshHistoryUi();
  }
  function removeWatchItem(index) {
    const i = Number(index);
    if (!Number.isInteger(i) || i < 0 || i >= historyState.watch.length) return;
    historyState.watch.splice(i, 1);
    saveHistory();
    renderLayoutConfigs();
    refreshHistoryUi();
  }
  function setHistoryRetention(hours) {
    const h = Number(hours);
    if (!HISTORY_RETENTION_OPTIONS.includes(h)) return;
    historyState.retentionHours = h;
    pruneHistory(Date.now(), false);
    saveHistory();
    renderLayoutConfigs();
    refreshHistoryUi();
  }
  function layoutConfigHtml() {
    const chips = Object.entries(LAYOUT_PRESETS)
      .map(([key, p]) =>
        `<button type="button" class="fi-cfg-chip${hudLayout.preset === key ? " active" : ""}" data-fi-preset="${key}">${p.label}</button>`)
      .join("");
    const groups = HUD_GROUPS.map(
      (g) =>
        `<label class="fi-cfg-group" title="${g.desc}"><input type="checkbox" data-fi-group="${g.key}"${hudLayout.groups[g.key] ? " checked" : ""}><span>${g.label}</span></label>`
    ).join("");
    const extras = EXTRA_TOGGLES.map(
      (t) =>
        `<label class="fi-cfg-group" title="${t.desc}"><input type="checkbox" data-fi-module="${t.key}"${HUD_MODULES[t.key] ? " checked" : ""}><span>${t.label}</span></label>`
    ).join("");
    return `<div class="fi-cfg-head">悬浮面板内容 <span>组合可一键切换，也可单独勾选</span></div>
      <div class="fi-cfg-chips">${chips}</div>
      <div class="fi-cfg-groups">${groups}</div>
      <div class="fi-cfg-head">附加显示</div>
      <div class="fi-cfg-groups fi-cfg-groups--extras">${extras}</div>
      ${watchListHtml()}
      <div class="fi-cfg-foot">
        <label title="关闭时与游戏内战斗统计一致（有效伤害，不含溢出）"><input type="checkbox" data-fi-raw${hudLayout.rawDamage ? " checked" : ""}> 伤害含溢出</label>
        <button type="button" class="fi-cfg-btn" data-fi-reset>重置统计</button>
      </div>`;
  }
  function renderLayoutConfigs() {
    injectPanelStyle();
    injectHistoryStyle();
    const html = layoutConfigHtml();
    document.querySelectorAll("[data-fi-layout]").forEach((el) => {
      const scrollTop = el.scrollTop;
      el.innerHTML = html;
      el.scrollTop = scrollTop;
    });
    syncModuleCheckboxes();
  }
  function refreshPanelNow() {
    if (HUD_MODULES.panel || HUD_MODULES.deathAlert || HUD_MODULES.bookAlert || HUD_MODULES.rareAlert || HUD_MODULES.watchAlert) updateCombatPanel();
  }
  function setLayoutPreset(name) {
    if (!LAYOUT_PRESETS[name]) return;
    if (name !== "custom") {
      const gs = LAYOUT_PRESETS[name].groups || [];
      for (const g of HUD_GROUPS) hudLayout.groups[g.key] = gs.includes(g.key);
    }
    hudLayout.preset = name;
    persistLayout();
    renderLayoutConfigs();
    refreshPanelNow();
  }
  function setLayoutGroup(key, on) {
    if (!(key in hudLayout.groups)) return;
    hudLayout.groups[key] = !!on;
    hudLayout.preset = "custom";
    persistLayout();
    renderLayoutConfigs();
    refreshPanelNow();
  }
  function setLayoutRaw(on) {
    hudLayout.rawDamage = !!on;
    persistLayout();
    renderLayoutConfigs();
    refreshPanelNow();
  }
  document.addEventListener(
    "click",
    (e) => {
      const preset = e.target.closest?.("[data-fi-preset]");
      if (preset) {
        e.preventDefault();
        e.stopPropagation();
        setLayoutPreset(preset.dataset.fiPreset);
        return;
      }
      const reset = e.target.closest?.("[data-fi-reset]");
      if (reset) {
        e.preventDefault();
        e.stopPropagation();
        resetCombatMeter();
        return;
      }
      const openHistory = e.target.closest?.("[data-fi-history-open]");
      if (openHistory) {
        e.preventDefault();
        e.stopPropagation();
        openHistoryOverlay();
        return;
      }
      const closeHistory = e.target.closest?.("[data-fi-history-close]");
      if (closeHistory) {
        e.preventDefault();
        e.stopPropagation();
        closeHistoryOverlay();
        return;
      }
      const historyCheck = e.target.closest?.("[data-fi-history-select]");
      if (historyCheck) {
        // 阻止 summary 展开；等原生 click 默认动作结束后再写 checked，
        // 避免部分浏览器在 preventDefault 后把刚写上的勾选状态回滚。
        e.preventDefault();
        e.stopPropagation();
        const key = String(historyCheck.dataset.fiHistorySelect || "");
        setTimeout(() => {
          if (!historyCheck.isConnected) return;
          const next = !historySelection.has(key);
          historyCheck.checked = next;
          setHistorySelection(key, next);
        }, 0);
        return;
      }
      const historyMore = e.target.closest?.("[data-fi-history-more]");
      if (historyMore) {
        e.preventDefault();
        e.stopPropagation();
        historyRenderLimit += HISTORY_PAGE_SIZE;
        renderHistoryOverlay();
        return;
      }
      const deleteSelectedBtn = e.target.closest?.("[data-fi-history-delete-selected]");
      if (deleteSelectedBtn) {
        e.preventDefault();
        e.stopPropagation();
        deleteSelectedHistory();
        return;
      }
      const deleteHistoryBtn = e.target.closest?.("[data-fi-history-delete]");
      if (deleteHistoryBtn) {
        e.preventDefault();
        e.stopPropagation();
        deleteHistoryRecord(deleteHistoryBtn.dataset.fiHistoryDelete);
        return;
      }
      const clearHistoryBtn = e.target.closest?.("[data-fi-history-clear]");
      if (clearHistoryBtn) {
        e.preventDefault();
        e.stopPropagation();
        clearHistory();
        return;
      }
      const watchRemove = e.target.closest?.("[data-fi-watch-remove]");
      if (watchRemove) {
        e.preventDefault();
        e.stopPropagation();
        removeWatchItem(watchRemove.dataset.fiWatchRemove);
        return;
      }
      const watchAdd = e.target.closest?.("[data-fi-watch-add]");
      if (watchAdd) {
        e.preventDefault();
        e.stopPropagation();
        const input = watchAdd.closest(".fi-watch-row")?.querySelector("[data-fi-watch-input]");
        addWatchItem(input?.value);
        if (input) input.value = "";
        return;
      }
    },
    true
  );
  document.addEventListener(
    "change",
    (e) => {
      const historySelect = e.target.closest?.("[data-fi-history-select]");
      if (historySelect) {
        setHistorySelection(historySelect.dataset.fiHistorySelect, historySelect.checked);
        return;
      }
      const historySelectAll = e.target.closest?.("[data-fi-history-select-all]");
      if (historySelectAll) {
        setHistorySelectionAll(historySelectAll.checked);
        return;
      }
      const group = e.target.closest?.("[data-fi-group]");
      if (group) {
        setLayoutGroup(group.dataset.fiGroup, group.checked);
        return;
      }
      const raw = e.target.closest?.("[data-fi-raw]");
      if (raw) {
        setLayoutRaw(raw.checked);
        return;
      }
      const moduleCb = e.target.closest?.("[data-fi-module]");
      if (moduleCb) {
        const key = moduleCb.dataset.fiModule;
        if (key in HUD_MODULES) setPanelModule(key, moduleCb.checked);
        return;
      }
      const retention = e.target.closest?.("[data-fi-retention]");
      if (retention) setHistoryRetention(retention.value);
    },
    true
  );
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape") {
        closeHistoryOverlay();
        return;
      }
      if (e.key !== "Enter") return;
      const input = e.target.closest?.("[data-fi-watch-input]");
      if (!input) return;
      e.preventDefault();
      addWatchItem(input.value);
      input.value = "";
    },
    true
  );
  function persistHudModules() {
    try {
      localStorage.setItem(HUD_MODULES_LS, JSON.stringify(HUD_MODULES));
    } catch (_) {}
  }
  function memoryReport() {
    const mem = window.performance?.memory;
    let dropCount = 0;
    let fighterCount = 0;
    let xpCount = 0;
    historyState.records.forEach((rec) => {
      dropCount += (rec.drops || []).length;
      fighterCount += (rec.fighters || []).length;
      xpCount += (rec.xpBreakdown || []).length;
    });
    const mapSize = (map) => (map instanceof Map || map instanceof Set ? map.size : 0);
    const report = {
      version: "5.13.1",
      heapMiB: mem ? Math.round((mem.usedJSHeapSize / 1048576) * 10) / 10 : null,
      totalHeapMiB: mem ? Math.round((mem.totalJSHeapSize / 1048576) * 10) / 10 : null,
      history: {
        records: historyState.records.length,
        drops: dropCount,
        fighters: fighterCount,
        xpItems: xpCount,
        selection: historySelection.size,
        visible: historyVisibleIds.length,
      },
      chatMessages: Object.values(state.chat || {}).reduce((n, list) => n + (list?.length || 0), 0),
      lootSyncItems: lootSyncState.items.length,
      seen: {
        books: mapSize(state.books.seen),
        rares: mapSize(state.rares.seen),
        gold: mapSize(state.combat.goldSeen),
        watch: mapSize(state.combat.watchSeen),
        seq: mapSize(state.combat.seenSeq),
        recentDrops: mapSize(recentDropSeen),
      },
      dom: {
        all: document.querySelectorAll("*").length,
        plugin: document.querySelectorAll('[id^="fi-"], [class*="fi-"]').length,
        panelBody: panelEl?.querySelector(".fi-p-body")?.children.length || 0,
        historyOverlay: document.getElementById("fi-combat-history-overlay")?.querySelectorAll("*").length || 0,
      },
    };
    console.log("[FishIdle战斗][内存诊断]", report);
    return report;
  }
  window.__fiMemoryReport = memoryReport;
  // v5.3.0：油猴菜单只保留两条“显示”命令 + 调试；其余选项都在 HUD 的 ⚙ 里
  if (typeof GM_registerMenuCommand === "function") {
    GM_registerMenuCommand("显示悬浮面板", () => {
      setPanelModule("panel", true);
      console.log("[FishIdle战斗] 显示悬浮面板");
    });
    GM_registerMenuCommand("显示顶部紧凑战斗条", () => {
      setPanelModule("legacyBar", true);
      console.log("[FishIdle战斗] 显示顶部紧凑战斗条");
    });
    GM_registerMenuCommand("调试模式（控制台日志）", () => {
      DEBUG = !DEBUG;
      try {
        localStorage.setItem("fi-combat-debug", DEBUG ? "1" : "0");
      } catch (_) {}
      console.log("[FishIdle战斗] 调试模式：" + (DEBUG ? "开" : "关"));
    });
    GM_registerMenuCommand("内存诊断", () => {
      memoryReport();
    });
  }
  function applyPanelModules() {
    syncKeepAliveUi();
    if (!HUD_MODULES.panel) removePanel();
    document.getElementById("fi-hit-rate")?.remove(); // v5.8.1：移除旧版命中率贴片
    if (!HUD_MODULES.skillXph) document.querySelectorAll(".fi-skill-xph").forEach((n) => n.remove());
    if (!HUD_MODULES.bookAlert && !HUD_MODULES.rareAlert && !HUD_MODULES.watchAlert) removeBookToast();
    if (!HUD_MODULES.deathAlert && !HUD_MODULES.bookAlert && !HUD_MODULES.rareAlert && !HUD_MODULES.watchAlert) {
      applyPanelTitle(null, null, null, null, Date.now());
    }
    if (HUD_MODULES.legacyBar) {
      const hud = document.getElementById("fi-combat-hud");
      if (hud) hud.style.display = "";
      // 打开/关闭顶部条后立刻生效，不等下一次 700ms 轮询
      if (state.combat.active) renderCombatHud();
      else paintIdleHud();
    } else {
      hideLegacyHud();
    }
    syncModuleCheckboxes();
    if (HUD_MODULES.panel || HUD_MODULES.deathAlert || HUD_MODULES.bookAlert || HUD_MODULES.rareAlert || HUD_MODULES.watchAlert) updateCombatPanel();
    if (HUD_MODULES.bookAlert || HUD_MODULES.rareAlert || HUD_MODULES.watchAlert) paintBookToast(); // 重新打开提示时立即恢复浮层，不等 700ms 轮询
    applyChatDock();
  }
  function setPanelModule(key, on) {
    if (!(key in HUD_MODULES)) return;
    HUD_MODULES[key] = !!on;
    if ((key === "bookSound" || key === "rareSound") && on) primeBookAudio();
    persistHudModules();
    applyPanelModules();
    renderLayoutConfigs();
  }
  window.addEventListener("beforeunload", () => {
    try {
      if (pendingHistoryRecord) flushHistoryRecord();
    } catch (_) {}
  });
  window.addEventListener("storage", (e) => {
    if (!e || e.key !== HISTORY_LS) return;
    loadHistory();
    refreshHistoryUi();
    renderLayoutConfigs();
  });
  window.addEventListener("resize", () => {
    if (!panelEl) return;
    if (HUD_MODULES.dockChat) {
      applyChatDock();
      return;
    }
    const rect = panelEl.getBoundingClientRect();
    applyPanelPos({ x: rect.left, y: rect.top });
  });

  let lastHistoryPruneAt = Date.now();
  function maybePruneHistory(now) {
    if (now - lastHistoryPruneAt < 60000) return;
    lastHistoryPruneAt = now;
    const before = historyState.records.length;
    pruneHistory(now, false);
    if (historyState.records.length !== before) {
      saveHistory();
      refreshHistoryUi();
    }
  }
  function maybeResetIdleCombat(now) {
    const c = state.combat;
    if (!c?.active && c?.endedAt && now - c.endedAt > 600000) {
      state.combat = emptyCombat(false);
      releaseCombatTransient();
    }
    if (lootSyncState.at && now - lootSyncState.at > 600000) resetLootSyncState();
  }
  window.addEventListener("online", () => {
    onlineLootSyncPending = true;
  });
  window.addEventListener("offline", () => {
    lastOnlineState = false;
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && isOnlineConnection(getGameStore()?.connectionStatus)) {
      onlineLootSyncPending = true;
    }
  });

  let lastPanelPaintAt = 0;
  let lastRepeatPaintAt = 0;
  let lastSkillXphPaintAt = 0;
  let lastDockPaintAt = 0;
  let lastLegacyPaintAt = 0;
  let lastMemoryLogAt = 0;
  let combatUiMissingSince = 0;
  setInterval(() => {
    if (!document.body) return;
    const sweepNow = Date.now();
    if (DEBUG && sweepNow - lastMemoryLogAt >= 60000) {
      lastMemoryLogAt = sweepNow;
      memoryReport();
    }
    checkLootReconnect();
    maybePruneHistory(sweepNow);
    maybeResetIdleCombat(sweepNow);
    if (state.combat.active) {
      const snap = gameCombatSnapshot();
      if (snap?.zoneName) state.combat.zoneName = snap.zoneName;
      const uiInCombat = gameInCombatUi(snap);
      if (snap && snap.inCombat === false && uiInCombat === false) {
        if (!combatUiMissingSince) combatUiMissingSince = sweepNow;
        if (
          sweepNow - combatUiMissingSince >= 5000 &&
          sweepNow - (state.combat.lastEventAt || 0) >= 5000
        ) {
          stopCombatMeter("界面结束");
          combatUiMissingSince = 0;
        }
      } else {
        combatUiMissingSince = 0;
      }
    } else {
      combatUiMissingSince = 0;
    }
    if (state.combat.active) {
      scrapeCombatPotionQty();
      fetchPotionSlots(false);
    }
    const uiVisible = !document.hidden || !!(pipVideo && document.pictureInPictureElement === pipVideo);
    if (!uiVisible) return;
    if (HUD_MODULES.legacyBar) {
      if (sweepNow - lastLegacyPaintAt >= 1000) {
        lastLegacyPaintAt = sweepNow;
        if (state.combat.active) renderCombatHud();
        else paintIdleHud(); // v4.4.0：未开战时也刷新连接/登录状态提示
      }
    } else {
      hideLegacyHud();
    }
    document.getElementById("fi-hit-rate")?.remove(); // v5.8.1：移除旧版命中率贴片
    if (HUD_MODULES.skillXph) {
      if (sweepNow - lastSkillXphPaintAt >= 1000) {
        lastSkillXphPaintAt = sweepNow;
        paintCombatSkillXph();
      }
    } else {
      document.querySelectorAll(".fi-skill-xph").forEach((n) => n.remove());
    }
    // v5.3.0：聊天复读始终显示，不再受任何 UI 开关影响
    if (sweepNow - lastRepeatPaintAt >= 2000) {
      lastRepeatPaintAt = sweepNow;
      paintRepeatButtons();
    }
    paintBookToast(); // v5.4.0：技能书浮层到期自动移除
    const panelInterval = state.combat.active ? 1000 : 3000;
    if (sweepNow - lastPanelPaintAt >= panelInterval) {
      lastPanelPaintAt = sweepNow;
      updateCombatPanel(); // v5.0.0：HUD 面板
    }
    if (sweepNow - lastDockPaintAt >= 1000) {
      lastDockPaintAt = sweepNow;
      applyChatDock(); // v5.6.2：聊天栏尺寸/位置变化时跟随
    }
  }, 700);
})();
