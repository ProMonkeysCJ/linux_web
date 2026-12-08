import { describe, it, expect } from 'vitest'
import { Shell, stripAnsi } from './shell'
import { buildMachine, getNode, file, fileSpec, GB, aged } from './fs'
import { buildSys } from '../challenges/session'
import { etc, VARLOG_BASE } from '../challenges/fixtures'
import { sha256, md5 } from '../lib/hash'

const mk = () => {
  const sh = new Shell(
    buildMachine(
      { 'data.txt': 'alice 30 hr\nbob 25 dev\ncarol 41 dev\n', 'app.log': 'a ERROR x\nb INFO y\nc ERROR z\n', big: fileSpec('x', { size: 5 * GB }), old: aged('o', 10), fresh: aged('f', 0.2) },
      { '/etc': etc({ passwd: ['sysadm:x:0:0::/root:/bin/bash'] }), '/var/log': VARLOG_BASE, '/usr/bin': { passwd: file('ELF', 0o4755, 'root'), ls: file('ELF', 0o755, 'root') } },
    ),
  )
  sh.sys = buildSys({ procs: [{ pid: 4242, user: 'www-data', cmd: './kdevtmpfsi', cpu: 98, ports: [31337] }], services: [{ name: 'nginx', active: false, enabled: false }] })
  return sh
}
const out = (sh: Shell, l: string) => stripAnsi(sh.run(l).output)

describe('awk', () => {
  it('basics', () => {
    const sh = mk()
    expect(out(sh, "awk '{print $1}' data.txt")).toBe('alice\nbob\ncarol\n')
    expect(out(sh, "awk '$2 > 28 {print $1, $2}' data.txt")).toBe('alice 30\ncarol 41\n')
    expect(out(sh, "awk -F: '$3==0 {print $1}' /etc/passwd")).toBe('root\nsysadm\n')
    expect(out(sh, "awk '/ERROR/ {n++} END {print n}' app.log")).toBe('2\n')
    expect(out(sh, "awk '{s[$3]++} END {for (k in s) print k, s[k]}' data.txt")).toBe('hr 1\ndev 2\n')
    expect(out(sh, "awk '{sum += $2} END {printf \"%.1f\\n\", sum/NR}' data.txt")).toBe('32.0\n')
    expect(out(sh, "awk 'NR==2' data.txt")).toBe('bob 25 dev\n')
    expect(out(sh, "awk '{print NF, $NF}' data.txt | head -1")).toBe('3 hr\n')
    expect(out(sh, "echo 'a,b,c' | awk -F, '{print $2 \"-\" toupper($3)}'")).toBe('b-C\n')
    expect(out(sh, "awk 'length($1) > 3' data.txt")).toBe('alice 30 hr\ncarol 41 dev\n')
    expect(out(sh, "awk '{print' data.txt")).toContain('awk:')
  })
})

describe('sed', () => {
  it('basics', () => {
    const sh = mk()
    expect(out(sh, "sed 's/dev/eng/' data.txt")).toBe('alice 30 hr\nbob 25 eng\ncarol 41 eng\n')
    expect(out(sh, "sed -n '2p' data.txt")).toBe('bob 25 dev\n')
    expect(out(sh, "sed '/ERROR/d' app.log")).toBe('b INFO y\n')
    expect(out(sh, "sed -n '1,2p' data.txt")).toBe('alice 30 hr\nbob 25 dev\n')
    expect(out(sh, "echo 'hello world' | sed 's/\\(hello\\) \\(world\\)/\\2 \\1/'")).toBe('world hello\n')
    expect(out(sh, "echo 'aaa' | sed 's/a/b/g'")).toBe('bbb\n')
    expect(out(sh, "echo 'x' | sed 's/x/[&]/'")).toBe('[x]\n')
    sh.run("sed -i 's/alice/ALICE/' data.txt")
    expect(out(sh, 'head -1 data.txt')).toBe('ALICE 30 hr\n')
    expect(out(sh, "sed -E 's/[0-9]+/N/g' data.txt | head -1")).toBe('ALICE N hr\n')
  })
})

