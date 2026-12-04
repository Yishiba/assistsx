(function (app) {
  "use strict";

  // 真机标定只改本文件。key 用于日志、演示和下方定位值表。
  // image 形如 { template: "templates/home.png", region: [0, 0, 1, 0.4], threshold: 0.9 }。
  // region 为截图比例 [左, 上, 右, 下]。point 为真机屏幕像素 { x, y }，只用于按钮。
  const device = {
    // 【待真机确认】游戏首页与恢复路径
    "home": {},
    "recovery.popup": {},
    "recovery.close": {},
    // 【待真机确认】日常入口、页面、操作和成功结果
    "redPacket": {}, "homelandCrystal": {}, "recruit": {},
    "allianceReward": {}, "wallStone": {}, "sweep": {},
    // 【待真机确认】领奖分项，另需标定 already（游戏的已领取状态）
    "bounty": {}, "fiveStarCave": {}, "trial": {}, "vip": {}, "allianceShop": {},
    // 【待真机确认】跟车列表、结果、次数耗尽与可选泰坦体力流程
    "titan": {}, "harold": {}, "dragonGuard": {},
    // 【待真机确认】各选项与其已选中画面，以及宝库操作
    "gather": {}, "cave": {}, "ruins": {}, "treasury": {},
    // 示例写法（填真机数据）："gather.food.choice": { id: "实际资源 ID" }
    // 单任务的具体键名见页面「使用说明」及 docs/device-calibration.md。
  };

  function target(key) {
    const separator = key.indexOf(".");
    const overrides = separator < 0 ? null : device[key.slice(0, separator)]?.[key.slice(separator + 1)];
    return { key, id: "", text: "", image: null, point: null, ...overrides, ...device[key] };
  }

  function flow(id) {
    const panel = { id };
    for (const role of ["entry", "page", "action", "confirmation", "close", "already", "exhausted"]) {
      panel[role] = target(`${id}.${role}`);
    }
    return panel;
  }

  function variants(id, values) {
    return Object.fromEntries(values.map(value => [value, {
      choice: target(`${id}.${value}.choice`),
      ready: target(`${id}.${value}.ready`)
    }]));
  }

  const ids = [...app.config.daily, ...app.config.rewards, ...app.config.repeat].map(([id]) => id);
  const panels = Object.fromEntries(ids.map(id => [id, flow(id)]));
  panels.gather.variants = variants("gather", app.config.resources.map(([id]) => id));
  for (const [id, variant] of Object.entries(panels.gather.variants)) {
    variant.unavailable = target(`gather.${id}.unavailable`);
    variant.closeUnavailable = target(`gather.${id}.closeUnavailable`);
  }
  panels.ruins.variants = variants("ruins", app.config.ruinsLevels);
  panels.cave.variants = variants("cave", Array.from({ length: app.config.numbers.caveMaxLevel.max - 1 }, (_, index) => index + 1));
  for (const id of ["gather", "ruins", "cave"]) {
    // 【待真机确认】列表滑动区域使用屏幕像素 { from: { x, y }, to: { x, y } }。
    panels[id].scroll = target(`${id}.scroll`);
  }
  const stamina = {
    low: target("titan.stamina.low"),
    action: target("titan.stamina.action"),
    confirmation: target("titan.stamina.confirmation"),
    close: target("titan.stamina.close")
  };

  app.selectors = {
    packageName: "com.tencent.mm",
    home: target("home"),
    panels,
    stamina,
    recovery: { popup: target("recovery.popup"), close: target("recovery.close") }
  };
})(window.Kingdom);
