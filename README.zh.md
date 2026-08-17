# Cordis Runtime 最小可运行示例

这是一个不调用 LLM、也不需要 API Key 的教学项目。它用 npm 发布包走通两条真实链路：

1. 纯 Cordis：`Context -> Loader -> Include -> Group -> Plugin/Service/Fiber/Effect`
2. DSH preset：`AgentPresets -> preset.yml -> agent.cordis.yml -> standing scope -> agent scope`

项目不引用 `deepseek-harness` 仓库中的本地 workspace 包。`package.json` 中所有第三方依赖均为精确版本的 npm 包，`package-lock.json` 中的 tarball 也来自 npm registry。`src/` 下的相对路径只是这个示例自身编写的插件代码。

## 运行

```bash
git clone https://github.com/OmniTexts/cordis-runtime-demo.git
cd cordis-runtime-demo
nvm use
npm install
npm run typecheck
npm run demo
```

`.nvmrc` 固定为 Node `22.22.1`。可以分别执行：

```bash
npm run demo:core
npm run demo:preset
```

## 系统结构

![Cordis Runtime Demo 系统架构](./docs/cordis-demo-architecture-v2.png)

```mermaid
flowchart TB
  Main[main.ts] --> Runtime[createRuntime]
  Runtime --> Context["Cordis Context<br/>服务解析 + 事件 + 生命周期入口"]
  Context --> Loader["Loader Service<br/>解析插件名称和配置树"]
  Context --> Include["Include Plugin<br/>读取 cordis.yml"]
  Include --> Group["cordis:group<br/>建立插件子树和 isolate realm"]
  Group --> Observer[Lifecycle Observer Plugin]
  Group --> Scenario[Scenario Plugin]
  Scenario --> Provider["DemoClockService<br/>provide: demoClock"]
  Scenario --> Consumer["Greeter Plugin<br/>inject: demoClock"]
  Consumer --> Event[typed event listener]
  Consumer --> Effect["Effect<br/>定时器 + disposer"]

  PresetMain[preset-smoke.ts] --> Presets[AgentPresets Service]
  Presets --> Metadata[preset.yml]
  Presets --> Composition[agent.cordis.yml]
  Composition --> Standing["demo standing scope<br/>组合只挂载一次"]
  Standing --> Alpha[alpha agent scope]
  Standing --> Beta[beta agent scope]
```

关键边界是：Cordis 本身不包含 Agent loop。它提供的是组合与生命周期运行时；`AgentPresets` 和 `dsh-scope` 是 DSH 在其上构建的 Agent 组合机制。

## 六个核心概念

| 概念 | 在本例中的对象 | 准确定义 |
| --- | --- | --- |
| Context | `ctx` | 当前插件看到的运行时视图；服务解析、事件监听、插件挂载和隔离信息都从这里进入。它不是聊天上下文本身。 |
| Plugin | `GreeterPlugin`、`Scenario` | 可挂载的代码单元，入口可以是函数、对象或类。挂载一次会产生一个 Fiber。 |
| Service | `DemoClockService`、`Loader`、`AgentPresets` | 以名字注册到 Context 的长期能力。消费者通过 `inject` 声明依赖；依赖不存在时不会启动。 |
| Fiber | 每次 `ctx.plugin(...)` 的返回值 | 某次插件挂载的生命周期实例，记录父子关系、依赖、状态和 Effect。它比“线程”更接近受监督的组件实例。 |
| Effect | event listener、heartbeat timer | 归 Fiber 所有的资源及其清理函数。Effect 不等于生成的文件；文件句柄、定时器、订阅或临时资源只有注册了 disposer 才进入 Cordis 的 Effect 生命周期。 |
| typed event | `demo/greet`、`demo/complete` | 运行时仍是事件，但通过 TypeScript module augmentation 约束事件名和参数。 |

`Scope` 是 DSH 的上层机制：它给注册项和事件附加作用域键，并支持父作用域关系。这里两个 agent scope 都被链接到同一个 preset standing scope，因此能看到该 preset 的能力，而根 Context 看不到被 `isolate` 隔离的 `demoClock`。

## 核心流程

`npm run demo:core` 有意先安装消费者，再安装服务：

```text
Greeter Fiber: PENDING（缺少 demoClock）
        |
        v
DemoClockService: ACTIVE
        |
        v
Greeter Fiber: LOADING -> ACTIVE
        |
        v
注册 typed event listener 和 heartbeat Effect
        |
        v
卸载 DemoClockService
        |
        v
Greeter: UNLOADING -> 清理 listener/timer -> PENDING
        |
        v
安装第二代 DemoClockService -> Greeter 自动恢复 ACTIVE
```

这说明 Fiber 不是整个 runtime，而是 runtime 管理的一个插件实例。服务依赖决定 Fiber 能否激活；Effect 则确保它停止或重新等待时释放资源。

## 三类配置文件

| 文件 | 作用 | 是否直接运行插件 |
| --- | --- | --- |
| `cordis.yml` | 纯 Cordis 应用的根配置树，由 `Include` 读取 | 是 |
| `presets/demo/preset.yml` | preset 的名称、说明和排序等发现元数据 | 否 |
| `presets/demo/agent.cordis.yml` | 这个 preset 真正挂载的插件组合 | 是 |

`cordis:group` 是 Loader 注册的 builtin 名称，不是 npm 包名。配置中的：

```yaml
name: cordis:group
group: true
isolate:
  demoClock: true
```

分别表示使用 group 插件、把该条目视为包含子条目的配置树节点，并为 `demoClock` 创建组内私有的服务 realm。组内 provider 和 consumer 解析到同一 realm，组外 Context 则无法直接获得这个服务。

## Preset 为何只注册一次服务

`npm run demo:preset` 创建 `alpha`、`beta` 两个 scope，然后把它们组合到同一个 `demo` preset。`AgentPresets` 为每个 preset 维护 standing composition：同一个 preset 的插件树只挂载一次，agent 通过 scope 父链接加入它。

示例中服务注册日志因此只有一次。两次 `serviceFor()` 读取会得到不同的 Cordis traceable facade，使方法调用绑定到各自调用上下文；它们背后的 `startedAt` 对象相同，证明底层仍是同一个 standing service 实例。释放一个 agent scope 不会卸载 standing composition，整个根 Fiber 退出时才统一清理。

## 文件导航

| 文件 | 观察重点 |
| --- | --- |
| `src/runtime.ts` | 创建 Context，安装 npm Loader，注册 `group`/`include` builtins |
| `src/clock-service.ts` | Service 注册与配置 schema |
| `src/greeter-plugin.ts` | `inject`、typed event、Effect 与 disposer |
| `src/scenario.ts` | Fiber 的 PENDING/ACTIVE/DISPOSED 切换 |
| `src/contracts.ts` | Context service 和 Events 的类型扩展 |
| `src/preset-smoke.ts` | preset 发现、standing mount、scope 链与隔离服务读取 |

这个示例的下一层扩展点可以是把 `GreeterPlugin` 换成真正的 Agent loop，或在同一个 `agent.cordis.yml` 中继续加入 SystemPrompt、ToolRuntime、Session 等 DSH 服务；Cordis 核心不需要随之改变。
