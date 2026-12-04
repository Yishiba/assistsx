(function (app) {
  "use strict";

  const flow = app.taskFlow;
  const shortTasks = [...app.config.daily, ...app.config.rewards];
  for (const [id] of shortTasks) {
    flow.register(id, async (ctx, panel) => {
      await flow.openPage(ctx, panel);
      const outcome = await flow.confirmAction(ctx, panel, {
        label: "执行并验证游戏结果",
        already: panel.already,
        exhausted: panel.exhausted,
        onConfirmed: ctx.recordDaily
      });
      if (outcome === "confirmed") await flow.closeResult(ctx, panel, { allowHome: true });
      await flow.finish(ctx, panel);
      if (outcome === "stale") return { skip: flow.staleResultReason };
      if (outcome === "already") return { skip: "游戏显示已处理" };
      if (outcome === "exhausted") return { skip: "游戏显示没有可执行项" };
    });
  }
})(window.Kingdom);
