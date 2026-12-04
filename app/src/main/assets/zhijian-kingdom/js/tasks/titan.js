(function (app) {
  "use strict";

  const flow = app.taskFlow;
  const { stamina } = app.selectors;
  for (const [id, name] of [["titan", "泰坦"], ["harold", "哈罗德"], ["dragonGuard", "龙巢守卫"]]) {
    flow.register(id, async (ctx, panel) => {
      const { actions, options } = ctx;
      const count = options.count;
      await flow.openPage(ctx, panel);
      // 结果层仍存在时先关掉，避免将上次的成功提示计入本次。
      const stale = await ctx.step("检查是否残留跟车结果", async step => ({
        found: await actions.find(panel.confirmation, step)
      }));
      if (stale.found) await flow.closeResult(ctx, panel);
      let confirmed = 0;
      while (confirmed < count) {
        let outcome = await flow.confirmAction(ctx, panel, {
          label: `确认第 ${confirmed + 1} 次跟车`, exhausted: panel.exhausted,
          blocked: id === "titan" ? stamina.low : undefined
        });
        if (outcome === "blocked" && id === "titan" && options.titanStamina) {
          // 仅在识别到体力不足时点击明确标定的补给控件。
          outcome = await flow.confirmAction(ctx, panel, {
            label: "补充泰坦体力", guard: stamina.low, button: stamina.action, success: stamina.confirmation
          });
          if (outcome === "confirmed") {
            ctx.log("泰坦体力已确认", "success");
            await flow.closeResult(ctx, panel, { confirmation: stamina.confirmation, close: stamina.close });
            outcome = await flow.confirmAction(ctx, panel, {
              label: "补充体力后跟车", exhausted: panel.exhausted, blocked: stamina.low
            });
          }
        }
        if (outcome !== "confirmed") {
          const reason = outcome === "stale" ? flow.staleResultReason :
            outcome === "blocked" ? "体力不足" : "游戏显示次数耗尽";
          ctx.log(`${name} ${reason}，已确认 ${confirmed} 次`, "warn");
          await flow.finish(ctx, panel);
          return confirmed ? { partial: `${reason}，确认 ${confirmed}/${count} 次` } : { skip: reason };
        }
        confirmed += 1;
        ctx.log(`${name} ${confirmed}/${count}`, "success");
        await flow.closeResult(ctx, panel);
      }
      await flow.finish(ctx, panel);
    });
  }
})(window.Kingdom);
