(function (app) {
  "use strict";

  const daily = [
    ["redPacket", "联盟红包"], ["homelandCrystal", "家园晶石"], ["recruit", "日常征兵"],
    ["allianceReward", "联盟奖励"], ["wallStone", "城墙石头"], ["sweep", "扫荡奖励"]
  ];
  const rewards = [
    ["bounty", "悬赏资源"], ["fiveStarCave", "五星洞穴"], ["trial", "试炼领奖"],
    ["vip", "VIP 奖励"], ["allianceShop", "联盟日商"]
  ];
  const repeat = [
    ["gather", "采集资源"], ["titan", "跟车集结泰坦"], ["harold", "跟车集结哈罗德"],
    ["dragonGuard", "跟车集结龙巢守卫"], ["cave", "自动进洞穴"],
    ["ruins", "冰系远征自动进废墟"], ["treasury", "宝库"]
  ];
  const resources = [["silver", "银"], ["food", "粮"], ["wood", "木"], ["crystal", "晶"], ["gold", "金"]];
  const ruinsLevels = [1, 2, 3, 4, 5];
  const numbers = {
    titanCount: { label: "泰坦跟车次数", min: 0, max: 9999, value: 110 },
    haroldCount: { label: "哈罗德跟车次数", min: 0, max: 9999, value: 50 },
    dragonCount: { label: "龙巢守卫跟车次数", min: 0, max: 9999, value: 1 },
    caveMaxLevel: { label: "自动进洞穴等级（低于）", min: 1, max: 99, value: 10 }
  };
  const labels = new Map([...daily, ...rewards, ...repeat]);
  const rewardIds = new Set(rewards.map(([id]) => id));
  const resourceLabels = new Map(resources);
  const storageKey = "zhijian-kingdom.tasks.v1";
  const defaultSelected = [
    ...daily.map(([id]) => id), "bounty", "trial", "vip", "allianceShop", "gather", "ruins"
  ];

  function selection(input, allowed, fallback) {
    return Array.isArray(input)
      ? [...new Set(input.filter(item => allowed.has(item)))]
      : [...fallback];
  }

  function isTime(value) {
    return typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
  }

  function normalize(input) {
    const data = input || {};
    const config = {
      selected: selection(data.selected, labels, defaultSelected),
      resources: selection(data.resources, resourceLabels, ["food"]),
      ruinsLevels: selection(data.ruinsLevels, new Set(ruinsLevels), [3, 4, 5]),
      rewardsEnabled: data.rewardsEnabled !== false,
      titanStamina: data.titanStamina === true,
      treasuryFrom: isTime(data.treasuryFrom) ? data.treasuryFrom : "",
      treasuryUntil: isTime(data.treasuryUntil) ? data.treasuryUntil : ""
    };
    for (const [key, field] of Object.entries(numbers)) {
      const raw = data[key];
      const value = raw === "" || raw == null ? NaN : Number(raw);
      config[key] = Number.isFinite(value)
        ? Math.max(field.min, Math.min(field.max, Math.trunc(value)))
        : field.value;
    }
    return config;
  }

  function load() {
    try {
      return { config: normalize(JSON.parse(localStorage.getItem(storageKey))) };
    } catch (error) {
      return { config: normalize(), notice: "无法读取保存配置，已载入默认值。" };
    }
  }

  function save(config) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(normalize(config)));
      return true;
    } catch (error) {
      return false;
    }
  }

  function buildTaskQueue(input, onlyId) {
    const config = normalize(input);
    const ids = onlyId === undefined ? config.selected : labels.has(onlyId) ? [onlyId] : [];
    const limits = { titan: config.titanCount, harold: config.haroldCount, dragonGuard: config.dragonCount };
    return ids.map(id => ({
      id,
      name: labels.get(id),
      onceDaily: rewardIds.has(id),
      skipReason: rewardIds.has(id) && !config.rewardsEnabled ? "领奖总开关已关闭" : "",
      options: {
        count: limits[id],
        resources: [...config.resources],
        caveMaxLevel: config.caveMaxLevel,
        ruinsLevels: [...config.ruinsLevels],
        titanStamina: config.titanStamina,
        treasuryFrom: config.treasuryFrom,
        treasuryUntil: config.treasuryUntil
      }
    }));
  }

  app.config = { daily, rewards, repeat, resources, ruinsLevels, numbers, load, save, normalize, buildTaskQueue };
})(window.Kingdom = window.Kingdom || {});
