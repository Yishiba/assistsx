(function (app) {
  "use strict";

  const flow = app.taskFlow;
  const resources = new Map(app.config.resources);

  async function selectVariant(ctx, panel, values) {
    let selected;
    let sent = false;
    return ctx.step("选择目标并核对界面", async step => {
      const { actions } = ctx;
      while (true) {
        if (selected !== undefined && await actions.find(panel.variants[selected].ready, step)) return { value: selected };
        if (await actions.find(panel.exhausted, step)) return { unavailable: true };
        if (!sent && await actions.find(panel.page, step)) {
          for (const value of values) {
            const variant = panel.variants[value];
            if (await actions.find(variant.ready, step)) return { value };
            if (!await actions.find(variant.choice, step)) continue;
            selected = value;
            sent = await actions.click(variant.choice, step, panel.page);
            if (sent) break;
          }
        }
        await actions.delay(180, step);
      }
    }, { allowBack: false });
  }

  for (const id of ["gather", "ruins", "cave"]) {
    flow.register(id, async (ctx, panel) => {
      const { actions, options } = ctx;
      const selected = flow.choices(id, options);
      // 洞穴仅考虑低于阈值、且已按等级标定的候选目标。
      const eligible = selected.filter(value => {
        const variant = panel.variants[value];
        return actions.canLocate(variant.choice) && actions.canLocate(variant.ready);
      });
      const groups = id === "cave" ? [eligible] : eligible.map(value => [value]);
      await flow.openPage(ctx, panel);
      let confirmed = 0;
      let unavailableReason;
      for (const group of groups) {
        const selection = await selectVariant(ctx, panel, group);
        if (selection.unavailable) break;
        const value = selection.value;
        const result = await flow.confirmAction(ctx, panel, {
          guard: panel.variants[value].ready,
          exhausted: panel.exhausted
        });
        if (result !== "confirmed") {
          if (result === "stale") unavailableReason = flow.staleResultReason;
          break;
        }
        confirmed += 1;
        const name = id === "gather" ? `采集 ${resources.get(value)}` :
          `${id === "cave" ? "洞穴" : "废墟"} ${value} 级`;
        ctx.log(`${name}已确认`, "success");
        await flow.closeResult(ctx, panel);
      }
      await flow.finish(ctx, panel);
      if (!confirmed) return { skip: unavailableReason || "游戏显示没有可用目标" };
      if (confirmed < groups.length) {
        return { partial: `已确认 ${confirmed}/${groups.length} 个目标，${unavailableReason || "其余目标当前不可用"}` };
      }
    });
  }

  function inWindow(from, until, date = new Date()) {
    if (!from || !until) return false;
    if (from === until) return true;
    const two = value => String(value).padStart(2, "0");
    const time = `${two(date.getHours())}:${two(date.getMinutes())}`;
    return from < until ? time >= from && time < until : time >= from || time < until;
  }

  // 宝库时间使用设备本地时钟，轮到任务时才判断，支持跨午夜。
  flow.register("treasury", async (ctx, panel) => {
    await flow.openPage(ctx, panel);
    const result = await flow.confirmAction(ctx, panel, { already: panel.already, exhausted: panel.exhausted });
    if (result === "confirmed") await flow.closeResult(ctx, panel);
    await flow.finish(ctx, panel);
    if (result === "stale") return { skip: flow.staleResultReason };
    if (result !== "confirmed") return { skip: "游戏显示没有可领取的宝库奖励" };
  }, ({ treasuryFrom, treasuryUntil }) => {
    if (!treasuryFrom || !treasuryUntil) return "请先设置宝库时间段";
    if (!inWindow(treasuryFrom, treasuryUntil)) return "当前不在宝库时间段";
  });
})(window.Kingdom);
