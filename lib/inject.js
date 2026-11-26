// 把当前会话选中的动态指令注入系统提示。
//
// 挂在根作用域（不绑定预设）：任何会话都能用，是否注入由「该会话有没有选中的指令」决定。

import { renderInstructions } from './store.js'

export const inject = ['systemPrompt']

export function apply(ctx) {
  ctx.systemPrompt.section({
    // 排在「通用规则」之后，避免动态指令被通用规则盖住。
    name: 'session:dynamic-instructions',
    order: 950,
    interpolate: false,
    text: (context) => {
      const sessionId = context?.session?.id
      if (!sessionId) return ''
      try {
        return renderInstructions(sessionId)
      } catch {
        // 配置读取异常时宁可不注入，也不要打断本次请求。
        return ''
      }
    },
  })
}
