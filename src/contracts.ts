import type { DemoClockService } from './clock-service.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    demoClock: DemoClockService
  }

  interface Events {
    'demo/greet'(who: string): void
    'demo/complete'(): void
  }
}

export {}
