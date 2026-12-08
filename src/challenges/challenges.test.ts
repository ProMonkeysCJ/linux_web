import { describe, it, expect } from 'vitest'
import { challenges } from './data'
import { shellFor, answerLines } from './session'
import { CheckCtx } from './types'

describe('every challenge is solvable by its answer', () => {
  // Vim 题由 vim.test.ts 用 VimSession 单独验证
  for (const ch of challenges.filter((c) => !c.vimKeys)) {
    it(ch.id, () => {
      const sh = shellFor(ch)
      const all: string[][] = []
      let passed = false
      const lines = answerLines(ch)
      // 不做任何事时不应该直接通过
      const idle = sh.run('true_noop_cmd')
      expect(ch.check(new CheckCtx(sh, idle, [])), 'passes without doing anything').toBe(false)
      for (const [k, l] of lines.entries()) {
        const r = sh.run(l)
        if (ch.answerVia && k === lines.length - 1) r.via = ch.answerVia
        all.push(...r.commands)
        if (ch.check(new CheckCtx(sh, r, all))) passed = true
      }
      expect(passed, `answer: ${lines.join(' ; ')}`).toBe(true)
    })
  }
  it('ids unique', () => {
    expect(new Set(challenges.map((c) => c.id)).size).toBe(challenges.length)
  })
})
