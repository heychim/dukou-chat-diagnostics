# 聊天诊断 · 错误提示与运行记录

渡口是我们自己做的 AI 聊天应用。接入 Claude Code（CC）时，我们在第一版故障提示里写了这么一句。

> **CC 结果待确认**
>
> CC 结果尚未确认，请先核对原消息，避免重发。

提示是我们自己写的。可真碰上了，我也不知道该怎么「核对原消息」。回到聊天里，我发的那句话还在，他没回。点开故障详情，显示 HTTP 409。我又发了一条，还是 409。

我不懂代码，也不知道 409 是什么意思。当时我就在想，是渡口的前端出了 bug，还是后端传消息的时候出了问题？是我的网络有问题，VPS 出了故障，还是 CC 那边出了什么事？

**那我现在该怎么办？** 继续等，还是把刚才那句话重新发一遍？如果我只发一句「接着说」，他还能看到上一条吗？要是上一条让他做的事已经办完了，再发一遍会不会做两次？

故障页上列着错误类型、失败步骤和状态码，可我看完还是不知道该怎么办，连下一条消息都不敢发。每次能做的就是点「复制完整诊断」，把记录贴给 Codex，问它到底出了什么事，我还能不能接着聊。

把几次报错放在一起查了以后，我们才发现第一版把错误分得太粗了。好几种不同的中断都被归进了「结果待确认」，渡口自己的网关又给这一类错误统一返回了 409。

那四次 409 里，三次在第一步就停了，还有一次已经搜完了资料，生成回答时才中断。光看那条提示，我根本分不出来。

后来我们把「接下来怎么办」直接写在了消息旁边。要重新发就直说「请把这条消息重新发一遍」。如果提醒已经建好了，就告诉我不用再设。实在查不清，也得说明能去哪儿查、查的时候会不会再发一次。

