import { describe, it, expect } from 'vitest'
import { Shell, stripAnsi } from './shell'
import { buildMachine, getNode, file } from './fs'
import ref from './__fixtures__/bash-ref.json'

const mk = () => new Shell(buildMachine({ 'notes.txt': 'a\nb\n', 'run.sh': file('#!/bin/bash\necho "args: $# $1"\nexit 3\n', 0o644) }, {}))
const out = (sh: Shell, l: string) => stripAnsi(sh.run(l).output)

describe('与真实 bash 输出一致', () => {
  for (const c of ref as { cmd: string; out: string; code: number }[]) {
    it(c.cmd.split('\n')[0].slice(0, 70), () => {
      const sh = mk()
      const r = sh.run(c.cmd)
      // 真 bash 的参考输出只采集了标准输出，这里也只比较标准输出
      expect(r.stdout).toBe(c.out)
    })
  }
})

describe('脚本执行', () => {
  it('./x.sh 需要执行权限，bash x.sh 不需要', () => {
    const sh = mk()
    expect(out(sh, './run.sh a')).toContain('Permission denied')
    expect(out(sh, './run.sh a')).toContain('chmod +x')
    expect(out(sh, 'bash run.sh hello')).toBe('args: 1 hello\n')
    expect(sh.env['?']).toBe('3')
    sh.run('chmod +x run.sh')
    expect(out(sh, './run.sh x y')).toBe('args: 2 x\n')
    expect(out(sh, 'echo $?')).toBe('3\n')
  })
  it('脚本里的 exit 不会退出当前终端，变量不泄漏；source 会保留变量', () => {
    const sh = mk()
    sh.run(`printf 'X=42\\n' > vars.sh`)
    sh.run('bash vars.sh')
    expect(out(sh, 'echo "[$X]"')).toBe('[]\n')
    sh.run('source vars.sh')
    expect(out(sh, 'echo "[$X]"')).toBe('[42]\n')
  })
  it('循环里写文件、读文件', () => {
    const sh = mk()
    sh.run('for i in $(seq 1 3); do echo "host$i" >> hosts.txt; done')
    expect((getNode(sh.root, '/home/user/hosts.txt') as { content: string }).content).toBe('host1\nhost2\nhost3\n')
    expect(out(sh, 'while read h; do echo "check $h"; done < hosts.txt | tail -1')).toBe('check host3\n')
    expect(out(sh, 'count=0; for f in *.txt; do count=$((count+1)); done; echo $count')).toBe('2\n')
  })
  it('死循环会被自动中止', () => {
    const sh = mk()
    const o = out(sh, 'while true; do :; done')
    expect(o).toContain('已自动中止')
    expect(out(sh, 'echo still-alive')).toBe('still-alive\n')
  })
  it('判题能看到循环里执行过的命令', () => {
    const sh = mk()
    const r = sh.run('for f in notes.txt; do wc -l $f; done')
    expect(r.commands.map((c) => c[0])).toContain('wc')
  })
  it('语法错误和不完整输入', () => {
    const sh = mk()
    expect(sh.needsMore('for i in 1 2; do')).toBe(true)
    expect(sh.needsMore('if true; then echo')).toBe(true)
    expect(sh.needsMore('echo "abc')).toBe(true)
    expect(sh.needsMore('ls |')).toBe(true)
    expect(sh.needsMore('cat <<EOF')).toBe(true)
    expect(sh.needsMore('echo ok')).toBe(false)
    expect(sh.needsMore('done')).toBe(false)
    expect(out(sh, 'done')).toContain("syntax error near unexpected token `done'")
    expect(out(sh, 'for i in 1 2; do\necho $i\ndone')).toBe('1\n2\n')
    expect(sh.history[sh.history.length - 1]).toBe('for i in 1 2; do echo $i; done')
  })
  it('常见错误给出提示', () => {
    const sh = mk()
    expect(out(sh, '[ -f notes.txt]')).toContain('missing `]')
    expect(out(sh, 'x = 5')).toContain('x: command not found')
    expect(out(sh, 'read x')).toContain('不能等待键盘输入')
  })
  it('date 格式化', () => {
    const sh = mk()
    expect(out(sh, 'date +%F')).toMatch(/^\d{4}-\d\d-\d\d\n$/)
    expect(out(sh, 'echo backup-$(date +%Y%m%d).tar.gz')).toMatch(/^backup-\d{8}\.tar\.gz\n$/)
  })
})

describe('花括号展开', () => {
  it('列表、序列、补零、嵌套', () => {
    const sh = mk()
    expect(out(sh, 'echo a{b,c,d}e')).toBe('abe ace ade\n')
    expect(out(sh, 'echo {1..5}')).toBe('1 2 3 4 5\n')
    expect(out(sh, 'echo {01..03} {a..c} {10..1..3}')).toBe('01 02 03 a b c 10 7 4 1\n')
    expect(out(sh, 'echo x{a,b{1,2}}')).toBe('xa xb1 xb2\n')
    expect(out(sh, 'echo "{a,b}" {} {x}')).toBe('{a,b} {} {x}\n')
    sh.run('mkdir -p app/{src,test,docs} && cp notes.txt{,.bak}')
    expect(out(sh, 'ls app')).toBe('docs  src  test\n')
    expect(out(sh, 'ls notes*')).toBe('notes.txt  notes.txt.bak\n')
    expect(out(sh, 'for i in {1..3}; do echo -n $i; done')).toBe('123')
  })
})
