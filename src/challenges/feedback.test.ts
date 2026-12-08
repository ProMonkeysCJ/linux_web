import { describe, it, expect } from 'vitest'
import { challengeMap, challenges } from './data'
import { shellFor } from './session'
import { computeExpected, diagnose, describeText, describeMode, snapshot } from './feedback'
import * as vim from '../engine/vim'
import type { Challenge } from './types'

/** 模拟学员：执行若干命令，返回「只看最后一条命令改动」的诊断和完整诊断 */
function attempt(id: string, lines: string[], step?: number) {
  const ch = challengeMap[id] as Challenge
  const exp = computeExpected(ch, step, vim)!
  expect(exp, `${id} 应该能算出参考状态`).toBeTruthy()
  const sh = shellFor(ch)
  let auto: ReturnType<typeof diagnose> = []
  for (const l of lines) {
    const before = snapshot(sh.root)
    const sysBefore = JSON.stringify(sh.sys)
    const r = sh.run(l)
    const after = snapshot(sh.root)
    const changed = new Set<string>()
    for (const p of new Set([...before.keys(), ...after.keys()])) if (JSON.stringify(before.get(p)) !== JSON.stringify(after.get(p))) changed.add(p)
    auto = diagnose(ch, exp, sh, { changed, sysChanged: JSON.stringify(sh.sys) !== sysBefore, last: r })
    ;(sh as unknown as { _last: unknown })._last = r
  }
  const full = diagnose(ch, exp, sh, { last: (sh as unknown as { _last: never })._last })
  return { auto: auto.map((i) => i.text), full: full.map((i) => i.text), kinds: full.map((i) => i.kind) }
}

describe('文本差异描述', () => {
  it('不泄露答案，只描述差在哪', () => {
    expect(describeText('17 users.txt\n', '17\n')).toBe('只需要数字，多了「users.txt」')
    expect(describeText('a\nb\na\nb\n', 'a\nb\n')).toContain('重复了 2 遍')
    expect(describeText('b\na\n', 'a\nb\n')).toBe('内容都对了，但顺序和要求不一样')
    expect(describeText('hello\n', 'hello linux\n')).toContain('内容不完整')
    expect(describeText('', 'x\n')).toBe('是空的')
    expect(describeText('a\n', 'a\nb\nc\n')).toBe('有 1 行，应该有 3 行')
  })
  it('权限差异', () => {
    expect(describeMode(0o664, 0o755)).toBe('还缺少所有者的执行权限（u+x）、所属组的执行权限（g+x）、其他人的执行权限（o+x）；多出了所属组的写权限（g-w）')
  })
})

