import { file } from '../engine/fs'
import type { Challenge } from './types'
import { renameText, sampleName, type Generator } from './variants-text'

/** Vim grades the saved buffer and exit mode, allowing equivalent editing sequences. */
function edit(ch: Challenge, path: string, initial: string, expected: string, events: string[] = []): Challenge {
  return {
    ...ch, home: { [path]: initial },
    check: c => c.vimLog.includes('quit') && c.read(path) === expected && events.every(event => c.vim(event)),
  }
}

function preserve(ch: Challenge, n: number): Challenge {
  const [original] = Object.keys(ch.home)
  const path = sampleName(n) + original.slice(original.lastIndexOf('.'))
  const content = '# ' + sampleName(n) + '\n' + ch.home[original]
  const updated = renameText(ch, original, path)
  const event = ch.id === 'vim-force-quit' ? 'quit!' : 'quit'
  return {
    ...updated, home: { [path]: content },
    check: c => c.vimLog.includes(event) && c.vimLog.includes('open:/home/user/' + path) && c.read(path) === content
      && (ch.id !== 'vim-undo' || (c.vim('normal:dd') && c.vim('normal:u'))),
  }
}

export const editorVariants: Record<string, Generator> = {
  'vim-quit': preserve, 'vim-force-quit': preserve, 'vim-undo': preserve,
  'vim-insert-wq': (ch, n) => {
    const path = sampleName(n) + '.txt', text = 'Ready for review ' + n
    const updated = renameText(renameText(ch, 'hello.txt', path), 'Hello Vim', text)
    return { ...updated, check: c => c.read(path)?.trimEnd() === text && c.vimLog.includes('quit') }
  },
  'vim-dd': (ch, n) => {
    const path = sampleName(n) + '.js'
    const lines = Array.from({ length: 3 + n % 8 }, (_, i) => `const batch${i} = ${n + i}`)
    const expected = lines.join('\n') + '\n'
    lines.splice(n % lines.length, 0, `console.log('batch ${n}')`)
    return edit(renameText(ch, 'app.js', path), path, lines.join('\n') + '\n', expected)
  },
  'vim-typo': (ch, n) => {
    const path = sampleName(n) + '.txt', content = 'Helllo from Linnx server ' + n + '!\n'
    return edit(renameText(ch, 'readme.txt', path), path, content, content.replace('Helllo', 'Hello').replace('Linnx', 'Linux'))
  },
  'vim-bashrc-alias': (ch, n) => {
    const commands = ['ls -lh', 'df -h', 'git status -s']
    const command = commands[(n - 1) % commands.length], alias = 'quick' + n
    const updated = renameText(renameText(ch, 'git status', command), 'alias gs=', 'alias ' + alias + '=')
    const original = String(ch.home['.bashrc'])
    return edit(updated, '.bashrc', original, original + `alias ${alias}='${command}'\n`)
  },
  'vim-yyp': (ch, n) => {
    const subnet = '10.20.' + (n % 250)
    const updated = renameText(renameText(ch, '10.0.0.1', subnet + '.1'), '10.0.0.2', subnet + '.2')
    const initial = `upstream backend {\n    server ${subnet}.1:8080;\n}\n`
    return edit({ ...updated, hints: [updated.hints[0], '在复制出的行上用 :s 替换后端 IP。', updated.hints[2]] }, 'upstream.conf', initial, initial.replace('}', `    server ${subnet}.2:8080;\n}`))
  },
  'vim-cw': (ch, n) => {
    const port = String(9000 + n % 300)
    const updated = renameText(ch, '8080', port)
    const initial = String(ch.home['nginx.conf']).replace('example.com', sampleName(n) + '.example')
    return edit(updated, 'nginx.conf', initial, initial.replace('listen 80;', 'listen ' + port + ';'))
  },
  'vim-search-debug': (ch, n) => {
    const path = sampleName(n) + '.yaml'
    const initial = Array.from({ length: 33 + n % 10 }, (_, i) => 'cache_' + i + ': false')
    initial.splice(4 + n % 28, 0, 'debug: false')
    const content = initial.join('\n') + '\n'
    return edit(renameText(ch, 'config.yaml', path), path, content, content.replace('debug: false', 'debug: true'))
  },
  'vim-goto-line': (ch, n) => {
    const line = 5 + n % 25
    const content = Array.from({ length: 40 }, (_, i) => i === line - 1 ? '    pritn("done")' : i === line - 2 ? 'def finish():' : 'value = ' + i).join('\n') + '\n'
    return edit(renameText(ch, '27', String(line)), 'script.py', content, content.replace('pritn', 'print'))
  },
  'vim-substitute': (ch, n) => {
    const path = sampleName(n) + '.md'
    const links = Array.from({ length: 3 + n % 8 }, (_, i) => `- http://docs.example/v${n}/page-${i}`).join('\n') + '\n'
    return edit(renameText(ch, 'links.md', path), path, links, links.replaceAll('http:', 'https:'))
  },
  'vim-visual-indent': (ch, n) => {
    const path = sampleName(n) + '.py', name = 'greet_' + n
    const lines = ['def ' + name + '(name):', 'print("hello")', 'print(name)', 'return name', '', name + '("vim")']
    const content = lines.join('\n') + '\n'
    const updated = renameText(ch, 'greet.py', path)
    return {
      ...updated, home: { [path]: content },
      check: c => {
        const saved = c.read(path)?.trimEnd().split('\n')
        return !!saved && saved.length === lines.length && lines.every((line, i) =>
          i > 0 && i < 4 ? /^\s/.test(saved[i]) && saved[i].trimStart() === line : saved[i] === line) && c.vimLog.includes('quit')
      },
    }
  },
  'vim-dot': (ch, n) => {
    const path = sampleName(n) + '.sql', count = 3 + n % 5
    const lines = Array.from({ length: count }, (_, i) => 'SELECT total FROM ledger WHERE batch = ' + (n + i))
    const updated = renameText(renameText(ch, '4 条', count + ' 条'), 'cleanup.sql', path)
    return edit({
      ...updated, vimKeys: 'A;<Esc>' + 'j.'.repeat(count - 1) + ':wq<CR>',
      hints: [updated.hints[0], updated.hints[1], `vim ${path} → A ; Esc → 对剩下的 ${count - 1} 行分别按 j. → :wq`],
      answer: 'vim ' + path,
    }, path, lines.join('\n') + '\n', lines.map(line => line + ';').join('\n') + '\n')
  },
  'vim-block-prefix': (ch, n) => {
    const path = sampleName(n) + '.conf'
    const lines = ['daily_' + n + '=true', 'weekly_' + n + '=true', 'monthly_' + n + '=true', 'alerts=true']
    const initial = lines.join('\n') + '\n'
    const expected = lines.map((line, i) => i < 3 ? '# ' + line : line).join('\n') + '\n'
    return edit(renameText(ch, 'jobs.conf', path), path, initial, expected, ['block:I'])
  },
  'vim-macro': (ch, n) => {
    const path = sampleName(n) + '.txt', suffix = ' [pass-' + n + ']'
    const lines = ['disk-' + n, 'queue-' + n, 'backup-' + n]
    const updated = renameText(renameText(ch, 'checks.txt', path), ' [ok]', suffix)
    return edit(updated, path, lines.join('\n') + '\n', lines.map(line => line + suffix).join('\n') + '\n', ['macro:play:'])
  },
  'vim-mark': (ch, n) => {
    const limit = String(30 + n % 90), updated = renameText(ch, '24', limit)
    const initial = String(ch.home['limits.ini']).replace('24', limit)
    return edit(updated, 'limits.ini', initial, initial.replace('limit=10', 'limit=' + limit), ['mark:jump:'])
  },
  'vim-named-register': (ch, n) => {
    const name = sampleName(n), path = name + '.ini'
    const initial = `enabled_${n}=true\nold=true\n[replica]\n`
    return edit(renameText(ch, 'services.ini', path), path, initial, `enabled_${n}=true\n[replica]\nenabled_${n}=true\n`, ['register:write:', 'register:read:'])
  },
  'tip-ctrl-r': (ch, n) => {
    const name = sampleName(n), archive = name + '-release.tar.gz'
    const answer = `tar -czf ${archive} dist`
    return {
      ...ch,
      task: '历史里有一条打包发布目录的命令。按 **`Ctrl+R`**，输入 `tar -czf` 找到它，按回车重新执行。',
      hints: [ch.hints[0], ch.hints[1], '按 Ctrl+R → 输入 tar -czf → 回车'],
      history: ch.history!.map(line => line === ch.answer ? answer : line), answer,
      check: c => c.last.via === 'ctrl-r' && c.ran('tar') && !!c.read(archive)?.includes('dist/index.html'),
    }
  },
  'tip-sudo-bang': (ch, n) => {
    const name = sampleName(n) + '.log', path = '/var/log/' + name
    return {
      ...renameText(ch, '/etc/shadow', path), extra: { '/var/log': { [name]: file('audit batch ' + n, 0o600, 'root') } },
      check: c => c.last.via === 'history' && c.ran('cat', args => args.includes(path)) && c.last.sudo.includes('cat'),
    }
  },
  'tip-bang-dollar': (ch, n) => {
    const path = 'projects/' + sampleName(n) + '/src'
    return { ...renameText(ch, 'projects/2026/shop-api/src', path), check: c => c.cwdIs(path) && c.last.via === 'history' }
  },
  'tip-cd-dash': (ch, n) => {
    const name = sampleName(n), cwd = 'projects/' + name + '/src', path = '/var/log/' + name
    const updated = renameText(ch, 'shop', name)
    return {
      ...updated, home: { projects: { [name]: { src: {} } } }, extra: { [path]: { 'app.log': 'INFO ok\n' } }, cwd,
      check: c => c.cwdIs(cwd) && c.ran('cd', args => args[0] === '-') && c.everRan('cd', args => args[0] === path),
    }
  },
  'tip-and-chain': (ch, n) => {
    const path = sampleName(n)
    return { ...renameText(ch, 'build', path), check: c => c.cwdIs(path) && c.ran('mkdir') && c.ran('cd') }
  },
  'tip-devnull': (ch, n) => {
    const name = sampleName(n) + '.conf', path = '/etc/nginx/' + name
    return {
      ...renameText(ch, 'nginx.conf', name), extra: { '/etc/nginx': { [name]: 'version=1' }, '/root': { [name]: file('private', 0o600, 'root') } },
      check: c => c.lines('where.txt').includes(path) && !/denied/i.test(c.read('where.txt') ?? '') && !/denied/i.test(c.last.output) && c.ran('find'),
    }
  },
}
