import { describe, expect, it } from 'vitest'
import { challengeMap, challenges } from './data'
import { answerLines, shellFor } from './session'
import { CheckCtx } from './types'
import { VimSession, parseKeys } from '../engine/vim'
import { variantFor } from './variants'

describe('review variants', () => {
  const supported = challenges.filter(ch => variantFor(ch, 1) !== ch)
  it('provides a review variant for each built-in challenge', () => {
    expect(challenges.filter(ch => variantFor(ch, 1) === ch).map(ch => ch.id)).toEqual([])
  })

  it('preserves the first encounter and supports custom exercises', () => {
    for (const ch of challenges) expect(variantFor(ch, 0)).toBe(ch)
    const custom = { ...challengeMap['pwd-where'], id: 'custom-exercise' }
    expect(variantFor(custom, 2)).toBe(custom)
    for (const track of ['general', 'ops', 'security'] as const) {
      expect(supported.some(ch => (ch.tracks ?? ['general']).includes(track))).toBe(true)
    }
  })

  for (const base of supported) {
    it(base.id, () => {
      const snapshot = JSON.stringify(base)
      for (const attempt of [1, 2, 5, 29]) {
        const ch = variantFor(base, attempt)
        expect(ch.id).toBe(base.id)
        expect(JSON.stringify(ch)).toBe(JSON.stringify(variantFor(base, attempt)))
        expect(JSON.stringify(ch)).not.toBe(JSON.stringify(variantFor(base, attempt - 1)))
        const sh = shellFor(ch)
        const idle = sh.run('true')
        expect(ch.check(new CheckCtx(sh, idle, []))).toBe(false)
        const all: string[][] = []
        const vimLog: string[] = []
        if (ch.history) sh.history = [...ch.history]
        let passed = false
        for (const line of answerLines(ch)) {
          const result = sh.run(line)
          all.push(...result.commands)
          if (ch.answerVia) {
            expect(ch.history).toContain(line)
            expect(ch.check(new CheckCtx(sh, result, all)), 'plain typing must not pass').toBe(false)
            result.via = ch.answerVia
          }
          if (ch.vimKeys && result.vim) {
            const editor = new VimSession({
              ...result.vim, rows: 24, cols: 80,
              onSave: (path, content) => { sh.writeFile(path, content); return null },
            })
            editor.feed(parseKeys(ch.vimKeys))
            expect(editor.done, ch.vimKeys).toBe(true)
            vimLog.push(...editor.log)
          }
          passed ||= ch.check(new CheckCtx(sh, result, all, vimLog))
          if (['vim-block-prefix', 'vim-macro', 'vim-mark', 'vim-named-register'].includes(ch.id)) {
            expect(ch.check(new CheckCtx(sh, result, all, ['quit'])), 'exercise requires the technique event').toBe(false)
          }
        }
        expect(passed, ch.answer).toBe(true)
      }
      expect(JSON.stringify(base)).toBe(snapshot)
    })
  }

  it('rejects the previous file name, IP and PID', () => {
    for (const [id, command] of [
      ['mkdir-basic', 'mkdir test'],
      ['sec-ssh-top-ip', 'echo 103.145.13.9 > attacker.txt'],
      ['ops-port-owner', 'echo 2201 > pid.txt'],
    ]) {
      const ch = variantFor(challengeMap[id], 1)
      const sh = shellFor(ch)
      const result = sh.run(command)
      expect(ch.check(new CheckCtx(sh, result, result.commands))).toBe(false)
    }
  })
})
