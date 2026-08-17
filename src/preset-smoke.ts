import { fileURLToPath } from 'node:url'
import AgentPresets from '@deepseek-ai/dsh-agent-presets'
import { createScope } from '@deepseek-ai/dsh-scope'
import './contracts.ts'
import { createRuntime } from './runtime.ts'

const ctx = await createRuntime()
const presetRoot = fileURLToPath(new URL('../presets/', import.meta.url))
const firstAgent = createScope(ctx, { agent: 'alpha' })
const secondAgent = createScope(ctx, { agent: 'beta' })

console.log('=== DSH agent-preset demo ===')

try {
  await ctx.plugin(AgentPresets, {
    default: 'demo',
    roots: [{ path: presetRoot, trust: 'user' }],
    includeUserRoot: false,
  }).await()

  const presets = await ctx.agentPresets.list()
  const preset = presets.at(0)
  if (!preset) throw new Error('the demo preset was not discovered')
  console.log(`[preset] discovered ${preset.id}: ${preset.name}`)
  console.log(`[preset] ${preset.description}`)

  await ctx.agentPresets.mount(firstAgent.ctx)
  await ctx.agentPresets.mount(secondAgent.ctx, 'demo')
  console.log(`[scope] alpha -> ${ctx.agentPresets.composedPreset(firstAgent.ctx)}`)
  console.log(`[scope] beta  -> ${ctx.agentPresets.composedPreset(secondAgent.ctx)}`)

  const firstService = ctx.agentPresets.serviceFor({ ctx: firstAgent.ctx }, 'demoClock')
  const secondService = ctx.agentPresets.serviceFor({ ctx: secondAgent.ctx }, 'demoClock')
  console.log(`[scope] root sees demoClock = ${String(ctx.get('demoClock'))}`)
  console.log(`[scope] service reads return separate traceable facades = ${firstService !== secondService}`)
  console.log(`[scope] both facades refer to one standing instance = ${firstService?.startedAt === secondService?.startedAt}`)

  if (!firstService || !secondService) throw new Error('the isolated demoClock service was not mounted')
  if (firstService.startedAt !== secondService.startedAt) {
    throw new Error('agents on the same preset did not join one standing composition')
  }
  console.log(`[service] ${firstService.greet('preset service lookup')}`)
  firstAgent.ctx.emit('demo/greet', 'agent alpha')
  secondAgent.ctx.emit('demo/greet', 'agent beta')

  await firstAgent.dispose()
  console.log('[scope] alpha disposed; beta remains composed')
  console.log(`[service] ${secondService?.greet('surviving agent')}`)
} finally {
  await secondAgent.dispose()
  console.log('[preset] disposing root context and standing preset')
  await ctx.fiber.dispose()
  console.log('[preset] root disposal completed')
}
