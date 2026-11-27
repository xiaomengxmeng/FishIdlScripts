// ==UserScript==
// @name         FishIdle 升级计算助手 (材料总耗时版)
// @namespace    https://fishidle.com/
// @version      1.9.0
// @description  同时计算“升级所需次数/时间”与“当前材料耗尽所需总时间”。
// @author       you
// @match        https://fishidle.com/*
// @match        https://game.fishidle.com/*
// @match        https://*.fishidle.com/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  // ---------- 技能名(中文) -> 内部 key 映射 ----------
  const CRAFT_SKILLS = {
    '工匠': 'Artisan',
    '锻造': 'Smithing',
    '裁缝': 'Tailoring',
    '烹饪': 'Cooking',
    '炼金': 'Alchemy',
    '强化': 'Enhancement',
  };
  const GATHER_SKILLS = {
    '采矿': 'Mining',
    '伐木': 'Logging',
    '采集': 'Gathering',
    '钓鱼': 'Fishing',
  };

  // ---------- 样式注入 ----------
  const style = document.createElement('style');
  style.textContent = [
    '.fis-xp-pct{font-size:11px;opacity:.75;margin-left:4px;font-variant-numeric:tabular-nums;color:#e5e7eb;}',
    '.fis-calc{display:block; box-sizing:border-box; width:100%; margin:4px auto 0; padding:2px 8px; border-radius:4px;',
    'font-size:10px; line-height:1.4; color:#fbbf24; background:rgba(0,0,0,.7);',
    'text-align:center; white-space:normal; word-break:break-all;}',
    '.craft-card, .act-card { display: flex; flex-direction: column; }'
  ].join('');
  (document.head || document.documentElement).appendChild(style);

  // ---------- 读取 Pinia ----------
  function getPinia() {
    const el = document.getElementById('app');
    if (!el || !el.__vue_app__) return null;
    const gp = el.__vue_app__.config && el.__vue_app__.config.globalProperties;
    if (!gp || !gp.$pinia) return null;
    return gp.$pinia;
  }

  // ---------- 读取某技能的 {level, experience, nextLevelExp} ----------
  function getSkillData(name) {
    const pinia = getPinia();
    if (!pinia) return null;
    const game = pinia.state.value && pinia.state.value.game;
    if (!game) return null;
    if (CRAFT_SKILLS[name]) {
      return (game.craftingSkillLevels || {})[CRAFT_SKILLS[name]] || null;
    }
    if (GATHER_SKILLS[name]) {
      const key = GATHER_SKILLS[name];
      return (game.skills || []).find(s => s && s.skillType === key) || null;
    }
    return null;
  }

  // ---------- 时间格式化 ----------
  function formatTime(sec) {
    sec = Math.max(0, Math.round(sec));
    if (sec < 60) return sec + '秒';
    if (sec < 3600) {
      const m = Math.floor(sec / 60), s = sec % 60;
      return m + '分' + (s > 0 ? s + '秒' : '');
    }
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
    return h + '小时' + (m > 0 ? m + '分' : '');
  }

  // ---------- 百分比指示器 ----------
  function injectPercentages() {
    const buttons = document.querySelectorAll('button.skill-entry');
    buttons.forEach(btn => {
      const nameEl = btn.querySelector('.sk-name');
      const levelEl = btn.querySelector('.sk-level');
      if (!nameEl || !levelEl) return;
      const name = nameEl.textContent.trim();
      const data = getSkillData(name);
      if (!data || !data.nextLevelExp) return;
      const pct = data.experience / data.nextLevelExp * 100;
      let badge = btn.querySelector('.fis-xp-pct');
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'fis-xp-pct';
        levelEl.after(badge);
      }
      badge.textContent = pct.toFixed(1) + '%';
    });
  }

  // ---------- 精准提取材料可制作次数（修正了“消耗/拥有”的除法关系）----------
  function getMaterialCraftLimit(card) {
    let minCraftable = Infinity;
    let foundMaterial = false;

    // 匹配“×消耗量 / 拥有量”格式
    // 例：星陨矿石 ×2 / 1098，代表消耗 2 个，拥有 1098 个，可制作 1098 / 2 = 549 次
    const matRegex = /×\s*(\d+)\s*\/\s*(\d+)/g;
    let match;
    while ((match = matRegex.exec(card.textContent)) !== null) {
      foundMaterial = true;
      const cost = parseInt(match[1]);
      const have = parseInt(match[2]);

      if (cost > 0 && have >= 0) {
        const craftable = Math.floor(have / cost);
        if (craftable < minCraftable) {
          minCraftable = craftable;
        }
      }
    }

    if (!foundMaterial || minCraftable === Infinity) return null;
    return minCraftable;
  }

  // ---------- 升级计算 ----------
  function injectCalc() {
    let activeNameEl = document.querySelector('button.skill-entry.active .sk-name');
    if (!activeNameEl) {
      activeNameEl = document.querySelector('button.skill-entry .sk-name');
    }
    if (!activeNameEl) return;

    const skillName = activeNameEl.textContent.trim();
    const data = getSkillData(skillName);
    if (!data || !data.nextLevelExp) return;
    const remaining = data.nextLevelExp - data.experience;

    const cards = document.querySelectorAll('.craft-card, .act-card');
    cards.forEach(card => {
      let xpPerCraft = null;
      let timePerCraft = null;

      const timeEl = card.querySelector('.card-time');
      if (timeEl) {
        const tText = timeEl.textContent;
        const timeMatch = tText.match(/([\d.]+)\s*秒/);
        if (timeMatch) timePerCraft = parseFloat(timeMatch[1]);

        let xpMatch = tText.match(/经验\s*\+?\s*([\d.]+)/);
        if (!xpMatch) xpMatch = tText.match(/\+?\s*([\d.]+)\s*经验/);
        if (xpMatch) xpPerCraft = parseFloat(xpMatch[1]);
      }

      if (!timePerCraft || !xpPerCraft) {
        const bodyText = card.textContent;
        const timeMatch = bodyText.match(/([\d.]+)\s*秒/);
        if (timeMatch) timePerCraft = parseFloat(timeMatch[1]);

        let xpMatch = bodyText.match(/经验\s*\+?\s*([\d.]+)/);
        if (!xpMatch) xpMatch = bodyText.match(/\+?\s*([\d.]+)\s*经验/);
        if (xpMatch) xpPerCraft = parseFloat(xpMatch[1]);
      }

      if (!xpPerCraft || !timePerCraft) return;

      const upgradeCrafts = remaining > 0 ? Math.ceil(remaining / xpPerCraft) : 0;
      const upgradeTime = upgradeCrafts * timePerCraft;

      // 获取材料限制
      const materialCrafts = getMaterialCraftLimit(card);
      const materialTotalTime = materialCrafts !== null ? materialCrafts * timePerCraft : null;

      let line = card.querySelector('.fis-calc');
      if (!line) {
        line = document.createElement('div');
        line.className = 'fis-calc';
        card.appendChild(line);
      }

      if (remaining > 0) {
        // 基础显示：升级所需
        let text = '升级还需 ' + upgradeCrafts + ' 次 · 约 ' + formatTime(upgradeTime);

        // 叠加显示：材料耗尽所需总时间
        if (materialCrafts !== null) {
          if (materialCrafts >= upgradeCrafts) {
            text += ' ｜ 材料够做 ' + materialCrafts + ' 次 · 总耗时 ' + formatTime(materialTotalTime);
          } else {
            text += ' ｜ 材料仅够 ' + materialCrafts + ' 次 · 总耗时 ' + formatTime(materialTotalTime);
          }
          line.title = '注意：如果材料不足，做完这些后将无法继续制作。';
        }

        line.textContent = text;
      } else {
        line.textContent = '经验已满，即将升级';
      }
    });
  }

  // ---------- 主更新 ----------
  function update() {
    try {
      injectPercentages();
      injectCalc();
    } catch (e) {
      /* 忽略偶发异常，下一轮重试 */
    }
  }

  setInterval(update, 2000);

  let timer = null;
  const obs = new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(update, 200);
  });
  function startObserver() {
    if (document.body) {
      obs.observe(document.body, { childList: true, subtree: true });
    } else {
      setTimeout(startObserver, 200);
    }
  }
  startObserver();
  update();
})();