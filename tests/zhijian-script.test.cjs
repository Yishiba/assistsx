const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const scriptDir = path.join(__dirname, "../app/src/main/assets/zhijian-kingdom/js");

function loadScript() {
  const saved = new Map();
  const localStorage = {
    getItem: key => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, value)
  };
  const context = vm.createContext({
    window: {}, localStorage, AbortController, performance, clearTimeout,
    setTimeout: (callback, ms) => setTimeout(callback, ms === 180 ? 5 : ms)
  });
  for (const file of [
    "config", "dailyHistory", "selectors", "gameAction", "scheduler",
    "tasks/common", "tasks/allianceReward", "tasks/titan", "tasks/exploration"
  ]) {
    vm.runInContext(readFileSync(path.join(scriptDir, file + ".js"), "utf8"), context, { filename: file });
  }
  const app = context.window.Kingdom;
  function scheduler(driver) {
    const history = app.dailyHistory.create(localStorage, driver.mode);
    const actions = app.gameAction.createActions(driver);
    return new app.Scheduler(actions, app.tasks, () => {}, { history, timeout: 120 });
  }
  return { app, scheduler, saved };
}

function game(app, start, pages, transitions) {
  let page = start;
  const clicks = [];
  const driver = {
    ...app.gameAction.createDemoDriver(),
    exists: target => pages[page].includes(target.key),
    async click(target) {
      clicks.push(target.key);
      const next = transitions[page]?.[target.key];
      if (!next) return false;
      page = next;
      return true;
    },
    back() {
      page = "home";
      return true;
    }
  };
  return { driver, clicks };
}

test("旧领奖结果会关闭并跳过，当天仍可重新领奖", async () => {
  const { app, scheduler, saved } = loadScript();
  const { driver, clicks } = game(app, "oldResult", {
    oldResult: ["bounty.page", "bounty.confirmation", "bounty.close"],
    home: ["home", "bounty.entry"],
    panel: ["bounty.page", "bounty.action"],
    result: ["bounty.confirmation", "bounty.close"]
  }, {
    oldResult: { "bounty.close": "panel" },
    home: { "bounty.entry": "panel" },
    panel: { "bounty.action": "result" },
    result: { "bounty.close": "panel" }
  });
  const runner = scheduler(driver);
  const queue = app.config.buildTaskQueue({}, "bounty");

  await runner.start(queue);
  assert.equal(runner.results.get("bounty").status, "skipped");
  assert.equal(runner.state, "skipped");
  assert.deepEqual(clicks, ["bounty.close"]);
  assert.equal(saved.size, 0);

  await runner.start(queue);
  assert.equal(runner.results.get("bounty").status, "done");
  assert.equal(clicks.filter(key => key === "bounty.action").length, 1);
  await runner.start(queue);
  assert.equal(runner.results.get("bounty").reason, "本设备今日已确认");
});

test("可见的禁用领奖节点可以确认已领取，当前任务仍显示跳过", async () => {
  const { app, scheduler, saved } = loadScript();
  const { home, panels: { bounty } } = app.selectors;
  for (const target of [home, bounty.entry, bounty.page, bounty.action, bounty.confirmation, bounty.close, bounty.already]) {
    target.id = target.key;
  }
  const activated = [];
  let onPanel = true;
  const disabledReward = { text: "已领取", isEnabled: false, isVisibleToUser: true };
  const AssistsX = {
    getPackageName: () => "com.tencent.mm",
    findById(id) {
      if (id === bounty.already.id && onPanel) return [disabledReward];
      if (id === (onPanel ? bounty.page.id : home.id)) return [{ isVisibleToUser: true }];
      if (id !== bounty.action.id || !onPanel) return [];
      return [{ isClickable: true, click: () => { activated.push(id); return true; } }];
    },
    back() {
      onPanel = false;
      return true;
    }
  };
  const runner = scheduler(app.gameAction.createDeviceDriver({ AssistsX }));
  const queue = app.config.buildTaskQueue({}, "bounty");

  await runner.start(queue);
  assert.equal(runner.results.get("bounty").status, "skipped");
  assert.equal(runner.results.get("bounty").reason, "游戏显示已处理");
  assert.equal(runner.state, "skipped");
  assert.equal(saved.size, 1);
  assert.deepEqual(activated, []);
});

test("第一个采集目标成功、第二个点选后耗尽，任务标为部分完成", async () => {
  const { app, scheduler } = loadScript();
  const { driver, clicks } = game(app, "home", {
    home: ["home", "gather.entry"],
    panel: ["gather.page", "gather.food.choice", "gather.wood.choice"],
    food: ["gather.page", "gather.food.ready", "gather.action"],
    result: ["gather.confirmation", "gather.close"],
    exhausted: ["gather.page", "gather.exhausted"]
  }, {
    home: { "gather.entry": "panel" },
    panel: { "gather.food.choice": "food", "gather.wood.choice": "exhausted" },
    food: { "gather.action": "result" },
    result: { "gather.close": "panel" }
  });
  const runner = scheduler(driver);

  await runner.start(app.config.buildTaskQueue({ resources: ["food", "wood"] }, "gather"));
  assert.equal(runner.results.get("gather").status, "partial");
  assert.match(runner.results.get("gather").reason, /1\/2/);
  assert.equal(clicks.filter(key => key === "gather.action").length, 1);

  await runner.start(app.config.buildTaskQueue({ resources: ["wood"] }, "gather"));
  assert.equal(runner.results.get("gather").status, "skipped");
  assert.equal(runner.state, "skipped");
  assert.equal(clicks.filter(key => key === "gather.action").length, 1);
});

test("节点和节点中心失败后，识图与配置坐标依次尝试", async () => {
  const { app } = loadScript();
  const taps = [];
  const AssistsX = {
    getPackageName: () => "com.tencent.mm",
    findById: () => [{
      isClickable: true, click: () => false,
      bounds: { isEmpty: false, centerX: 100, centerY: 100 }
    }],
    async clickByGesture(x, y) {
      taps.push([x, y]);
      return x === 300;
    }
  };
  const driver = app.gameAction.createDeviceDriver({ AssistsX }, async () => ({ x: 200, y: 200 }));
  const step = { checkpoint: async () => {}, native: work => work() };
  const target = { id: "button", image: { template: "button" }, point: { x: 300, y: 300 } };

  assert.equal(await driver.click(target, step, async () => true), true);
  assert.deepEqual(taps, [[100, 100], [200, 200], [300, 300]]);

  taps.length = 0;
  assert.equal(await driver.click(target, step, async () => taps.length < 2), false);
  assert.deepEqual(taps, [[100, 100], [200, 200]]);
});
