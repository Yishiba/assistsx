(function (app) {
  "use strict";

  function localDay(date) {
    const two = part => String(part).padStart(2, "0");
    return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  }

  function create(storage, namespace, now = () => new Date()) {
    const key = id => `zhijian-kingdom.daily.v1.${namespace}.${id}`;
    const volatile = new Map();
    return {
      // 分项独立，失败的项目可重跑。演示和 AssistsX 各用自己的命名空间。
      day: () => localDay(now()),
      has(id, day) {
        return volatile.get(id) === day || storage.getItem(key(id)) === day;
      },
      record(id, day) {
        volatile.set(id, day);
        storage.setItem(key(id), day);
      }
    };
  }

  app.dailyHistory = { create };
})(window.Kingdom);
