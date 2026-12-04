(function (app) {
  "use strict";

  const scope = { scope: "active_window" };
  const nativeTimeout = 2; // SDK 超时用秒，手势时长和调度超时用毫秒。
  const selectors = app.selectors;

  function delay(ms, signal) {
    if (signal.aborted) return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", cancel);
        resolve();
      }, ms);
      function cancel() {
        clearTimeout(timer);
        reject(signal.reason);
      }
      signal.addEventListener("abort", cancel, { once: true });
    });
  }

  function createDeviceDriver(sdk, matchImage) {
    const ax = sdk.AssistsX;
    const inWeChat = () => ax.getPackageName(scope) === selectors.packageName;
    const hasMatcher = typeof matchImage === "function";

    function canLocate(target) {
      return Boolean(target && (target.id || target.text || (target.image && hasMatcher)));
    }

    function findNode(target, requireEnabled = false) {
      // MCP core.assistsx-api / core.node-and-selectors：同步调用返回 Node[]。
      const byId = target.id ? ax.findById(target.id, scope) : [];
      // 已领取等禁用状态仍可作为识别标志，只有点击需要节点可用。
      const usable = node => node.isVisibleToUser !== false && (!requireEnabled || node.isEnabled !== false);
      const matched = byId.find(node => usable(node) && (!target.text || node.text === target.text));
      if (matched || !target.text) return matched;
      return ax.findByTextAllMatch(target.text, scope).find(node => {
        return usable(node) && (!target.id || node.viewId === target.id);
      });
    }

    async function imagePoint(target, step) {
      if (!target.image || !hasMatcher || !inWeChat()) return null;
      // 扩展参数含 template、region、threshold、sdk 和 signal。识图器只返回点。
      const request = { ...target.image, sdk, signal: step.signal };
      let point;
      try {
        point = await matchImage(request);
      } catch {
        // 截图或匹配失败按本次未找到处理，取消仍由下方检查点传递。
        await step.checkpoint();
        return null;
      }
      await step.checkpoint();
      return validPoint(point) ? point : null;
    }

    function validPoint(point) {
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
      const { width, height } = sdk.screen || {};
      return point.x >= 0 && point.y >= 0 &&
        (!width || point.x < width) && (!height || point.y < height);
    }

    async function tap(point, step) {
      await step.checkpoint();
      if (!validPoint(point) || !inWeChat()) return false;
      // MCP patterns.gestures-and-input：x/y 为设备像素，duration 为毫秒。
      return step.native(() => ax.clickByGesture(Math.floor(point.x), Math.floor(point.y), 55, nativeTimeout));
    }

    return {
      mode: "device",
      canLocate,
      canPress: target => canLocate(target) || validPoint(target?.point),
      async exists(target, step) {
        if (!canLocate(target) || !inWeChat()) return false;
        return Boolean(findNode(target) || await imagePoint(target, step));
      },
      async click(target, step, verify) {
        if (!inWeChat()) return false;
        const node = findNode(target, true);
        if (node) {
          // Node.click() 返回 boolean。文本节点可尝试最近的可点击父节点。
          const clickable = node.isClickable ? node : ax.findFirstParentClickable(node);
          if (clickable?.click() === true) return true;
          const bounds = node.bounds;
          if (bounds && !bounds.isEmpty) {
            const point = { x: bounds.centerX, y: bounds.centerY };
            if (validPoint(point) && await tap(point, step)) return true;
          }
        }
        const matchedPoint = await imagePoint(target, step);
        if (matchedPoint) {
          if (!await verify()) return false;
          if (await tap(matchedPoint, step)) return true;
        }
        if (!validPoint(target.point) || !await verify()) return false;
        return tap(target.point, step);
      },
      async swipe(from, to, duration, step) {
        await step.checkpoint();
        if (!validPoint(from) || !validPoint(to) || !inWeChat()) return false;
        // MCP core.assistsx-api：两个点对象，选项内传 duration 与 timeout。
        return step.native(() => ax.performLinearGesture(from, to, { duration, timeout: nativeTimeout }));
      },
      async back(step) {
        await step.checkpoint();
        return inWeChat() && ax.back();
      }
    };
  }

  function createDemoDriver({ delay: interactionMs = 85, staminaLow = false } = {}) {
    const { panels, home, stamina } = selectors;
    let panel = null;
    let view = "home";
    let variant = null;
    let needsStamina = staminaLow;
    const entries = new Map(Object.values(panels).map(item => [item.entry.key, item]));

    function exists(target) {
      const key = target.key;
      if (view === "home") return key === home.key || entries.has(key);
      if (view === "stamina") return key === stamina.confirmation.key || key === stamina.close.key;
      if (view === "result") return key === panel.confirmation.key || key === panel.close.key;
      if (panel.id === "titan" && needsStamina && [stamina.low.key, stamina.action.key].includes(key)) return true;
      if (key === panel.page.key || key === panel.action.key) return true;
      if (!panel.variants) return false;
      if (variant?.ready.key === key) return true;
      return Object.values(panel.variants).some(item => item.choice.key === key);
    }

    return {
      mode: "demo",
      canLocate: () => true,
      canPress: () => true,
      exists,
      async click(target, step, verify) {
        await delay(interactionMs, step.signal);
        await step.checkpoint();
        if (!await verify() || !exists(target)) return false;
        const key = target.key;
        if (view === "home") {
          panel = entries.get(key);
          if (!panel) return false;
          view = "panel";
        } else if (key === stamina.action.key && panel.id === "titan") {
          needsStamina = false;
          view = "stamina";
        } else if (key === panel.action.key) {
          view = "result";
        } else if (key === panel.close.key || key === stamina.close.key) {
          view = "panel";
          variant = null;
        } else {
          variant = Object.values(panel.variants || {}).find(item => item.choice.key === key);
          if (!variant) return false;
        }
        return true;
      },
      async swipe(from, to, duration, step) {
        await delay(duration, step.signal);
        return true;
      },
      back() {
        panel = null;
        view = "home";
        variant = null;
        return true;
      }
    };
  }

  function createActions(driver) {
    const actions = {
      canLocate: driver.canLocate,
      canPress: driver.canPress || driver.canLocate,
      async find(target, step) {
        await step.checkpoint();
        return Boolean(target && await driver.exists(target, step));
      },
      async waitFor(target, step) {
        while (!await actions.find(target, step)) await actions.delay(180, step);
      },
      async delay(ms, step) {
        await step.checkpoint();
        await delay(ms, step.signal);
        await step.checkpoint();
      },
      async click(target, step, guard) {
        await step.checkpoint();
        const verify = () => !guard || actions.find(guard, step);
        if (!await verify()) return false;
        return driver.click(target, step, verify);
      },
      async swipe(from, to, step, duration = 300) {
        await step.checkpoint();
        return driver.swipe(from, to, duration, step);
      },
      async back(guard, step) {
        // 微信首页与小游戏同包。没有游戏页面标识时禁止全局回退。
        if (!await actions.find(guard, step)) return false;
        return driver.back(step);
      },
      async recover(guard, step, { allowBack }) {
        const popup = selectors.recovery;
        if (await actions.find(popup.popup, step) && await actions.click(popup.close, step, popup.popup)) {
          while (await actions.find(popup.popup, step)) await actions.delay(180, step);
          return { message: "已关闭已知弹窗", popupClosed: true };
        }
        if (allowBack && guard && await actions.back(guard, step)) {
          return { message: "已从确认的游戏页面回退" };
        }
        return { message: "未识别可恢复的弹窗或页面" };
      }
    };
    return actions;
  }

  app.gameAction = { createDeviceDriver, createDemoDriver, createActions };
})(window.Kingdom);
