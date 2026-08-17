import type { Context, Plugin } from '@deepseek-ai/cordis'

const GreeterPlugin: Plugin.Object<void> = {
  name: 'demo-greeter',
  inject: ['demoClock'],
  apply(ctx: Context) {
    console.log('[plugin] greeter activated; demoClock is available')

    ctx.on('demo/greet', (who) => {
      console.log(`[event] ${ctx.demoClock.greet(who)}`)
    })

    ctx.effect(() => {
      const heartbeat = setInterval(() => {}, 60_000)
      console.log('[effect] heartbeat acquired')
      return () => {
        clearInterval(heartbeat)
        console.log('[effect] heartbeat released')
      }
    }, 'demo heartbeat')

    return () => {
      console.log('[plugin] greeter disposer completed')
    }
  },
}

export default GreeterPlugin
