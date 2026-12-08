import { describe, expect, it } from 'vitest'
import { scenarios, scenarioVariant } from './scenarios'
import { answerLines, shellFor } from './session'
import { CheckCtx } from './types'

describe('连续场景的判题', () => {
  for (const base of scenarios) {
    it.each([0, 1, 2, 11])(`${base.id} · 复习批次 %i`, (attempt) => {
      const ch = scenarioVariant(base, attempt)
      if (attempt) {
        expect(ch.answer).not.toBe(base.answer)
        const oldRun = shellFor(ch)
        const results = answerLines(base).map(line => oldRun.run(line))
        const stale = new CheckCtx(oldRun, results[results.length - 1], results.flatMap(r => r.commands))
        expect(ch.check(stale)).toBe(false)
      }
      const sh = shellFor(ch)
      const all: string[][] = []
      const run = (line: string) => {
        const result = sh.run(line)
        all.push(...result.commands)
        return new CheckCtx(sh, result, all)
      }
      const steps = ch.steps!
      let ctx = run('pwd')
      expect(steps.every(step => !step.check(ctx))).toBe(true)
      const lines = answerLines(ch)
      expect(lines).toHaveLength(steps.length)
      for (const [index, line] of lines.entries()) {
        expect(steps[index].check(ctx), '尚未执行本阶段命令').toBe(false)
        expect(steps[index].hints[2]).toBe(line)
        ctx = run(line)
        expect(ctx.last.exitCode, line).toBe(0)
        expect(steps[index].check(ctx), line).toBe(true)
        expect(ch.check(ctx)).toBe(index === steps.length - 1)
      }
      const evidence: Record<string, [string, number]> = {
        'scenario-report-recovery': ['cause.log', 0],
        'scenario-unapproved-listener': ['alert.log', 1],
        'scenario-gateway-incident': ['origin.log', 1],
      }
      const [report, evidenceStep] = evidence[ch.id]
      expect(ch.check(run('rm ' + report))).toBe(false)
      expect(ch.check(run(lines[evidenceStep]))).toBe(true)
      if (ch.id === 'scenario-gateway-incident') {
        expect(ch.check(run('sudo systemctl stop nginx')), '正常业务仍需监听').toBe(false)
        expect(ch.check(run('sudo systemctl start nginx'))).toBe(true)
        expect(ch.check(run('sudo rm /etc/node-agent/managed.d/gateway.json')), '正常策略仍需保留').toBe(false)
      }
    })
  }
})
