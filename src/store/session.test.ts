import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { answerLines } from '../challenges/session'
import { today, useProgress } from './progress'
import { useSession } from './session'

vi.hoisted(() => {
  const data = new Map<string, string>()
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
    },
  })
})
afterAll(() => vi.unstubAllGlobals())

const state = useSession.getState
const progress = useProgress.getState
const run = (line: string) => state().run(line)

beforeEach(() => {
  progress().resetAll()
  state().start(null, 'free')
})

describe('会话中的复习题', () => {
  it('重置沿用当前题面，重新进入按已结算次数生成题面', () => {
    const id = 'mkdir-basic'
    state().start(id, 'library')
    const original = state().challenge!
    run(original.answer)
    expect(state().solved).toBe(true)

    state().reset()
    expect(state().challenge?.task).toBe(original.task)
    expect(state().solved).toBe(false)

    state().start(id, 'library')
    const firstReview = state().challenge!
    expect(firstReview.answer).not.toBe(original.answer)
    run(original.answer)
    expect(state().solved).toBe(false)

    state().reset()
    expect(state().challenge?.answer).toBe(firstReview.answer)
    state().start(null, 'free')
    state().start(id, 'library')
    expect(state().challenge?.answer).toBe(firstReview.answer)
    run(firstReview.answer)
    expect(state().solved).toBe(true)
    expect(progress().records[id].passes).toBe(2)

    state().start(id, 'library')
    expect(state().challenge?.answer).not.toBe(firstReview.answer)
  })
})

describe('会话中的多步场景', () => {
  it('保留最重的提示评级，只在通关时记一次成绩', () => {
    const id = 'scenario-unapproved-listener'
    state().start(id, 'library')
    const lines = answerLines(state().challenge!)
    const previousWins = state().wins
    for (const [i, line] of lines.entries()) {
      expect(state().completedSteps).toBe(i)
      expect(state().hintLevel).toBe(0)
      expect(state().revealed).toBe(false)
      expect(progress().records[id]).toBeUndefined()
      if (i === 0) state().hint()
      if (i === 1) state().reveal()
      if (i === 2) state().hint()
      run(line)
      expect(state().solved).toBe(i === lines.length - 1)
    }
    run('pwd')
    state().vimEvents(['quit'])
    expect(state().completedSteps).toBe(lines.length)
    expect(state().stepHistory.map(entry => entry.command)).toEqual(lines)
    expect(state().wins).toBe(previousWins + 1)
    expect(progress().records[id]).toMatchObject({ best: 'revealed', fails: 1, passes: 0 })
    expect(progress().days[today()]).toEqual([id])
  })

  it('按执行顺序保留推进与回退命令，重置和切题时清空', () => {
    const id = 'scenario-report-recovery'
    state().start(id, 'library')
    const lines = answerLines(state().challenge!)
    const firstTwo = lines.slice(0, 2).join(' && ')
    run(firstTwo)
    run('pwd')
    run('rm ~/cause.log')
    run(lines[0])
    expect(state().stepHistory).toMatchObject([
      { from: 0, to: 2, command: firstTwo },
      { from: 2, to: 0, command: 'rm ~/cause.log' },
      { from: 0, to: 2, command: lines[0] },
    ])
    state().reset()
    expect(state().stepHistory).toEqual([])
    run(lines[0])
    state().start('mkdir-basic', 'library')
    run(state().challenge!.answer)
    expect(state().stepHistory).toEqual([])
  })

  it('提前处置最后一步时仍需补齐之前的调查', () => {
    const id = 'scenario-unapproved-listener'
    state().start(id, 'library')
    const lines = answerLines(state().challenge!)
    run(lines[3])
    expect(state().completedSteps).toBe(0)
    expect(state().solved).toBe(false)
    expect(progress().records[id]).toBeUndefined()
    for (const line of lines.slice(0, 3)) run(line)
    expect(state().solved).toBe(true)
    expect(state().completedSteps).toBe(lines.length)
  })

  it('损坏已完成步骤的产物时退回对应步骤，修复后继续', () => {
    const id = 'scenario-report-recovery'
    state().start(id, 'library')
    const lines = answerLines(state().challenge!)
    run(lines[0])
    run(lines[1])
    expect(state().completedSteps).toBe(2)
    run('rm ~/cause.log')
    expect(state().completedSteps).toBe(0)
    run(lines[2])
    run(lines[3])
    expect(state().solved).toBe(false)
    expect(progress().records[id]).toBeUndefined()
    run(lines[0])
    expect(state().completedSteps).toBe(4)
    expect(state().solved).toBe(true)
  })
})

describe('题库连续练习', () => {
  it('每日五题结束后，next 仍按题库顺序进入同主题下一题', async () => {
    progress().ensureDaily()
    const daily = progress().daily
    for (const id of daily.ids) progress().grade(id, 'perfect')
    state().start('vim-force-quit', 'library')
    run('vim config.yaml')
    state().vimEvents(['normal:dd', 'quit!'])
    expect(state().solved).toBe(true)
    run('next')
    await Promise.resolve()
    expect(state()).toMatchObject({ mode: 'library', challengeId: 'vim-insert-wq', browsing: false, solved: false })
    expect(progress().daily.ids).toEqual(daily.ids)
  })

  it('保留筛选后的顺序，最后一题完成后回题库', () => {
    const group = ['mkdir-basic', 'touch-files']
    state().start(group[0], 'library', group)
    state().next()
    expect(state().challengeId).toBe(group[0])
    run(state().challenge!.answer)
    state().next()
    expect(state().challengeId).toBe(group[1])
    state().reset()
    run(state().challenge!.answer)
    state().next()
    expect(state().browsing).toBe(true)
  })
})
