# 指尖王国 · 日常挂机脚本实现说明

本文对应 `codex/zhijian-embedded` 分支内置的插件 1.1.0。APK 已带配置界面、浏览器演示、AssistsX 动作驱动和任务流程。当前分支的游戏定位值仍待真机标定，真机碰到缺少必要定位值的任务会跳过。安装和权限设置见[安卓使用图解](https://zhijian-android-guide.dayuwuxian.chatgpt.site/)。

## 从 APK 到执行队列

1. Android 宿主把 [APK 内置资源](../app/src/main/assets/zhijian-kingdom/)复制到本地插件目录，通过[插件配置](../app/src/main/assets/zhijian-kingdom/assistsx_plugin_config.json)读取入口 `index.html` 并注册默认插件。点「指尖王国 · 日常挂机」时，宿主按配置将入口加载到浮窗。[宿主安装逻辑](../assistsxkit/src/main/java/com/ven/assistsxkit/ui/fragment/InstalledPluginsFragment.kt) · [宿主运行模式](../assistsxkit/src/main/java/com/ven/assistsxkit/plugin/PluginRuntimeManager.kt)
2. [入口页](../app/src/main/assets/zhijian-kingdom/index.html)用 `defer` 依次加载本地 AssistsX JS SDK 0.3.1 和普通 JavaScript。插件界面使用原生 HTML、CSS 和 JavaScript，可以直接在浏览器打开。
3. [控制台](../app/src/main/assets/zhijian-kingdom/js/main.js)检查 `window.assistsx.call` 和 `window.AssistsXJS.AssistsX`。检测到桥接就用真机驱动，普通浏览器用模拟驱动。带 `?mode=assistsx` 或已看到宿主对象但桥接不完整时，界面提示「桥接不可用」并禁用运行按钮。
4. 点击运行时，控制台读取表单并生成当前队列。调度器按顺序执行，每次只处理一项。浏览器支持 Web Locks 时，同源同模式的多个窗口共用一把运行锁。控制台实时更新任务、步骤、进度和最近 80 条日志。

## 配置、队列和每日领奖

[配置模块](../app/src/main/assets/zhijian-kingdom/js/config.js)用 `localStorage` 保存勾选项和数值，读取时过滤无效选项、去重并校正数值范围。默认勾选六项日常、悬赏/试炼/VIP/联盟日商、采集和废墟。采集默认选粮，废墟选 3、4、5 级，泰坦/哈罗德/龙巢守卫次数分别为 110、50、1，自动进洞穴的阈值默认是低于 10 级。

- **日常挂机**按勾选顺序入队。取消后重新勾选会把该项放到队尾。
- **单任务挂机**只生成选中的一项，复用同一套开关、历史记录、标定检查和执行流程。
- **领奖总开关**只控制悬赏资源、五星洞穴、试炼领奖、VIP 奖励和联盟日商。关闭后，这五项中已入队的任务会标明「领奖总开关已关闭」并跳过。联盟奖励属于普通日常。

[每日记录模块](../app/src/main/assets/zhijian-kingdom/js/dailyHistory.js)按设备本地日期和任务 ID 分别保存上述五项的确认记录。浏览器演示和 AssistsX 真机使用各自的记录。轮到任务时，如果本地已记录当天确认，则直接跳过。

识别到游戏成功提示，或游戏明确显示已经处理时，调度器就记录当天确认，之后才关闭结果页和返回首页。即使随后返回首页失败，已确认的领取记录仍保留。游戏显示已经处理时，本次任务显示「已跳过」。标定缺失、次数不足、操作报错或超时且尚未确认时，不会写入当天确认记录。日期依据设备时钟，按本地日历换日。

## 各类任务怎么执行

| 任务 | 执行流程 |
| --- | --- |
| 联盟红包、联盟奖励、家园晶石、日常征兵、城墙石头、扫荡奖励，以及五个领奖分项 | 确认首页或已打开的任务页，进入任务页，执行操作并等待游戏结果。成功时关闭结果层，确认并返回首页。识别到游戏已处理或没有可执行项，按原因跳过。 [短任务实现](../app/src/main/assets/zhijian-kingdom/js/tasks/allianceReward.js) |
| 泰坦、哈罗德、龙巢守卫跟车 | 先清理上一次残留的结果，再逐次操作。每确认一次成功结果才加 1，关闭结果层后再做下一次。达到所设次数后返回首页。提前遇到次数耗尽时，有已确认次数则显示「部分完成」，否则跳过。泰坦识别到体力不足后，只有开启了自动体力选项才尝试标定好的补给流程。 [跟车实现](../app/src/main/assets/zhijian-kingdom/js/tasks/titan.js) |
| 采集和冰系远征废墟 | 按配置的资源或等级依次识别候选目标，点击后检查对应的已选中画面，再操作并等待成功提示。识别到目标耗尽时停止，根据已确认数量显示跳过或部分完成。 [采集与探索实现](../app/src/main/assets/zhijian-kingdom/js/tasks/exploration.js) |
| 自动进洞穴 | 只考虑严格低于阈值且已标定的等级，从高到低查找。选中一个目标、确认进入结果后结束这项任务。五星洞穴走独立的领奖流程。 [洞穴实现](../app/src/main/assets/zhijian-kingdom/js/tasks/exploration.js) |
| 宝库 | 轮到宝库时检查设备本地时间。支持跨午夜，截止时刻不包含在时间段内，起止时间相同视为全天。未设置时间或当前不在时间段内会跳过。 [宝库实现](../app/src/main/assets/zhijian-kingdom/js/tasks/exploration.js) |

[公共流程](../app/src/main/assets/zhijian-kingdom/js/tasks/common.js)在操作前确认当前页面，操作后轮询结果。收到 SDK 的成功点击回执后，即使等待结果超时、进入本步骤的下一次尝试，也只继续确认结果。计数和领奖记录以游戏结果为准。

## 调度、恢复与结果

[调度器](../app/src/main/assets/zhijian-kingdom/js/scheduler.js)默认每次步骤尝试最多等待 5 秒，首次失败后再试最多 2 次。连续两次失败且该步骤允许恢复时，先尝试关闭已识别的弹窗，只有匹配到明确的游戏页面标识且该步骤允许回退时，才执行回退。部分步骤禁止自动回退，以便留在结果页等待游戏提示。

- **暂停与继续**在检查点阻止下一步操作并暂停计时，继续后使用剩余时间。已经派发的原生手势可能执行完毕。
- **结束当前任务**将本项标记为「已跳过」，随后处理下一项。**停止**会取消当前任务和整个队列。通过调度器派发的原生手势会等待回执后再释放队列。
- **运行结果**分为已完成、已跳过、部分完成、失败和已停止。没有任务成功完成、部分完成或失败时，正常结束的队列显示「全部跳过」。进度中的数字表示队列走到第几项，实际完成数量看日志总结。

## 真机定位与标定

[动作模块](../app/src/main/assets/zhijian-kingdom/js/gameAction.js)在 Android 活动窗口查询节点，先按节点 ID，再尝试精确文本匹配。点击优先使用节点或可点击父节点，必要时尝试节点中心手势。没有可用节点路径时，可接入识图后点击匹配点，或采用配置的屏幕像素坐标。识图及坐标回退在点击前再次检查调用方提供的页面标识。真机驱动检查前台包名 `com.tencent.mm`，回退还要求识别到游戏页面，因为微信首页和小游戏使用同一包名。

[定位配置](../app/src/main/assets/zhijian-kingdom/js/selectors.js)集中存放节点 ID、精确文本、识图参数和像素坐标。当前的截图/OpenCV 识图能力为扩展接口，驱动从 `Kingdom.matchImage` 取得实现。接口接收模板标识、截图比例区域、阈值、SDK 和取消信号，返回匹配点。当前分支没有接入识图器，也没有内置模板。坐标可用于按钮点击，页面与结果的识别仍需要节点或可用的识图实现。

| 标定内容 | 定位键 |
| --- | --- |
| 首页，以及通用弹窗恢复 | `home`，以及可选的 `recovery.popup` 和 `recovery.close` |
| 单个任务的入口、页面、按钮、成功画面、结果关闭按钮 | `<任务 ID>.entry`、`.page`、`.action`、`.confirmation`、`.close` |
| 领奖分项的已处理状态，游戏明确提示无目标或次数已用完时的标识 | 领奖分项必填 `.already`。按实际游戏画面补 `.exhausted` |
| 采集、洞穴、废墟的目标选项和选中状态 | `<任务 ID>.<资源 ID 或等级>.choice`、`.ready` |
| 泰坦开启自动体力时的专用标识 | `titan.stamina.low`、`.action`、`.confirmation`、`.close`（后 3 个同属 `titan.stamina`） |

### 用联盟奖励验证一条完整链路

1. 在控制台「使用说明」中展开「联盟奖励」，查看缺少的定位键。采集首页、任务入口、任务页、操作按钮、成功结果和关闭按钮在真机上的节点信息，填入 `home` 和 `allianceReward.*`。
2. 从微信游戏首页运行「单任务挂机 → 联盟奖励」。核对是否进入正确的页面、游戏是否出现奖励结果，以及浮窗是否记录本项「已完成」并返回首页。
3. 若浮窗仍显示「待真机标定」，按日志列出的定位键继续核对。若显示等待超时，查看最后一步停在打开页面、确认结果还是返回首页。「定位值已填写」只表示配置通过静态检查，仍需在真机核对整个流程。