describe('自动反馈', () => {
  it('写入内容不对', () => {
    const r = attempt('echo-write', ['echo hello > hello.txt'])
    expect(r.auto[0]).toBe('~/hello.txt 内容不完整（你写的是「hello」）')
  })
  it('用 > 覆盖了原文件 / 追加了两次', () => {
    expect(attempt('echo-append', ["echo '4. 练习 grep' > todo.txt"]).auto[0]).toBe('~/todo.txt 原来的内容被覆盖了（追加要用 >>，> 会先清空文件再写入）')
    expect(attempt('echo-append', ["echo '4. 练习 grep' >> todo.txt", "echo '4. 练习 grep' >> todo.txt"]).auto[0]).toContain('执行了两次')
  })
  it('该写个数却写了匹配到的行', () => {
    expect(attempt('grep-count', ["grep 'logged in' app.log > logins.txt"]).auto[0]).toBe('~/logins.txt 只需要一个数字，你写入了 3 行内容（只要个数，比如 grep -c 或 | wc -l）')
  })
  it('文件名打错', () => {
    const r = attempt('mv-rename', ['mv draft.txt fianl.txt'])
    expect(r.auto).toContain('你创建的是 ~/fianl.txt，题目要求的名字是 ~/final.txt')
  })
  it('权限给错', () => {
    expect(attempt('chmod-x', ['chmod g+x deploy.sh']).auto[0]).toBe('~/deploy.sh 的权限还缺少所有者的执行权限（u+x）、其他人的执行权限（o+x）')
  })
  it('删错了不该删的文件', () => {
    expect(attempt('sec-cron-backdoor', ['sudo rm /etc/cron.d/logrotate']).auto).toContain('你删掉了 /etc/cron.d/logrotate，它应该保留')
  })
  it('杀错了进程', () => {
    expect(attempt('sec-kill-miner', ['sudo kill 1022']).auto[0]).toMatch(/你结束了进程 PID 1022.*不应该被结束/)
  })
  it('只是在探索（ls / cat）时不打扰', () => {
    expect(attempt('grep-error', ['ls', 'cat app.log']).auto).toEqual([])
  })
  it('输出行数不对', () => {
    expect(attempt('head-n', ['head -n 4 big.csv']).auto[0]).toBe('输出和要求不一致：末尾多了 1 行')
  })
  it('结果对了但方法不对', () => {
    const r = attempt('rmdir-empty', ['rm -r empty_dir'])
    expect(r.kinds).toEqual(['method'])
    expect(r.full[0]).toContain('rmdir')
  })
  it('完整检查列出还没做的事', () => {
    const r = attempt('sec-kill-miner', ['ps aux'])
    expect(r.full).toEqual(['还有 1 个应该结束的进程仍在运行'])
    expect(attempt('mkdir-p', []).full).toEqual(['还没有创建目录 ~/website/assets/images'])
  })
  it('不泄露要找的目标', () => {
    const r = attempt('sec-cron-backdoor', ['ls -la /etc/cron.d'])
    expect(r.full).toEqual(['/etc/cron.d/ 下还有 1 个需要删除的文件（注意隐藏文件）'])
    expect(r.full.join()).not.toContain('sysupdate')
  })
  it('多步关卡：前几步的产物和参考答案不同也不误报', () => {
    const ch = challengeMap['scenario-unapproved-listener']
    const exp = computeExpected(ch, 1, vim)!
    const sh = shellFor(ch)
    sh.run('sudo lsof -i :9127 | tail -1 | awk \'{print $1}\' > ~/listener.txt')
    sh.run('echo extra-note >> ~/listener.txt') // 和参考答案不同，但第 1 步的判题并不关心
    const items = diagnose(ch, exp, sh)
    expect(items.map((i) => i.text).join()).not.toContain('不需要改它')
  })
  it('多步关卡按当前步骤诊断', () => {
    const r = attempt('scenario-unapproved-listener', ['sudo lsof -i :9127 > ~/listener.txt'], 0)
    expect(r.auto[0]).toMatch(/listener\.txt/)
  })
  it('Vim 题也能诊断', () => {
    const ch = challengeMap['vim-substitute']
    const exp = computeExpected(ch, undefined, vim)!
    const sh = shellFor(ch)
    const r = sh.run('vim links.md')
    const ed = new vim.VimSession({ ...r.vim!, rows: 24, cols: 80, onSave: (p, c) => { sh.writeFile(p, c); return null } })
    ed.feed(vim.parseKeys(':1,4s/http:/https:/<CR>:wq<CR>')) // 范围写错：后两个链接没替换
    const items = diagnose(ch, exp, sh)
    expect(items[0]?.kind).toBe('content')
    expect(items[0].text).not.toContain('还没有改动')
  })
})

describe('覆盖率', () => {
  it('所有题目（含每个多步关卡的每一步）都能算出参考状态', () => {
    const missing: string[] = []
    for (const ch of challenges) {
      if (ch.steps?.length) ch.steps.forEach((_, k) => computeExpected(ch, k, vim) || missing.push(`${ch.id}#${k}`))
      else if (!computeExpected(ch, undefined, vim)) missing.push(ch.id)
    }
    expect(missing).toEqual([])
  })
  it('参考答案的最终状态不会被诊断出问题', () => {
    for (const ch of challenges.filter((c) => !c.steps?.length && !c.vimKeys && !c.answerVia)) {
      const exp = computeExpected(ch)!
      const sh = shellFor(ch)
      let last
      for (const l of ch.answer.split('\n').filter((x) => x.trim() && !x.startsWith('#'))) last = sh.run(l.replace(/\s+（.*）$/, ''))
      const items = diagnose(ch, exp, sh, { last }).filter((i) => i.kind !== 'method' && i.kind !== 'output')
      expect(items.map((i) => i.text), ch.id).toEqual([])
    }
  })
})
