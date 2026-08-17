import type { Context, Fiber, Plugin } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import DemoClockService from './clock-service.ts'
import GreeterPlugin from './greeter-plugin.ts'

interface ScenarioConfig {
  greeting: string
  providerDelayMs: number
  outageMs: number
}

const ScenarioConfig = Schema.object({
  greeting: Schema.string().default('Hello from Cordis'),
  providerDelayMs: Schema.number().min(0).default(40),
  outageMs: Schema.number().min(0).default(40),
})

const STATE_NAMES = ['PENDING', 'LOADING', 'ACTIVE', 'FAILED', 'DISPOSED', 'UNLOADING'] as const

function stateOf(fiber: Fiber): string {
  return STATE_NAMES[fiber.state] ?? `UNKNOWN(${fiber.state})`
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

const Scenario: Plugin.Object<ScenarioConfig> = {
  name: 'demo-scenario',
  // Schemastery implements Standard Schema at runtime, but its declaration
  // intentionally erases the input/output generic on `~standard`.
  Config: ScenarioConfig as NonNullable<Plugin.Object<ScenarioConfig>['Config']>,
  async apply(ctx, config) {
    console.log('\n[scenario] 1. install the consumer before its required service')
    const consumer = ctx.plugin(GreeterPlugin)
    console.log(`[scenario] consumer fiber = ${stateOf(consumer)}`)

    await delay(config.providerDelayMs)

    console.log('\n[scenario] 2. install service generation 1')
    const firstProvider = ctx.plugin(DemoClockService, {
      greeting: config.greeting,
      generation: 1,
    })
    await Promise.all([firstProvider.await(), consumer.await()])
    console.log(`[scenario] consumer fiber = ${stateOf(consumer)}`)
    console.log(`[scenario] live effects = ${JSON.stringify(consumer.getEffects())}`)
    ctx.emit('demo/greet', 'core application')

    console.log('\n[scenario] 3. dispose the provider')
    await firstProvider.dispose()
    await consumer.await()
    console.log(`[scenario] provider fiber = ${stateOf(firstProvider)}`)
    console.log(`[scenario] consumer fiber = ${stateOf(consumer)}`)

    await delay(config.outageMs)

    console.log('\n[scenario] 4. install service generation 2')
    const secondProvider = ctx.plugin(DemoClockService, {
      greeting: config.greeting,
      generation: 2,
    })
    await Promise.all([secondProvider.await(), consumer.await()])
    console.log(`[scenario] consumer fiber = ${stateOf(consumer)}`)
    ctx.emit('demo/greet', 'restored application')

    console.log('\n[scenario] 5. ask the root application to shut down')
    ctx.emit('demo/complete')
  },
}

export default Scenario
