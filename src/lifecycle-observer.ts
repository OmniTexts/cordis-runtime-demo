import type { Context, Fiber } from '@deepseek-ai/cordis'

const STATE_NAMES = [
  'PENDING',
  'LOADING',
  'ACTIVE',
  'FAILED',
  'DISPOSED',
  'UNLOADING',
] as const

function stateName(state: number): string {
  return STATE_NAMES[state] ?? `UNKNOWN(${state})`
}

function isDemoFiber(fiber: Fiber): boolean {
  return fiber.name.startsWith('demo-') || fiber.name === 'DemoClockService'
}

export default {
  name: 'demo-lifecycle-observer',
  apply(ctx: Context) {
    ctx.on('internal/status', (fiber, previous) => {
      if (!isDemoFiber(fiber)) return
      console.log(`[fiber] ${fiber.name}: ${stateName(previous)} -> ${stateName(fiber.state)}`)
    }, { global: true })
  },
}
