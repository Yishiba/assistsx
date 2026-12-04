(function (app) {
  "use strict";

  const { home, panels, stamina } = app.selectors;
  const dailyIds = new Set(app.config.rewards.map(([id]) => id));
  const staleResultReason = "发现操作前已存在的结果";
  app.tasks = Object.create(null);

  function choices(id, options) {
    if (id === "gather") return options.resources;
    if (id === "ruins") return options.ruinsLevels;
    if (id === "cave") return Array.from({ length: options.caveMaxLevel - 1 }, (_, index) => options.caveMaxLevel - 1 - index);
    return [];
  }

  function markerRequirements(id, options) {
    const panel = panels[id];
    const read = [home, panel.page, panel.confirmation];
    const press = [panel.entry, panel.action, panel.close];
    if (dailyIds.has(id)) read.push(panel.already);
    if (options.titanStamina && id === "titan") {
      read.push(stamina.low, stamina.confirmation);
      press.push(stamina.action, stamina.close);
    }
    if (id !== "cave" && panel.variants) {
      for (const value of choices(id, options)) {
        const variant = panel.variants[value];
        if (!variant) continue;
        read.push(variant.choice, variant.ready);
      }
    }
    return { read, press };
  }

  function missingMarkers(actions, id, options) {
    const { read, press } = markerRequirements(id, options);
    const missing = [
      ...read.filter(target => !actions.canLocate(target)),
      ...press.filter(target => !actions.canPress(target))
    ].map(target => target.key);
    if (id === "cave" && !choices(id, options).some(value => {
      const { choice, ready } = panels.cave.variants[value];
      return actions.canLocate(choice) && actions.canLocate(ready);
    })) missing.push("cave.<低于上限的等级>.choice/ready");
    return missing;
  }

  function register(id, execute, checkOptions) {
    app.tasks[id] = async ctx => {
      if (ctx.options.count === 0) return { skip: "次数上限为 0" };
      const optionReason = checkOptions?.(ctx.options);
      if (optionReason) return { skip: optionReason };
      const panel = panels[id];
      if (panel.variants && !choices(id, ctx.options).length) return { skip: "未配置可执行的资源或等级" };
      const missing = missingMarkers(ctx.actions, id, ctx.options);
      if (missing.length) return { skip: `待真机标定：${missing.join("、")}` };
      return execute(ctx, panel);
    };
  }

  async function returnHome(actions, step) {
    if (await actions.find(stamina.confirmation, step)) {
      if (!await actions.click(stamina.close, step, stamina.confirmation)) return false;
      while (await actions.find(stamina.confirmation, step)) await actions.delay(180, step);
    }
    if (await actions.find(stamina.low, step) && !await actions.find(panels.titan.page, step)) {
      if (!await actions.back(stamina.low, step)) return false;
      while (await actions.find(stamina.low, step) && !await actions.find(panels.titan.page, step)) {
        await actions.delay(180, step);
      }
    }
    for (const panel of Object.values(panels)) {
      if (await actions.find(panel.confirmation, step)) {
        if (!await actions.click(panel.close, step, panel.confirmation)) return false;
        while (await actions.find(panel.confirmation, step)) await actions.delay(180, step);
      }
      if (await actions.find(home, step)) return true;
      if (await actions.back(panel.page, step)) {
        await actions.waitFor(home, step);
        return true;
      }
    }
    return false;
  }

  async function openPage(ctx, panel) {
    let sent = false;
    await ctx.step("打开任务界面", async step => {
      const { actions } = ctx;
      if (await actions.find(panel.page, step)) return true;
      if (!sent) {
        if (!await returnHome(actions, step)) await actions.waitFor(home, step);
        sent = await actions.click(panel.entry, step, home);
        if (!sent) return false;
      }
      return actions.waitFor(panel.page, step);
    }, { allowBack: false, onPopupClosed: () => { sent = false; } });
  }

  async function closeResult(ctx, panel, {
    confirmation = panel.confirmation, close = panel.close, allowHome = false
  } = {}) {
    let sent = false;
    await ctx.step("关闭结果并确认返回页面", async step => {
      const { actions } = ctx;
      if (!sent && await actions.find(confirmation, step)) {
        sent = await actions.click(close, step, confirmation);
        if (!sent) return false;
      }
      while (await actions.find(confirmation, step)) await actions.delay(180, step);
      while (!await actions.find(panel.page, step)) {
        if (allowHome && await actions.find(home, step)) return true;
        await actions.delay(180, step);
      }
      return true;
    }, { guard: panel.page, allowBack: false, onPopupClosed: () => { sent = false; } });
  }

  async function finish(ctx, panel) {
    return ctx.step("返回游戏首页", step => returnHome(ctx.actions, step), { guard: panel.page });
  }

  async function confirmAction(ctx, panel, {
    label = "操作并确认结果",
    guard = panel.page, button = panel.action, success = panel.confirmation,
    already, exhausted, unavailable, blocked, onConfirmed
  } = {}) {
    let sent = false;
    return ctx.step(label, async step => {
      const { actions } = ctx;
      while (true) {
        if (await actions.find(success, step)) {
          if (!sent) return "stale";
          onConfirmed?.();
          return "confirmed";
        }
        if (already && await actions.find(already, step)) {
          onConfirmed?.();
          return "already";
        }
        if (exhausted && await actions.find(exhausted, step)) return "exhausted";
        if (unavailable && await actions.find(unavailable, step)) return "unavailable";
        if (blocked && await actions.find(blocked, step)) return "blocked";
        if (!sent && await actions.find(guard, step)) {
          sent = await actions.click(button, step, guard);
          if (!sent) return false;
        }
        // SDK 确认点击后仅轮询结果。重试期间保留 sent。
        await actions.delay(180, step);
      }
    }, { allowBack: false });
  }

  app.taskFlow = { register, choices, missingMarkers, openPage, closeResult, finish, confirmAction, staleResultReason };
})(window.Kingdom);
