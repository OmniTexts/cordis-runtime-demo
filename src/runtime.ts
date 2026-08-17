import { Context } from '@deepseek-ai/cordis'
import Group from '@deepseek-ai/cordis-plugin-group'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'

export async function createRuntime(): Promise<Context> {
  const ctx = new Context()
  const baseUrl = new URL('../', import.meta.url).href
  ctx.baseUrl = baseUrl

  await ctx.plugin(Loader, { baseUrl }).await()
  ctx.loader.builtins.group = Group
  ctx.loader.builtins.include = Include
  return ctx
}
