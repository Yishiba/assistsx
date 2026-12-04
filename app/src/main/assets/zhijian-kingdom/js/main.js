(function (app) {
  "use strict";

  const byId = id => document.getElementById(id);
  const configApi = app.config;
  const inputGroups = new Map();
  const numberInputs = new Map();
  const loaded = configApi.load();
  let config = loaded.config;
  let runningQueue = null;
  let renderedLog = null;
  let runMode = "daily";
  let floatBusy = false;
  const fields = {
    rewardsEnabled: { id: "rewards-enabled", prop: "checked" },
    titanStamina: { id: "titan-stamina", prop: "checked" },
    treasuryFrom: { id: "treasury-from", prop: "value" },
    treasuryUntil: { id: "treasury-until", prop: "value" }
  };

  // 普通浏览器没有原生桥。?mode=assistsx 可用于强制检测桥接。
  // 在此处注入自定义识图器即可使用 selectors.js 中的 image 配置。
  const sdk = window.AssistsXJS;
  const hasBridge = typeof window.assistsx?.call === "function" && Boolean(sdk?.AssistsX);
  const requireBridge = new URLSearchParams(location.search).get("mode") === "assistsx";
  const bridgeMissing = (requireBridge || Boolean(window.assistsx)) && !hasBridge;
  const driver = hasBridge
    ? app.gameAction.createDeviceDriver(sdk, app.matchImage)
    : app.gameAction.createDemoDriver();
  // 通过方法访问 localStorage，宿主拒绝存储权限时让调度器捕获错误。
  const storage = {
    getItem: key => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value)
  };
  const history = app.dailyHistory.create(storage, driver.mode);
  const actions = app.gameAction.createActions(driver);
  const scheduler = new app.Scheduler(actions, app.tasks, render, { history });
  const float = hasBridge && window.assistsxFloat && sdk.float;
  const calibrationActions = app.gameAction.createActions(app.gameAction.createDeviceDriver(sdk || {}, app.matchImage));
  const resultNames = { running: "执行中", done: "已完成", skipped: "已跳过", partial: "部分完成", failed: "失败", stopped: "已停止" };
  const stateNames = {
    idle: "待运行", running: "运行中", paused: "已暂停", stopping: "正在停止",
    stopped: "已停止", completed: "已完成", partial: "有任务失败",
    skipped: "全部跳过", withSkips: "运行结束 · 未全部完成"
  };

  function addChoices(id, field, items, taskGroup = false) {
    if (!inputGroups.has(field)) inputGroups.set(field, new Map());
    const group = inputGroups.get(field);
    for (const [value, name] of items) {
      const label = document.createElement("label");
      if (taskGroup) label.className = "choice";
      const input = document.createElement("input");
      input.type = "checkbox";
      const text = document.createElement("span");
      text.textContent = name;
      if (taskGroup && !app.tasks[value]) {
        const mark = document.createElement("small");
        mark.textContent = "待接入";
        text.append(mark);
      }
      label.append(input, text);
      byId(id).append(label);
      group.set(value, input);
      input.addEventListener("change", () => {
        // 取消再勾选会移到队尾，保持相邻项的原勾选顺序。
        config[field] = config[field].filter(item => item !== value);
        if (input.checked) config[field].push(value);
        byId("save-notice").textContent = "";
        render(scheduler);
      });
    }
  }

  function previewQueue() {
    return configApi.buildTaskQueue(config, runMode === "single" ? byId("single-task").value : undefined);
  }

  function syncForm() {
    for (const [field, group] of inputGroups) {
      for (const [value, input] of group) input.checked = config[field].includes(value);
    }
    for (const [field, input] of numberInputs) input.value = config[field];
    for (const [field, control] of Object.entries(fields)) byId(control.id)[control.prop] = config[field];
  }

  function syncInputs() {
    for (const [field, input] of numberInputs) config[field] = input.value;
    for (const [field, control] of Object.entries(fields)) config[field] = byId(control.id)[control.prop];
    config = configApi.normalize(config);
    syncForm();
  }

  function renderQueue(queue, instance, showResults) {
    const list = byId("queue");
    const fragment = document.createDocumentFragment();
    for (const item of queue) {
      const row = document.createElement("li");
      row.textContent = item.name;
      if (item.id === instance.current?.id) row.setAttribute("aria-current", "step");
      const result = showResults ? instance.results.get(item.id) : undefined;
      const needsCalibration = driver.mode === "device" && !item.skipReason &&
        app.taskFlow.missingMarkers(actions, item.id, item.options).length > 0;
      const detail = result ? resultNames[result.status] : item.skipReason ||
        (needsCalibration ? "待真机标定" : item.options.count === undefined ? "" : `上限 ${item.options.count} 次`);
      if (detail) {
        const note = document.createElement("small");
        note.textContent = result?.reason ? `${detail} · ${result.reason}` : detail;
        row.append(note);
      }
      fragment.append(row);
    }
    list.replaceChildren(fragment);
    byId("queue-count").textContent = `${queue.length} 项`;
    byId("queue-empty").hidden = Boolean(queue.length);
  }

  function renderLogs(logs) {
    if (renderedLog === logs[logs.length - 1]) return;
    renderedLog = logs[logs.length - 1];
    const fragment = document.createDocumentFragment();
    for (const log of [...logs].reverse()) {
      const row = document.createElement("li");
      row.dataset.level = log.level;
      const time = document.createElement("time");
      time.dateTime = log.time.toISOString();
      time.textContent = log.time.toLocaleTimeString("zh-CN", { hour12: false });
      row.append(time, document.createTextNode(log.message));
      fragment.append(row);
    }
    byId("logs").replaceChildren(fragment);
    byId("log-empty").hidden = Boolean(logs.length);
  }

  function render(instance) {
    const active = Boolean(instance.run);
    const paused = instance.state === "paused";
    const stopping = instance.state === "stopping";
    const queue = active ? runningQueue : previewQueue();
    const showResults = active || JSON.stringify(queue) === JSON.stringify(runningQueue);
    const displayState = showResults ? instance.state : "idle";
    const state = byId("state");
    if (state.textContent !== stateNames[displayState]) {
      state.textContent = stateNames[displayState];
      state.dataset.state = displayState;
    }
    byId("current-task").textContent = instance.current?.name || "暂无任务";
    byId("current-step").textContent = instance.stepName;
    const position = showResults ? instance.position : 0;
    const total = showResults ? instance.total : queue.length;
    byId("progress-label").textContent = `${position} / ${total}`;
    byId("progress").max = total || 1;
    byId("progress").value = position;
    byId("start").disabled = active || bridgeMissing || !queue.length || floatBusy;
    byId("start").textContent = runMode === "single" ? "运行单任务" : "运行脚本";
    byId("float").disabled = !float || active || floatBusy;
    byId("toggle").disabled = !active || stopping;
    byId("toggle").textContent = paused ? "继续" : "暂停";
    byId("skip").disabled = !instance.task || instance.task.signal.aborted || stopping;
    byId("stop").disabled = !active || stopping;
    renderQueue(queue, instance, showResults);
    renderLogs(instance.logs);
    if (!byId("guide-view").hidden) renderCalibration();
  }

  function renderCalibration() {
    const fragment = document.createDocumentFragment();
    for (const [id, name] of allTasks) {
      const [entry] = configApi.buildTaskQueue(config, id);
      const row = document.createElement("li");
      const details = document.createElement("details");
      const heading = document.createElement("summary");
      const code = document.createElement("p");
      const missing = app.taskFlow.missingMarkers(calibrationActions, id, entry.options);
      heading.textContent = `${name} · ${missing.length ? "待真机标定" : "定位值已填写"}`;
      code.textContent = missing.length ? missing.join("、") : "需在实际游戏画面验证这些定位值。";
      details.append(heading, code);
      row.append(details);
      fragment.append(row);
    }
    const list = byId("calibration-list");
    const unfolded = [...list.querySelectorAll("details")].map(item => item.open);
    [...fragment.querySelectorAll("details")].forEach((item, index) => { item.open = unfolded[index] || false; });
    list.replaceChildren(fragment);
  }

  const allTasks = [...configApi.daily, ...configApi.rewards, ...configApi.repeat];
  for (const [id, name] of allTasks) byId("single-task").append(new Option(name, id));
  byId("single-task").addEventListener("change", () => render(scheduler));
  for (const button of document.querySelectorAll("[data-view]")) {
    button.addEventListener("click", () => {
      const id = button.dataset.view;
      if (id === "daily-view" || id === "single-view") runMode = id === "daily-view" ? "daily" : "single";
      for (const control of document.querySelectorAll("[data-view]")) {
        const selected = control === button;
        control.setAttribute("aria-pressed", String(selected));
        byId(control.dataset.view).hidden = !selected;
      }
      render(scheduler);
    });
  }
  for (const control of Object.values(fields)) {
    byId(control.id).addEventListener("change", () => {
      syncInputs();
      byId("save-notice").textContent = "";
      render(scheduler);
    });
  }

  addChoices("daily", "selected", configApi.daily, true);
  addChoices("rewards", "selected", configApi.rewards, true);
  addChoices("repeat", "selected", configApi.repeat, true);
  addChoices("resources", "resources", configApi.resources);
  addChoices("ruins", "ruinsLevels", configApi.ruinsLevels.map(level => [level, String(level)]));
  for (const [key, field] of Object.entries(configApi.numbers)) {
    const label = document.createElement("label");
    label.textContent = field.label;
    const input = document.createElement("input");
    input.type = "number";
    input.inputMode = "numeric";
    input.min = field.min;
    input.max = field.max;
    input.step = "1";
    input.addEventListener("change", () => {
      syncInputs();
      byId("save-notice").textContent = "";
      render(scheduler);
    });
    label.append(input);
    byId("numbers").append(label);
    numberInputs.set(key, input);
  }
  syncForm();
  byId("mode").textContent = bridgeMissing ? "桥接不可用" : hasBridge ? "AssistsX 真机" : "浏览器演示";
  byId("environment").textContent = bridgeMissing ? "请从 AssistsX 内打开插件，并确认 SDK 文件可加载。" :
    hasBridge ? "打开微信《指尖王国》游戏首页，将浮窗移开游戏操作区域后运行。" :
      "此处使用模拟游戏画面。演示领奖记录和手机真机记录分别保存。";
  byId("save-notice").textContent = loaded.notice || "";
  byId("config-form").addEventListener("submit", event => {
    event.preventDefault();
    syncInputs();
    byId("save-notice").textContent = configApi.save(config) ? "配置已保存。" : "此页面的本地存储不可用。";
    render(scheduler);
  });
  byId("start").addEventListener("click", async () => {
    syncInputs();
    const queue = previewQueue();
    const startQueue = () => {
      if (scheduler.run) return;
      runningQueue = queue;
      return scheduler.start(queue);
    };
    byId("runtime-notice").textContent = "";
    try {
      if (navigator.locks) {
        await navigator.locks.request(`zhijian-run.${driver.mode}`, { ifAvailable: true }, async lock => {
          if (lock) await startQueue();
          else {
            byId("runtime-notice").textContent = "另一个窗口已有任务在运行。";
          }
        });
      } else await startQueue();
    } catch (error) {
      byId("runtime-notice").textContent = error.message;
    }
  });
  byId("float").addEventListener("click", async () => {
    if (!float || floatBusy || scheduler.run) return;
    floatBusy = true;
    render(scheduler);
    try {
      const uniqueId = "zhijian-daily-console";
      let message = "浮窗已启动。";
      if (await float.containsCurrent(2)) {
        await float.showCurrent({ isTouchable: true, timeout: 2 });
      } else if (await float.containsByUniqueId(uniqueId, 2)) {
        message = "浮窗已启动，请使用已有窗口。";
      } else {
        syncInputs();
        if (!configApi.save(config)) throw new Error("无法保存浮窗配置");
        const url = new URL(location.href);
        url.searchParams.set("mode", "assistsx");
        const opened = await float.open(url.href, {
          uniqueId, unit: "dp", initialWidth: 330, initialHeight: 500, showTopOperationArea: true, timeout: 4
        });
        if (!opened.success) throw new Error("AssistsX 未确认浮窗启动");
      }
      byId("runtime-notice").textContent = message;
    } catch (error) {
      byId("runtime-notice").textContent = `启动浮窗失败：${error.message}`;
    } finally {
      floatBusy = false;
      render(scheduler);
    }
  });
  byId("toggle").addEventListener("click", () => {
    if (scheduler.state === "paused") scheduler.resume();
    else scheduler.pause();
  });
  byId("skip").addEventListener("click", () => scheduler.endCurrent());
  byId("stop").addEventListener("click", () => scheduler.stop());
  window.addEventListener("pagehide", () => scheduler.stop());
  render(scheduler);
})(window.Kingdom);
