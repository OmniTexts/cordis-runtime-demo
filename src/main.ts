import Include from '@deepseek-ai/cordis-plugin-include'
import './contracts.ts'
import { createRuntime } from './runtime.ts'

const ctx = await createRuntime()
let complete!: () => void
const completed = new Promise<void>(resolve => {
  complete = resolve
})
ctx.on('demo/complete', complete)

console.log('=== Pure Cordis lifecycle demo ===')
console.log('[boot] loading ./cordis.yml through the published Include plugin')

try {
  const composition = ctx.plugin(Include, {
    path: './cordis.yml',
    enableLogs: false,
  })
  await Promise.all([composition.await(), completed])
} finally {
  console.log('\n[boot] disposing the root fiber')
  await ctx.fiber.dispose()
  console.log('[boot] root disposal completed')
}