这里记录了[我们踩过的坑](#我们踩过的坑)和[当时怎么查](#渡口怎样把一次请求查清楚)。我们也把提示、最近故障和运行记录整理成了一套[前端组件](#可选的前端组件)，方便在其他自建前端里复用。

[组件覆盖范围](#渡口的故障提示和组件的覆盖范围) · [离线示例](preview.html) · [最小接入](#最小接入) · [设计参考与延伸阅读](#设计参考与延伸阅读) · [GPL-3.0-only](LICENSE)

## 功能在渡口里是什么样

<a href="docs/images/app-chat.png"><img src="docs/images/app-chat.png" width="190" alt="渡口聊天页中的重发指引"></a>
<a href="docs/images/app-failure.png"><img src="docs/images/app-failure.png" width="190" alt="渡口最近故障和原请求查询"></a>
<a href="docs/images/app-runs.png"><img src="docs/images/app-runs.png" width="190" alt="渡口最近运行与历史故障记录"></a>
<a href="docs/images/app-detail.png"><img src="docs/images/app-detail.png" width="190" alt="渡口运行详情中的耗时和中断步骤"></a>

*以上是渡口自己的聊天页、最近故障、运行记录和运行详情。截图来自实际前端的离线运行，聊天、时间、故障和步骤均为模拟数据。点图可放大。*

在这组图里，用户问的是一本植物图鉴的书名。消息已经保存，回复却中断了，原文也不会自动进入下一轮。聊天页直接提示重发。点「查看详情」可以核对结果，进入「设置 → 运行记录」可以看到同一时刻的运行和出错步骤。

聊天里的「最近故障」和设置里的「历史故障记录」共用故障记录，离线时两处可能暂时不同步。「最近运行」还能看到正常完成、部分失败和后来恢复的过程。点「已看」只消除提醒，清掉故障列表仍能查到运行步骤。

## 渡口的故障提示和组件的覆盖范围

渡口原版处理的 12 类问题里，**5 类有专门提示，3 类能借用通用状态，另外 4 类要由应用自己处理**。专门提示也只覆盖表中列出的情况。组件根据应用传来的结果[选择提示](model.mjs)，不会监听网络请求。

| 有专门提示的 5 类 | 组件收到数据后能显示什么 | 应用还要负责什么 |
| --- | --- | --- |
| 聊天、编辑与重新生成 | 重发原问题、接着聊、等待，或核对修改和重新生成的结果 | 确认请求是否结束、消息是否保存、下轮是否带原文，处理请求恢复和版本冲突 |
| 电脑与手机同步 | 记录没刷新，已收到回复就可以继续聊 | 区分刷新失败和发送失败，管理暂存、补回及跨设备同步 |
| 工具与预约 | 提醒或预约已创建就只补问，结果未知先核对原操作 | 保存真实工具回执，确认是哪次操作，处理重复调用。一次记录只能概括一种工具结果 |
| 语音消息与语音回复 | 语音已生成，或可能已提交、需要核对 | 录音、转写、合成、播放，以及「语音额度不足，已改为文字」这类具体提示 |
| 记忆、摘要与上下文 | 文字已回复但记忆读取失败时可以继续聊，摘要出错时提示核对进度 | 提供记忆步骤和摘要结果，判断旧摘要是否保留、上下文是否超限 |

| 能借用通用状态的 3 类 | 组件能表达的结果 | 应用还要负责什么 |
| --- | --- | --- |
| 模型与订阅渠道 | 已知没发出时提示登录、权限或额度问题，详情可列出限流和超时 | 解析 Claude Code、ChatGPT、Kimi 或常规 API 的错误，核对账号、可用模型和额度 |
| 声音设计与付费创作 | 按后台任务显示等待、失败或结果待查 | 对接 ElevenLabs 等供应商，保存任务编号，区分提交和取件，核对费用并防止重复扣费 |
| 后台唤醒与用量保护 | 后台任务已跳过、处理中或未完成，可汇总已传入的缓存用量 | 调度唤醒、执行预算限制、通知 AI、核实账单 |

| 由应用处理的 4 类 | 组件的局限 | 渡口自己的做法 |
| --- | --- | --- |
| VPS 状态与巡检 | 组件看不到服务器状态 | 读取巡检报告，判断报告是否过期、磁盘空间是否不足、服务是否暂停 |
| Tailscale 私网与设备配对 | 能显示连接超时，无法判断是哪段网络或配对出了问题 | 检查手机网络、私网连通性和配对状态，提供刷新配对入口 |
| 实时通话 | 语音合成提示不涵盖通话 | 判断通话占用、收音中断、连接超时和通话记录读取失败 |
| 图片、文件与读屏 | 没有附件或读屏专用提示 | 判断模型能否看图、文件读取范围、截图权限和校验结果 |

同样是私网超时，应用确认在发送前就停了，组件会提示「消息还没发出」。如果只知道连接断了，没拿到最终回执，提示就是「先核对结果」。

## 我们踩过的坑

### 四次 409，两种处理方法

我们按原请求编号查了开头那四次 409。四次处理都已经结束，再等也等不到回复。四条消息却都还在聊天记录里。

- 三次在第一步就中断了，网关没有工具执行记录。直到查了下一轮发给模型的历史消息是怎么选的，我们才发现这三条普通问题都被跳过了。只说「接着上面聊」可能接不上。想让它回答，**把原问题重新发一遍**。换话题可以直接聊。
- 另一次已完成只读搜索，断在搜索后的回答。此时可以**只补问没答的部分**。

当时服务端只记了一个很宽泛的错误类别，手机处理失败回执时又丢了出错步骤。我们用模拟数据复现了五种能得到同一分类的异常，包括返回格式错误、消息开头重复、工具结果找不到对应调用。我们能确认这四次停在哪一步，无法还原各自的具体原因。

### HTTP 200，文字保留了，语音却没生成

有一次聊天返回 HTTP 200，模型已经答完，语音合成却因为额度不足失败了。同一次运行里，聊天步骤显示文字已保留，语音步骤显示音频未生成。聊天里只需提示「语音额度不足，已改为文字」。用户可以直接接着聊，运行详情仍保留那次语音失败。

### 状态检查慢了，手机却提示去查网络

旧版手机只给发送前的状态检查留了 4.5 秒，超时就提示检查私网。隔离测试里，我们让正常服务在 4.8 秒后返回，复现了同一句提示。这只能说明手机没等到结果。后来我们只在提交前遇到超时或断连时，给只读检查一次限时复查的机会。已经提交的消息断了连接，就查原请求。

### 语音和工具指令混在一步，能不能自动再试？

我们在隔离测试里复现过，模型把语音内容和另一条工具指令一起返回，整步校验失败。告诉模型先选声音再发语音能减少混写，但还得防止重试时合成两次。

渡口在这条聊天路径上，只在正文尚未显示、工具尚未尝试执行等条件满足时，才允许模型纠正一次格式。已完成的操作直接取原回执，结果未知就停下来核对。模拟重复提交时，两次取到同一个语音编号，合成只执行了一次。

### 声音任务没回音，一直以为还在排队

一次由 AI 自主发起的声音设计任务留下了未知结果，后来从聊天发起的任务成功了。我们怀疑两个入口传的参数不同。在隔离测试中固定模型和输入后，两条路径生成的请求一致。实际任务用的模型版本不同，旧回执又不够详细，无法确认那次供应商有没有收到请求或扣费。

后来只有查到排队记录时才显示「仍在排队」。创作任务失败或结果未知时，渡口立即记为未读，把简短诊断放在下次正常聊天或唤醒的动态内容末尾，保留可复用的前缀。收到有效回复后才确认送达。这样无需为通知单独调用模型，也不会重提付费任务。

## 渡口怎样把一次请求查清楚

下面用一条模拟消息举例。假设我发了「明早八点提醒我还书，顺便推荐一本新书」，却没等到完整回复。

| 我们查到了什么 | 消息旁怎么说 |
| --- | --- |
| 发送前检查失败，消息和工具指令都没发出 | 消息还没发出，请再点发送。 |
| 提醒已创建，推荐书目没收到 | 提醒已建好，只补问「你推荐哪本书？」就行。 |
| 连接断了，提醒是否创建还不清楚 | 先别重发，看看提醒列表里有没有这一条。 |

为了分清这几种情况，渡口分别记录了消息状态、执行步骤和工具回执。

| 要回答的问题 | 在哪里记 | 这次可能查到什么（模拟） |
| --- | --- | --- |
| 后端收到消息了吗？ | 发送前分配请求编号，服务端沿用它记录接收、保存和最终状态。另查下轮组装历史的规则 | 消息已保存，回复中断，下轮不带原文 |
| 断在哪一步？ | 用同一运行编号串起各步骤，记上级步骤、耗时、结果和具体错误类别。对外的 HTTP 状态和内部原因分别保留 | 保存成功 → 模型请求创建提醒 → 工具完成 → 续答中断 |
| 提醒真的建好了吗？ | 按窗口、原请求和具体工具调用保存执行回执。查询时核对归属，只读原记录 | 已查到创建成功的提醒，不用再设一次 |

**有写入或费用时，先保住回执。** 同一轮再次请求已完成的操作时，复用原结果。模型发出指令、供应商接受请求、查询接口返回成功，这三件事都不能单独证明任务已完成。运行日志偶尔漏记，也不能据此判定工具没执行。

声音任务还要区分提交前失败、已尝试提交、收到供应商响应和取回成品。私有回执里按实际返回保留 HTTP 状态、脱敏后的短错误原文、任务或历史编号，以及明确报告的费用。只有编号支持取件时才能续查。缺回执就保留未知，不能推断没扣费。对外分享诊断时去掉原文和编号。

回头看，单是弄清请求编号、消息状态和下轮是否带原文，就能回答许多纯文字聊天里的疑问。碰到预约和付费工具，我们最需要的是回执。要查哪里慢、哪一步断了，才用得上分步记录。

## 判断依据

| 已经核实的情况 | 展示建议 |
| --- | --- |
| 发送前检查失败，明确还没提交，也没有工具副作用 | 修复登录、权限或额度问题，或再点发送 |
| 回复已终止，消息已保存，下轮不带原文，确认没有工具执行 | 请把这条消息重新发一遍 |
| 同样中断，无工具操作，下轮会包含原文 | 可以接着聊 |
| 提醒、预约或语音已完成，文字回复中断 | 不要重复指令，只补问没答的部分 |
| 已有文字回复，记忆读取失败 | 提醒可能需要补充背景，不要求重发 |
| 断线后结果不明、缺回执或执行结果矛盾 | 先查原请求，查不到就核对原记录 |
| 仅同步记录失败 | 已经看到回复就可以接着聊，稍后再刷新记录 |

我们在这里最容易混淆的是「聊天里还能看到」和「下一轮模型还能看到」。组件把[消息保存状态和下轮是否带入原文](#记录格式)分成了 `delivery` 和 `context` 两个字段。没有证据的字段可以留空。

## 可选的前端组件

这份代码是从渡口的做法整理出来的浏览器组件。上面的截图来自渡口原版，下面折叠的是组件实际界面。[离线示例](preview.html)双击就能看，九个场景都用模拟数据，里面的「查询结果」也读的是模拟回执。

| 现有应用能提供什么 | 接上以后能用到什么 |
| --- | --- |
| 只知道某条消息超时，没收到最终回执 | 应用传入窗口标识、原请求编号、操作（`send`）和状态（`interrupted`）就能[记录这次运行](store.mjs)。组件提示「先核对结果」 |
| 知道消息保存情况、下一轮带哪些历史、工具是否执行 | [判断规则](model.mjs)能分出「重新发一遍」「可以接着聊」「只补问没答的部分」。已有自己的界面也可以只取文案 |
| 有消息旁和设置页的显示位置 | 挂载[三个界面](view.mjs)和[样式](style.css)，共用故障记录。已看、筛选、清理、复制和导出脱敏 JSON 都在本地完成 |
| 还能提供步骤、耗时或缓存用量 | 运行详情会显示相应步骤和耗时，缓存页汇总已有样本。没有这些数据时仍能用消息提示和故障列表 |
| 有按原编号查结果的只读接口 | 接入 [`lookup`](#可选的只读回执查询) 后，待核对或等待中的记录可以显示「查询结果」。没有接口时按钮隐藏。跳回原消息另接 `onLocate` |

**没有回执接口也能用。** 例如，应用只知道 HTTP 409 时，组件无法判断服务器做到了哪一步。等应用确认回复已终止、原文已保存但下轮不带入、也没有执行工具，才有依据提示重发原问题。

「重新发一遍」只是提示文字。点「查询结果」只调用应用提供的查询函数，组件没有发送消息、恢复请求或重做任务的按钮。

嵌入网页用[最小接入](#最小接入)里的五个源码文件即可，无需部署示例网页。原生应用若没有网页容器，可以沿用[判断表](#判断依据)，界面需要用自己的原生控件实现。

<details>
<summary>查看通用组件的四张模拟截图</summary>

<a href="docs/images/message-notice.png"><img src="docs/images/message-notice.png" width="190" alt="回复中断，明确说明这条消息需要重发"></a>
<a href="docs/images/recent-failures.png"><img src="docs/images/recent-failures.png" width="190" alt="最近故障与已知的完成状态"></a>
<a href="docs/images/runtime-records.png"><img src="docs/images/runtime-records.png" width="190" alt="运行记录的四个分区与缓存统计"></a>
<a href="docs/images/execution-steps.png"><img src="docs/images/execution-steps.png" width="190" alt="提醒已创建，回复中断，查看步骤和导出诊断"></a>

*截图取自离线示例，消息、任务和运行记录均为模拟数据。点图可放大。*

</details>

## 试用和接入

在 GitHub 上打开 [preview.html](preview.html)，下载原文件后双击即可离线体验。刷新后会还原九个模拟场景。

1. 选「回执丢失」，点「查询结果」，再打开「最近故障」。记录变成「已恢复」。
2. 对照「回复中断」和「提醒已经创建」。两次都收到 HTTP 409，前者需要重述，后者重复下指令可能创建两份提醒。
3. 到「运行记录」展开「最近运行」，选择「含失败或中断」。点开一条记录可看耗时、步骤和脱敏导出。
4. 「已看」只消除提醒。清空故障列表仍保留运行步骤。清除全部记录只清组件自己的数据。

## 最小接入

把 `index.mjs`、`store.mjs`、`model.mjs`、`view.mjs`、`style.css` 放在同一目录。下面三个元素可以在不同页面，使用同一个 `store`。应用已有消息气泡时，把第一个元素放到对应消息旁。

```html
<link rel="stylesheet" href="./style.css">
<div id="notice"></div>
<div id="recent"></div>
<div id="records"></div>
<script type="module">
  import {createDiagnostics, mountDiagnostics} from './index.mjs';

  const store = createDiagnostics();
  const run = store.record({
    windowTag: 'example', requestId: 'turn-1', action: 'send',
    status: 'failed', delivery: 'saved', context: 'excluded', effect: 'none',
    steps: [
      {name: 'store', status: 'completed', durationMs: 27},
      {name: 'stream', status: 'failed', reason: 'stream', httpStatus: 409, durationMs: 3200}
    ]
  });

  const unmount = mountDiagnostics(document.querySelector('#notice'), store,
    {page: 'notice', key: run.key});
  mountDiagnostics(document.querySelector('#recent'), store, {page: 'recent'});
  mountDiagnostics(document.querySelector('#records'), store, {page: 'records'});
  // 页面卸载时调用各自的 unmount()，避免遗留订阅。
</script>
```

不需要自带界面时，从 `index.mjs` 导入 `guidance(run, store.canQuery(run.key))` 获取 `title`、`message` 和 `decision`。用 `showAlert(run)` 决定是否显示未读提示。`decision` 是给界面选文案的依据，不能拿它自动执行任务。`mountDiagnostics` 会接管传入的空容器。`notice` 用于显示指定记录的状态，包括恢复后的结果。正常聊天无需每条都挂提示。

## 记录格式

一次 `store.record(snapshot)` 对应一次运行的完整快照。必填字段是 `windowTag`、`requestId`、`action` 和 `status`。一次运行可以包含多步。已有系统可以把自己追踪的步骤映射到数组，无需更换日志服务。

| 字段 | 可选值与约定 |
| --- | --- |
| `windowTag`、`requestId` | 同一账户内稳定的匿名窗口、原始请求编号，1 至 128 位英文字母、数字或 `_.:-`。禁止填账号或正文 |
| `action` | `send`、`edit`、`regenerate`、`sync`、`summary`、`voice`、`task` |
| `status` | `completed`、`recovered`、`partial`、`failed`、`skipped`、`running`、`waiting`、`interrupted`。`failed` 表示已确认终止，缺最终回执用 `interrupted`，已完成主体但有步骤未完成用 `partial` |
| `source`、`version` | 默认 `client` 和 0。权威回执用 `server`。同来源每次更新须提高非负整数版本。不要使用两台设备各自的时钟决定先后 |
| `delivery`、`context` | `not_sent` 只用于提交前，`sent` 已提交，`saved` 已保存。下一轮会带原文用 `included`，确定不会带用 `excluded` |
| `effect` | 确认没有副作用填 `none`，已完成填 `reminder`、`appointment`、`voice` 或 `done`。未核实就省略或填 `unknown` |
| `operation` | 结果不明时可标记正在核实的 `reminder`、`appointment`、`voice` 或 `done` |
| `at`、`durationMs`、`httpStatus`、`reason` | 开始时间为 Unix 毫秒，默认当前时间。耗时是非负整数毫秒。HTTP 仅收 100 至 599。原因代码见 [model.mjs](model.mjs) |
| `steps` | 最多 128 步。每步含 `name`、`status`，可加 `durationMs`、`reason`、`httpStatus`。名称可用 `check`、`send`、`store`、`memory`、`model`、`tool`、`stream`、`voice`、`receipt`、`sync`、`summary`、`other` |
| `cache` | 最多 64 个模型调用样本。每条可含 `input`、`read`、`write` 的 token 数和 `ttl`（`5m` 或 `1h`）。读取量未提供为未知，零为未命中 |

窗口、请求编号和操作共同标识一条运行。更新时保留这三个值。用户重新发出一条新消息要用新编号。单次快照只概括一种已确认的工具结果。多项操作并存时，回执需要分别更新每项操作的步骤。只要仍有一项缺回执，整轮标为完成也会提示核对。查询回执优先于客户端断线记录，确认完成后不能用旧快照改回失败。

组件会把已完成的 `tool` 或 `voice` 步骤视为操作已完成。只读搜索可用 `other`，读取回执用 `receipt`。要展示搜索结果等具体内容，仍由自己的应用读取原记录。如果只确认任务进入队列，把任务标为 `waiting`，不要把提交成功写成生成成功。

## 可选的只读回执查询

```js
const store = createDiagnostics({
  // readOriginal 是宿主自己的只读查询函数，收到 signal 时应停止等待。
  async lookup({windowTag, requestId, action}, {signal}) {
    const receipt = await readOriginal({windowTag, requestId, action}, {signal});
    if (!receipt) return null;
    // 返回服务端实际核对过身份的快照。不要拿请求值填补缺失的返回编号。
    return receipt;
  }
});
```

`lookup` 返回与 `record` 相同的格式。组件把查询结果视为 `server`，核对三项身份，默认等 8 秒。接入方应在服务端核实访问权和原任务归属。不能用提交接口代替查询。没有只读接口时不要提供 `lookup`，界面会隐藏查询。外部可调用 `await store.query(run.key)`。同一记录并发查询共用一次请求，超时不自动重试。

- `store.get(key)`、`store.list()`、`store.history()` 分别读取单条、全部运行和故障列表。`store.subscribe(callback)` 返回取消订阅的函数。
- `store.markSeen(key)` 只标记已看。`store.clearHistory()` 收起历史故障，`store.clear()` 移除所有本地记录。清除后迟到的查询不会重新创建记录。
- 给 `mountDiagnostics` 传入可选的 `onLocate({windowTag, requestId, action})`，即可从详情跳回原消息。
- 宿主可以按页面覆盖 `--cd-tint`、`--cd-paper`、`--cd-ink`、`--cd-muted`、`--cd-link`、`--cd-mark` 和 `--cd-height`。默认界面使用小字号、无框文字操作和独立的解释入口。

## 保存与隐私

默认仅在内存保留最近 100 次运行，关页即清空。缓存统计按用途和有效期汇总这些运行中的样本，不包含完整计费账单。需要跨刷新时，显式传入 `{storage: sessionStorage, storageKey: 'chat-diagnostics-v1', limit: 100}`。长期保存可换为 `localStorage`。所有本地副本都含匿名关联编号和时间，存储本身不加密。每个账户使用单独的实例和存储键，退出时清除。不要让多个标签页同时写同一键。检查 `store.storageState` 是否为 `error`。

`report(run)` 和界面导出通过字段白名单生成结构化 JSON。正文、原始供应商文字、任意错误字符串、身份编号和绝对时间不进入报告。报告仍含操作类别、步骤、耗时和用量，对外分享前应先预览。组件不收集提示词，不监听网络，不替代后端的权限校验与防重复执行。

## 验证

- 可以用静态服务器打开 [demo.html](demo.html)。修改源码后，在本目录执行 `node preview.mjs preview-local.html` 生成新的离线文件。命令不会覆盖已有文件。
- 在本目录运行 `node --test test/diagnostics.test.mjs`。测试包含错窗、重发指引、并发查询、迟到回执、清理和导出隐私。
- 已有 Playwright 和 Chromium 时运行 `node test/browser.mjs`。可用环境变量 `DIAGNOSTICS_PLAYWRIGHT` 指定本机已有模块的路径。离线测试覆盖 320、390、1024 像素宽度。

我们用同一个 409 搭配不同的模拟回执，对照是否该重发。也检查了重复点击查询只读一次、迟到的结果不会覆盖新记录、导出的诊断不含聊天正文。应用自己的登录、重试和计费保护仍由各自的服务验证。

## 设计参考与延伸阅读

### 渡口开发时用过的参考

| 设计问题 | 当时看的资料 | 在渡口的取舍 |
| --- | --- | --- |
| 怎么从一次聊天找到出错步骤？ | [Langfuse 运行详情](https://langfuse.com/changelog/2025-03-19-new-trace-view)、[Grafana 步骤展开](https://grafana.com/docs/grafana/latest/visualizations/explore/trace-integration/)、[Sentry 追踪详情](https://sentry.io/changelog/trace-waterfall-view-improvements/) | 列表先给整次结果，展开再看每一步的耗时和错误。恢复后的运行仍能找到之前失败的步骤 |
| 手机小屏上怎样浏览长列表？ | [Linear 移动端导航](https://linear.app/changelog/2025-10-16-mobile-app-redesign)、[IBM Carbon 筛选](https://www.carbondesignsystem.com/building-blocks/core/patterns/filtering)、[GOV.UK 折叠分区](https://design-system.service.gov.uk/components/accordion/)、[W3C 展开控件](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/) | 运行范围和执行状态分开选。各分区可以收起，看历史故障不用先滑完最近运行 |
| 哪些解释可以藏进问号？ | [Adobe 上下文帮助](https://react-spectrum.adobe.com/v3/ContextualHelp.html)、[W3C 对话框交互](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) | 统计口径和保存期限按需查看。是否发出、会不会重复执行、下一步怎么做直接显示 |
| 怎样避免把局部故障说成整个服务不可用？ | [GitHub Status](https://www.githubstatus.com/)、[Tailscale 状态页](https://status.tailscale.com/)、[Uptime Kuma 状态聚合](https://github.com/louislam/uptime-kuma/blob/master/src/pages/StatusPage.vue)、[Firefox 诊断复制](https://support.mozilla.org/en-US/kb/use-troubleshooting-information-page-fix-firefox) | 分开呈现 VPS 巡检、当前连通性和模型账号状态。需要协助时可以复制脱敏诊断 |
| 后端怎么把步骤对应起来？ | [OpenTelemetry 追踪概念](https://opentelemetry.io/docs/concepts/signals/traces/)、[W3C Trace Context](https://www.w3.org/TR/trace-context/)、[GenAI 语义约定](https://github.com/open-telemetry/semantic-conventions-genai)、[错误记录约定](https://opentelemetry.io/docs/specs/semconv/general/recording-errors/) | 渡口按父子步骤关联一次运行，区分模型、工具和最终结果。这里的前端组件只接收简化记录，不实现跨服务追踪或 OTLP 导出 |

字号、无框文字操作、圆圈问号和随聊天背景变化的低饱和配色，沿用渡口自己的「用量与额度」页面和聊天页设计。

### 补充阅读的两篇论文

整理这份说明时补查了两篇相关论文。现有开发记录没有确认当时直接引用过它们。

- [Amershi 等，Guidelines for Human-AI Interaction（CHI 2019）](https://www.microsoft.com/en-us/research/publication/guidelines-for-human-ai-interaction/) 提出了 AI 出错时如何方便用户纠正的设计建议。这和我们在消息旁写清「还缺哪一步、哪些动作不用再做」的考虑很接近。
- [Sigelman 等，Dapper, a Large-Scale Distributed Systems Tracing Infrastructure（Google，2010）](https://research.google/pubs/dapper-a-large-scale-distributed-systems-tracing-infrastructure/) 介绍了如何跨服务追踪一次请求。我们碰到的类似问题是，手机只看到一次超时，后端还能不能查出请求最后走到了哪一步？

## 许可

Copyright © 2026 heychim

本仓库的自有代码、示例、说明和模拟截图采用 [GNU GPL 第 3 版（GPL-3.0-only）](LICENSE)。外部参考资料的权利归各自的作者所有。
