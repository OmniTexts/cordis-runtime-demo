import { Service, type Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'

export interface ClockConfig {
  greeting: string
  generation: number
}

export const ClockConfig = Schema.object({
  greeting: Schema.string().default('Hello'),
  generation: Schema.number().default(1),
})

export class DemoClockService extends Service {
  static Config = ClockConfig

  readonly startedAt = new Date()

  constructor(ctx: Context, readonly config: ClockConfig) {
    super(ctx, 'demoClock')
    console.log(`[service] generation ${config.generation} registered`)
  }

  greet(who: string): string {
    return `${this.config.greeting}, ${who}! (generation ${this.config.generation})`
  }
}

export default DemoClockService