describe('find / xargs / perms', () => {
  it('find predicates', () => {
    const sh = mk()
    expect(out(sh, 'find /usr/bin -perm -4000')).toBe('/usr/bin/passwd\n')
    expect(out(sh, 'find . -maxdepth 1 -type f -mtime -1')).toBe('./fresh\n')
    expect(out(sh, 'find . -type f -mtime +7 -name "o*"')).toBe('./old\n')
    expect(out(sh, 'find . -size +1G')).toBe('./big\n')
    expect(out(sh, 'find . -maxdepth 1 -type f ! -name "*.txt" -name "a*"')).toBe('./app.log\n')
    sh.run('find . -name "old" -delete')
    expect(getNode(sh.root, '/home/user/old')).toBeNull()
    sh.run('find . -name "fresh" -exec rm {} \\;')
    expect(getNode(sh.root, '/home/user/fresh')).toBeNull()
    expect(out(sh, 'echo data.txt app.log | xargs wc -l')).toContain('total')
  })
  it('sudo and permissions', () => {
    const sh = mk()
    expect(out(sh, 'cat /etc/shadow')).toContain('Permission denied')
    expect(out(sh, 'cat /etc/shadow')).toContain('sudo')
    expect(out(sh, 'sudo cat /etc/shadow')).toContain('root:$6$')
    expect(out(sh, 'echo x >> /etc/hosts')).toContain('Permission denied')
    sh.run('echo "1.2.3.4 evil" | sudo tee -a /etc/hosts')
    expect((getNode(sh.root, '/etc/hosts') as { content: string }).content).toContain('evil')
    expect(out(sh, 'rm /etc/passwd')).toContain('Permission denied')
    sh.run('sudo chattr +i /etc/hosts')
    expect(out(sh, 'sudo rm /etc/hosts')).toContain('Operation not permitted')
    expect(out(sh, 'lsattr /etc/hosts')).toContain('----i')
    sh.run('sudo chattr -i /etc/hosts && sudo rm /etc/hosts')
    expect(getNode(sh.root, '/etc/hosts')).toBeNull()
    expect(out(sh, 'ls -l /usr/bin/passwd')).toMatch(/^-rwsr-xr-x/)
  })
  it('history expansion', () => {
    const sh = mk()
    sh.run('cat /etc/shadow')
    const r = sh.run('sudo !!')
    expect(r.via).toBe('history')
    expect(stripAnsi(r.output)).toContain('sudo cat /etc/shadow')
    sh.run('mkdir -p a/b/c')
    sh.run('cd !$')
    expect(sh.cwd).toBe('/home/user/a/b/c')
  })
})

describe('system', () => {
  it('ps / kill / ss / systemctl', () => {
    const sh = mk()
    expect(out(sh, 'ps aux')).toContain('./kdevtmpfsi')
    expect(out(sh, 'kill -9 4242')).toContain('Operation not permitted')
    expect(out(sh, 'sudo ss -tlnp')).toContain('pid=4242')
    sh.run('sudo kill -9 4242')
    expect(sh.sys.procs.some((p) => p.pid === 4242)).toBe(false)
    expect(out(sh, 'systemctl start nginx')).toContain('authentication required')
    sh.run('sudo systemctl start nginx && sudo systemctl enable nginx')
    expect(sh.sys.services.find((s) => s.name === 'nginx')).toMatchObject({ active: true, enabled: true })
    expect(out(sh, 'systemctl status nginx')).toContain('active (running)')
    expect(out(sh, 'sudo lsof -i :22')).toContain('sshd')
  })
  it('df / du / tar / hashes / base64', () => {
    const sh = mk()
    expect(out(sh, 'df -h')).toMatch(/\/dev\/sda1\s+50G\s+23G/)
    expect(out(sh, 'du -sh big')).toBe('5.0G\tbig\n')
    sh.run('mkdir proj && echo hi > proj/a && tar -czf p.tar.gz proj && rm -r proj && tar -xzf p.tar.gz')
    expect(out(sh, 'cat proj/a')).toBe('hi\n')
    expect(out(sh, 'tar -tzf p.tar.gz')).toBe('proj/\nproj/a\n')
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(md5('abc')).toBe('900150983cd24fb0d6963f7d28e17f72')
    expect(out(sh, 'echo -n hello | base64')).toBe('aGVsbG8=\n')
    expect(out(sh, 'echo aGVsbG8= | base64 -d')).toBe('hello')
    expect(out(sh, 'du -sh * | sort -h | tail -1')).toBe('5.0G\tbig\n')
    sh.run('truncate -s 0 big')
    expect(out(sh, 'du -sh big')).toBe('4.0K\tbig\n')
  })
})
