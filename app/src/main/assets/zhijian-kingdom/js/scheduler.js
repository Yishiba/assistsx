(function (app) {
  "use strict";

  class StepTimeout extends Error {
    constructor() { super("等待超时"); }
  }

  class Scheduler {
    constructor(actions, tasks, onUpdate, defaults = {}) {
      this.actions = actions;
      this.tasks = tasks;
      this.onUpdate = onUpdate;
      this.history = defaults.history;
      this.results = new Map();
      this.timeout = defaults.timeout ?? 5000;
      this.retries = defaults.retries ?? 2;
      this.recoverAfter = defaults.recoverAfter ?? 2;
      this.state = "idle";
      this.current = null;
      this.stepName = "";
      this.logs = [];
      this.position = 0;
      this.total = 0;
      this.run = null;
      this.task = null;
      this.clock = null;
    }

    emit() {
      this.onUpdate(this);
    }

    log(message, level = "info") {
      this.logs.push({ time: new Date(), message, level });
      if (this.logs.length > 80) this.logs.shift();
      this.emit();
    }

    async start(queue) {
      if (this.run || !queue.length) return;
      this.run = new AbortController();
      const run = this.run;
      this.state = "running";
      this.results.clear();
      this.total = queue.length;
      this.position = 0;
      const counts = { done: 0, skipped: 0, failed: 0, partial: 0 };
      this.log(`开始运行，共 ${queue.length} 项任务`);
      try {
        for (const entry of queue) {
          await this.checkpoint(run.signal);
          this.position += 1;
          this.current = entry;
          this.stepName = "";
          const execute = this.tasks[entry.id];
          const skip = reason => {
            counts.skipped += 1;
            this.results.set(entry.id, { status: "skipped", reason });
            this.log(`跳过 ${entry.name}（${reason}）`, "warn");
          };
          if (entry.skipReason || !execute) {
            skip(entry.skipReason || "流程待接入");
            continue;
          }
          this.task = new AbortController();
          const task = this.task;
          try {
            let day;
            if (entry.onceDaily) {
              if (!this.history) throw new Error("每日领奖记录不可用");
              day = this.history.day();
              if (this.history.has(entry.id, day)) {
                skip("本设备今日已确认");
                continue;
              }
            }

            this.results.set(entry.id, { status: "running" });
            this.log(`开始 ${entry.name}`);
            let recorded = false;
            const result = await execute({
              actions: this.actions,
              options: entry.options,
              log: (message, level) => this.log(message, level),
              step: (name, operation, options) => this.step(task.signal, name, operation, options),
              recordDaily: () => {
                if (!day || recorded) return;
                this.history.record(entry.id, this.history.day());
                recorded = true;
              }
            });
            if (task.signal.aborted) throw task.signal.reason;
            if (result?.skip) {
              skip(result.skip);
              continue;
            }
            if (day && !recorded) throw new Error("尚未确认领奖结果");
            if (result?.partial) {
              counts.partial += 1;
              this.results.set(entry.id, { status: "partial", reason: result.partial });
              this.log(`${entry.name} 部分完成：${result.partial}`, "warn");
              continue;
            }
            counts.done += 1;
            this.results.set(entry.id, { status: "done" });
            this.log(`完成 ${entry.name}`, "success");
          } catch (error) {
            if (run.signal.aborted) {
              this.results.set(entry.id, { status: "stopped" });
              break;
            }
            if (task.signal.aborted) {
              skip("用户提前结束任务");
            } else {
              counts.failed += 1;
              const reason = error.message || String(error);
              this.results.set(entry.id, { status: "failed", reason });
              this.log(`${entry.name} 失败：${reason}`, "error");
            }
          } finally {
            this.task = null;
          }
        }
      } catch (error) {
        if (!run.signal.aborted) throw error;
      } finally {
        this.run = null;
        this.current = null;
        this.stepName = "";
        if (run.signal.aborted) this.state = "stopped";
        else if (counts.failed) this.state = "partial";
        else if (!counts.done && !counts.partial) this.state = "skipped";
        else this.state = counts.skipped || counts.partial ? "withSkips" : "completed";
        const prefix = run.signal.aborted ? "已停止" : "队列结束";
        const partial = counts.partial ? `，部分完成 ${counts.partial} 项` : "";
        this.log(`${prefix}，完成 ${counts.done} 项，跳过 ${counts.skipped} 项，失败 ${counts.failed} 项${partial}`);
      }
    }

    pause() {
      if (this.state !== "running") return;
      this.state = "paused";
      this.pauseGate = new Promise(resolve => { this.releasePause = resolve; });
      this.clock?.suspend();
      this.log("已暂停");
    }

    resume() {
      if (this.state !== "paused") return;
      this.state = "running";
      this.clock?.arm();
      this.releasePause();
      this.log("已继续");
    }

    stop() {
      if (!this.run || this.run.signal.aborted) return;
      this.state = "stopping";
      const reason = new Error("用户停止");
      this.run.abort(reason);
      this.task?.abort(reason);
      this.releasePause?.();
      this.log("正在停止");
    }

    endCurrent() {
      if (!this.task || this.task.signal.aborted) return;
      this.task.abort(new Error("用户提前结束当前任务"));
      this.emit();
    }

    async checkpoint(signal) {
      while (this.state === "paused" && !signal.aborted) {
        let wake;
        try {
          await new Promise(resolve => {
            wake = resolve;
            signal.addEventListener("abort", wake, { once: true });
            this.pauseGate.then(wake);
          });
        } finally {
          signal.removeEventListener("abort", wake);
        }
      }
      if (signal.aborted) throw signal.reason;
    }

    async attempt(taskSignal, timeout, operation) {
      await this.checkpoint(taskSignal);
      const controller = new AbortController();
      const cancel = () => controller.abort(taskSignal.reason);
      taskSignal.addEventListener("abort", cancel, { once: true });
      let remaining = timeout;
      let started = 0;
      let timer = null;
      const clock = {
        arm() {
          if (timer !== null || controller.signal.aborted) return;
          started = performance.now();
          timer = setTimeout(() => controller.abort(new StepTimeout()), Math.max(0, remaining));
        },
        suspend() {
          if (timer === null) return;
          clearTimeout(timer);
          timer = null;
          remaining -= performance.now() - started;
        }
      };
      this.clock = clock;
      clock.arm();
      const { signal } = controller;
      let inFlight = null;
      const step = {
        signal,
        checkpoint: () => this.checkpoint(signal),
        // 手势已派发时等 SDK 回执再释放队列，避免退出后与下个任务手势重叠。
        native: async action => {
          await this.checkpoint(signal);
          inFlight = Promise.resolve(action());
          try {
            return await inFlight;
          } finally {
            inFlight = null;
          }
        }
      };
      let onAbort;
      const cancelled = new Promise((resolve, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener("abort", onAbort, { once: true });
      });
      try {
        const work = Promise.resolve().then(async () => {
          await step.checkpoint();
          return operation(step);
        });
        const result = await Promise.race([work, cancelled]);
        await step.checkpoint();
        return result;
      } finally {
        // 终止仍在运行的读操作，使迟到的识图结果通过 checkpoint 时失效。
        controller.abort(new Error("步骤已结束"));
        signal.removeEventListener("abort", onAbort);
        clock.suspend();
        this.clock = null;
        taskSignal.removeEventListener("abort", cancel);
        if (inFlight) await inFlight.catch(() => {});
      }
    }

    async step(signal, name, operation, options = {}) {
      this.stepName = name;
      this.emit();
      const retries = options.retries ?? this.retries;
      for (let index = 0; index <= retries; index += 1) {
        try {
          const result = await this.attempt(signal, options.timeout ?? this.timeout, operation);
          if (result === false) throw new Error("动作未成功");
          return result;
        } catch (error) {
          if (signal.aborted) throw signal.reason;
          if (index === retries) throw new Error(`${name}：${error.message || error}`);
          this.log(`${name}：${error.message || error}，准备重试 ${index + 1}/${retries}`, "warn");
          if (index + 1 === this.recoverAfter && options.recover !== false) {
            try {
              const recovery = await this.attempt(signal, this.timeout, step => {
                return this.actions.recover(options.guard, step, {
                  allowBack: options.allowBack !== false
                });
              });
              if (recovery.popupClosed) options.onPopupClosed?.();
              this.log(recovery.message, "warn");
            } catch (recoveryError) {
              if (signal.aborted) throw signal.reason;
              this.log(`兜底未完成：${recoveryError.message || recoveryError}`, "warn");
            }
          }
        }
      }
    }
  }

  app.Scheduler = Scheduler;
})(window.Kingdom);
