# 一切皆插件：理解 DeepSeek Harness 背后的 Cordis 运行时

2026 年 4 月，DeepSeek 发布 [V4 Preview](https://api-docs.deepseek.com/news/news260424/)，V4-Pro 和 V4-Flash 同时上线。模型之外，DeepSeek 在 Agent 方向上的动作也开始变得密集。几个月后，一个叫做 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的开源项目进入开发者视野。

乍看之下，这似乎只是 DeepSeek 给自家模型配套的一套 Agent Harness。毕竟，从 OpenClaw 到 Claude Code、Codex 和 Pi，我们已经见过很多 Agent 或 Coding Agent：它们接收任务，组织上下文，调用模型，执行工具，再把结果交还给用户。顺着这个思路去看 DSH，我们自然会先寻找它的 System Prompt、Agent Loop、Tools 和 WebUI。

但真正打开 DSH 的代码后，会发现它有些不一样。

这个差异并不只是“它也支持插件”。OpenClaw、Claude Code、Codex 和 Pi 同样存在各自的扩展机制。更值得注意的是，DSH 把插件系统放在了更靠近地基的位置：Agent Loop 可以是插件，模型能力可以是 Service，Prompt、Tools、Skills 可以按配置组合，WebUI 也只是其中一种接入方式。支撑这一切的不是某个写死的 Agent 主循环，而是一个独立的 TypeScript 运行时：Cordis。

换句话说，Cordis 可以组装出 DeepSeek Harness，但它本身并不只服务于 LLM。抛开模型、聊天记录和工具调用，它仍然可以运行一个普通的插件化应用。DSH 更像是 Cordis 在 Agent Harness 场景中的一次完整实现，而不是 Cordis 能力的全部边界。

这就引出了一个比“DSH 好不好用”更有意思的问题：**DeepSeek 接下来到底想做什么？**

它只是想给 V4 配一套官方 Harness，还是想把模型、Agent、工具、界面和第三方能力都纳入一套插件标准？现在下结论还太早。DSH 仍处于 developer preview，接口也在快速变化。但我们可以先做一件更具体的事：暂时拿掉 LLM，拿掉 System Prompt，拿掉 Tools，也拿掉 WebUI，看看剩下的最小结构到底是什么。

本文不会先讨论模型效果，也不会先分析那套复杂的系统提示词。我们从一个只会说“Hello”的时钟服务开始，沿着这个最小例子，拆开 DSH 最底层的运行逻辑。

## 先把 LLM 从 DSH 里拿掉

一个最直观的 Agent 架构通常是：

```text
WebUI -> Agent Loop -> LLM -> Tools
```

在这种结构中，UI、会话、模型调用和工具执行很容易逐渐耦合到同一套应用代码里。更换 WebUI、增加 TUI，或者同时运行多套 Agent 配置时，往往需要重新处理初始化顺序、依赖检查和资源清理。

Cordis 选择了另一种边界：它不负责定义 Agent 应该怎样思考，而是负责定义组件应该怎样运行。

用一句话概括它的运行模型：

> 所有可运行能力都通过 Plugin 进入系统；每次安装形成一个 Fiber；对外能力通过 Service 发布；临时资源由 Effect 托管；所有解析和生命周期都发生在 Context 中。

这也是本文所说的“一切皆插件”。它并不是说所有对象的 TypeScript 类型都是 `Plugin`，而是说 Agent Loop、模型接入、工具系统、提示词系统、UI 适配和基础设施，都可以作为可安装组件进入同一套运行时。

```text
Cordis 负责：
Plugin 如何安装
Service 如何发现
依赖何时满足
组件何时激活
资源何时释放
组件如何被配置和隔离

DSH 负责：
Agent 如何创建
Session 如何管理
Prompt、Tools、Skills 如何组合
Harness / Agent Loop 如何运行
不同 Agent 使用哪一套 preset
```

因此，LLM Loop 不属于 Cordis 核心并不是缺失，而是它刻意选择的架构边界。

![Cordis Runtime Demo 系统架构](./cordis-demo-architecture-v2.png)

## 先建立一张概念地图

Cordis 最重要的几个概念可以先这样理解：

| 概念 | 含义 |
| --- | --- |
| Context | 当前插件看到的运行环境，也是 Service 解析和隔离的入口 |
| Plugin | 一段可被安装的功能定义 |
| Fiber | 某个 Plugin 的一次安装实例及其运行状态 |
| Service | 某个 Fiber 向 Context 发布的命名能力 |
| Effect | Fiber 运行期间拥有、离开时必须清理的资源 |
| Typed Event | 通过 TypeScript 约束名称和参数的事件通信机制 |

它们之间的关系是：

```text
Plugin 定义
    |
    | ctx.plugin(plugin, config)
    v
Fiber 运行时实例
    |
    +-- 等待 inject 依赖
    +-- 执行 apply / Service 初始化
    +-- 发布 Service
    +-- 注册 Event Listener
    +-- 持有 Effect
    +-- 创建子 Fiber
    `-- 卸载时统一清理
```

接下来逐个展开。

## Context：组件运行在哪里

`Context` 不是聊天上下文，也不是 Prompt Context。它更接近一个带作用域的运行时视图。

插件通过 `ctx` 完成大部分操作：

```ts
ctx.plugin(SomePlugin)
ctx.get('someService')
ctx.on('some/event', listener)
ctx.emit('some/event', payload)
ctx.effect(register)
```

同一个根 Context 可以派生出不同子 Context。子 Context 可以继承父级能力，也可以通过 `isolate` 为某些 Service 建立不同的解析空间。

所以 Context 解决的不是“代码能不能调用某个对象”这么简单，而是：**当前插件应该看到哪个 Service 实例，它注册的资源属于谁，它处于哪一棵生命周期树中。**

## Plugin：可安装的功能定义

Plugin 是 Cordis 的基本安装单元。它可以是函数、对象或类。

```ts
const GreeterPlugin = {
  name: 'demo-greeter',
  inject: ['demoClock'],
  apply(ctx) {
    // 注册功能
  },
}
```

Plugin 也不等于 npm 包。npm 包是代码的发布方式；一个 npm 包可以导出多个 Plugin，本地文件同样可以导出 Plugin。

Plugin 主要回答两个问题：

1. 我依赖哪些能力？
2. 当依赖满足时，我要安装什么，并在退出时清理什么？

## Fiber：Plugin 的运行时实例

调用：

```ts
const fiber = ctx.plugin(GreeterPlugin)
```

返回的不是 GreeterPlugin 本身，而是这一次安装对应的 Fiber。

如果把 Plugin 类比成类或程序定义，Fiber 就更像一次实例化或一次受监督的运行。它记录：

- 当前 Context 和配置
- Plugin 的依赖
- `PENDING`、`LOADING`、`ACTIVE`、`UNLOADING` 等状态
- 当前 Fiber 拥有的 Effect
- 在它下面创建的子 Fiber
- 更新和卸载过程

同一个 Plugin 可以在不同 Context、不同配置下安装多次，因此可以产生多个 Fiber。

Fiber 也不是线程或协程。它并不提供 CPU 调度，而是提供**组件级的状态机、依赖管理和生命周期所有权**。

## Service：由 Fiber 发布的能力

普通 Plugin 可以执行逻辑、注册事件或创建连接，但不会自动出现在 Context 上。

Service 则会发布一个有名字的能力。例如：

```ts
class DemoClockService extends Service {
  constructor(ctx: Context) {
    super(ctx, 'demoClock')
  }

  greet(who: string) {
    return `Hello, ${who}`
  }
}
```

安装以后，其他插件可以声明：

```ts
inject: ['demoClock']
```

然后在依赖可用时调用：

```ts
ctx.demoClock.greet('Jack')
```

Plugin 和 Service 都使用 `ctx.plugin()` 安装，是因为 Service 本身也需要 Fiber 管理。区别在于，Service 的 Fiber 还会向 Context 注册一个可以被其他 Fiber 注入的能力。

```text
普通 Plugin：拥有生命周期，但不一定对外提供 API
Service Plugin：拥有生命周期，并向 Context 发布命名 API
```

Service 不一定无状态。数据库连接池、缓存、模型客户端和 Session Store 都天然带有状态。真正需要避免的是把某个 Agent 的临时状态裸露在共享 Service 字段中。共享状态应该封装在 Service 内部，Agent 私有状态则应按 `agentId`、`sessionId` 或 Scope 分区。

## Effect：把资源清理变成运行时保证

插件启动后经常会创建一些需要善后的资源：

- Event Listener
- timer
- WebSocket 或数据库连接
- 文件监听器
- 子进程
- 临时任务

这些资源如果只依靠开发者手工清理，很容易在插件重载或依赖失效后残留。

Cordis 用 Effect 表达“获得资源，同时登记清理方法”：

```ts
ctx.effect(() => {
  const timer = setInterval(tick, 60_000)

  return () => {
    clearInterval(timer)
  }
})
```

Effect 属于当前 Fiber。当 Fiber 卸载、失败或因为依赖消失而停止时，Cordis 会执行 disposer。

Effect 因此不是“插件产生了一个文件”这样的业务副作用，而是一个明确的资源所有权约定：**谁创建，谁登记；Fiber 退出，资源释放。**

## Typed Event：解耦调用者和处理者

Cordis 的事件在运行时仍然是普通事件总线，但可以通过 TypeScript module augmentation 约束事件名和参数：

```ts
declare module '@deepseek-ai/cordis' {
  interface Events {
    'demo/greet'(who: string): void
    'demo/complete'(): void
  }
}
```

这段声明只提供编译期类型，不会在运行时创建事件。

事件适合通知、广播和来源解耦。例如 Scenario 不必知道谁实现了 greeting，只需要发送：

```ts
ctx.emit('demo/greet', 'core application')
```

但 Event 不应该替代所有 Service 调用。如果调用方需要明确的返回值、错误语义或唯一处理者，直接注入 Service 通常更清晰。

## 一个最小例子：Service、Plugin 和 Fiber 如何协作

我们构建了一个不调用 LLM、也不需要 API Key 的最小示例。它只有三个主要角色。

`DemoClockService` 提供真正的能力：

```text
demoClock.greet(who)
```

`GreeterPlugin` 是一个组合器：

```text
依赖 demoClock
监听 demo/greet
收到事件后调用 demoClock.greet()
注册 heartbeat Effect
卸载时清理 listener 和 timer
```

`ScenarioPlugin` 则负责演示运行过程：

```text
先安装 GreeterPlugin
等待一段时间
安装 DemoClockService
发送 demo/greet
卸载 DemoClockService
再次安装新一代 DemoClockService
```

关键生命周期如下：

```text
安装 GreeterPlugin
        |
        v
缺少 demoClock
Greeter Fiber = PENDING
        |
        v
安装 DemoClockService
注册 demoClock
        |
        v
Cordis 发现依赖满足
Greeter Fiber = ACTIVE
        |
        v
Greeter 注册事件监听器和 heartbeat Effect
        |
        v
Scenario emit demo/greet
        |
        v
Greeter 调用 demoClock.greet()
```

这里的 `delay(providerDelayMs)` 没有业务意义，只是为了让使用者在终端中观察到 `PENDING -> ACTIVE` 的变化。

当第一代 DemoClockService 被卸载时，更能体现 Cordis 的价值：

```text
demoClock 消失
        |
        v
Greeter 依赖失效
        |
        v
Greeter ACTIVE -> UNLOADING -> PENDING
        |
        +-- 移除 demo/greet listener
        `-- 清理 heartbeat timer
```

安装第二代 DemoClockService 后，Greeter 又会重新进入 `ACTIVE` 并重新注册所需资源。

这让插件内部不必到处编写：

```ts
const service = ctx.get('demoClock')
if (!service) return
```

依赖可用性不再是每个调用点的临时判断，而是 Fiber 能否运行的前置条件。

## cordis.yml：用配置组装插件树

同一套组件还可以通过 YAML 组装：

```yaml
- id: demo-runtime
  name: cordis:group
  group: true
  isolate:
    demoClock: true
  config:
    - id: lifecycle-observer
      name: './src/lifecycle-observer.ts'

    - id: scenario
      name: './src/scenario.ts'
```

这里的 `cordis:group` 是 Loader 注册的 builtin 名称。`group: true` 表示它是一个包含子条目的配置节点。

`isolate.demoClock: true` 则为 `demoClock` 创建一个组内私有的 Service realm：组内的 Provider 和 Consumer 解析到同一个 Service 标识，组外 Context 解析到另一个标识。

需要特别注意：

```text
isolate 不会创建 Service
isolate 不会自动 inject Service
isolate 也不会自动隔离同名 Event
```

它只决定名为 `demoClock` 的 Service 应该在哪个解析空间中注册和查找。

## 从 Cordis 上升到 DSH：同一套插件如何成为 Agent preset

第二个示例复用了完全相同的 `DemoClockService` 和 `GreeterPlugin`，但不再由 Scenario 动态安装，而是在 `agent.cordis.yml` 中声明：

```yaml
- id: demo-runtime
  name: cordis:group
  group: true
  isolate:
    demoClock: true
  config:
    - id: clock-service
      name: '../../src/clock-service.ts'

    - id: greeter-plugin
      name: '../../src/greeter-plugin.ts'
```

负责加载它们的是 `AgentPresets`。`AgentPresets` 自己也是一个通过 Cordis 安装的 Service Plugin：

```ts
await ctx.plugin(AgentPresets, config).await()
```

安装完成后，宿主通过 `ctx.agentPresets` 使用 preset 发现、挂载和重组能力。

这一点说明了插件复用的关键：ClockService 和 GreeterPlugin 只依赖 Cordis 标准 API，并不知道自己运行在普通应用、Agent preset、WebUI 还是 TUI 中。变化的是上层组合方式，不是底层组件实现。

## Agent Scope：Agent 的运行时坐标

DSH 在 Cordis 之上又增加了 Scope。

Agent Scope 不是完整 Agent，它更接近一个 Agent 的运行时命名空间、可见性边界和生命周期边界。完整 Agent 通常还包括 Session、Driver、LLM Loop 和当前 Run 状态。

示例中创建了两个 Scope：

```ts
const firstAgent = createScope(ctx, { agent: 'alpha' })
const secondAgent = createScope(ctx, { agent: 'beta' })
```

然后将它们挂到同一个 `demo` preset：

```ts
await ctx.agentPresets.mount(firstAgent.ctx)
await ctx.agentPresets.mount(secondAgent.ctx, 'demo')
```

这里并不是把 Service 分别绑定到两个 Context，而是把两个 Agent Scope 的父级都关联到同一个 preset standing scope：

```text
demo preset standing scope
├── alpha Agent Scope
└── beta Agent Scope
```

同一个 preset 的插件树只安装一次。alpha 和 beta 通过 Scope 链看到 preset 注册的 Tools、Prompt Sections、Skills 和监听器，同时仍然可以拥有自己的局部注册项。

```text
alpha 的能力视图 = Global + demo preset + alpha 私有层
beta  的能力视图 = Global + demo preset + beta 私有层
```

alpha 看不到 beta 的私有层，beta 也看不到 alpha 的私有层。

这里还要区分两种机制：

```text
Cordis isolate：管理 Service 名称和实例的解析空间
DSH Scope：管理注册项可见性和 scoped event 路由
```

当前 demo 的 `demo/greet` 只是普通 Cordis typed event，并没有使用 DSH 的 scope carrier，因此不会自动按 alpha、beta 隔离。真正需要按 Agent 路由的事件，必须显式接入 DSH 的 scoped event 机制。Scope 提供了路由基础，但不会把任意事件自动改造成 Agent 私有事件。

示例中的 `demoClock` 位于 preset 内部的 isolate realm，因此 Agent Context 不能简单通过 `agentCtx.get('demoClock')` 找到它。`AgentPresets.serviceFor()` 会先确定 Agent 加入了哪个 standing preset，再从该 preset 的 Fiber 子树中寻找对应 Service。

同一个 preset 下的多个 Agent 得到的可能是不同的 traceable facade，但底层仍是同一个 standing Service 实例。这也再次提醒我们：Agent 私有状态不能随意放在共享 Service 的普通实例字段中。

## 这种机制带来了什么好处

第一，**生命周期被统一管理**。

Plugin、Service、事件监听器、timer 和连接都归属于 Fiber。组件退出时，不再依赖各模块自行约定清理顺序。

第二，**依赖关系变成运行时状态机**。

Service 不可用时，依赖插件进入 `PENDING`；Service 恢复后，插件自动重新激活。这比在每个调用点处理空值更系统。

第三，**能力和接入方式可以分离**。

一个模型 Service 可以同时被 Web API Plugin、TUI Plugin、Agent Loop Plugin 和定时任务 Plugin 使用。更换 UI 不需要重写模型、会话和工具能力。

第四，**同一组件可以被不同方式组合**。

它既可以由 TypeScript 代码动态安装，也可以由 `cordis.yml`、`agent.cordis.yml` 或 preset 组装。组件只关心依赖契约，不关心宿主如何发现它。

第五，**适合构建多 Agent 平台**。

Agent Scope、standing preset 和 scoped registry 可以让多个 Agent 共享一套能力模板，同时保留各自的覆盖层和事件边界。

第六，**故障恢复和热重组更自然**。

模型客户端、工具服务或配置发生替换时，依赖它们的 Fiber 可以按依赖图停用和恢复，而不是重启整个进程。

## 它的代价同样明显

首先是学习成本。Context、Fiber、Effect、Service、isolate 和 Scope 都涉及“边界”，但管理的又不是同一种边界。没有清晰的概念模型时，很容易把 Service 隔离和事件 Scope 混为一谈。

其次是调用链更间接。一次行为可能经过：

```text
Event -> Plugin -> Service -> Effect
```

排查问题时，需要同时观察事件监听器、Fiber 状态、Service realm 和 Scope 链。

第三，配置驱动会把一部分错误推迟到运行时。YAML 中的模块路径、依赖组合和 isolate 配置通常要等 Loader 真正执行后才能验证。

第四，`PENDING` 既是能力，也是风险。它允许 Consumer 先于 Provider 安装，但错误的依赖声明也可能让插件永久等待。如果负责创建 Service 的 Plugin 反过来静态 `inject` 这个 Service，还可能形成启动死锁。

第五，共享 Service 带来状态管理压力。standing preset 只安装一次，意味着同一 preset 下的多个 Agent 可能共享 Service 实例。Service 必须明确哪些状态是全局的，哪些需要按 Agent 或 Session 分区。

第六，Event 很容易被滥用。对于需要返回结果、错误处理和唯一调用目标的操作，直接注入 Service 通常比广播事件更容易理解。

最后，对于只有一个 Agent Loop、几个工具和固定 UI 的小型应用，这套运行时可能显得过重。它解决的是动态组合、长期演进和多实例隔离问题，而不是让简单函数调用变得更简单。

## 谁真正需要这样的 Harness

如果应用始终只有一个模型、一个 Agent Loop 和一个入口，自研一套简单 Harness 往往已经足够。

Cordis 和 DSH 更适合另一类问题：

- 同时存在 WebUI、TUI、API 和后台任务
- 不同 Agent 使用不同 Prompt、Tools 和 Skills 组合
- 模型、存储和工具服务需要动态替换
- 插件需要热更新、故障恢复和严格清理
- 子 Agent 需要继承父 Agent 的同一代能力组合
- 希望第三方组件遵循统一接入和生命周期契约

因此，它的竞争对象并不只是“另一家公司提供的 Agent Harness”。更准确地说，它想提供的是 Agent 应用内部的模块运行标准。

其他团队是否愿意采用，取决于这个标准能否带来足够丰富的插件生态、稳定的契约和可接受的调试成本。仅有抽象并不会自动形成平台价值，真正决定它能否被外部使用的，是组件复用能否超过引入框架的复杂度。

## 结语

回到“一切皆插件”这句话。

Cordis 的价值不在于把所有代码都包装成 Plugin，而在于让所有长期运行的能力服从同一套规则：

```text
Plugin 描述要运行什么
Fiber 记录它正在怎样运行
Service 描述它向外提供什么
Effect 描述退出时必须清理什么
Context 决定它在哪里运行和看到什么
Scope 决定它代表哪个 Agent、继承哪套能力
```

在这个模型中，Agent Loop 不再是不可替换的应用中心，而只是组合中的一个组件。WebUI 可以换成 TUI，模型可以替换，工具和 Prompt 可以按 preset 重组，而底层 Service 不必随每一种接入方式重新实现。

这就是 DSH 架构最值得关注的地方：**它尝试把 Agent 从一段固定流程，变成一套可以被组合、监督、隔离和替换的运行时组件。**
