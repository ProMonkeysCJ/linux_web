import { file } from '../engine/fs'
import { renameHome, renameText, sampleName, type Generator } from './variants-text'

export const generalVariants: Record<string, Generator> = {
  'cd-home': (ch, n) => {
    const path = '/var/log/' + sampleName(n)
    return { ...renameText(ch, '/var/log', path), extra: { [path]: { 'app.log': 'INFO ready\n' } }, cwd: path }
  },
  'ls-hidden': (ch, n) => {
    const folder = sampleName(n), name = '.token-' + n, token = 'dojo-review-' + n
    const updated = renameText(renameHome(ch, 'secret', folder), '.password', name)
    return { ...updated, home: { ...updated.home, [folder]: { [name]: token + '\n' } }, check: c => c.printed(token) }
  },
  'touch-files': (ch, n) => {
    const folder = sampleName(n)
    return {
      ...renameHome(ch, 'site', folder),
      check: c => ['index.html', 'style.css', 'app.js'].every(f => c.read(folder + '/' + f) === ''),
    }
  },
  'echo-write': (ch, n) => {
    const path = sampleName(n) + '.txt', content = 'release ' + n + ' ready'
    const updated = renameText(renameText(ch, 'hello.txt', path), 'hello linux', content)
    return { ...updated, check: c => c.read(path)?.trim() === content }
  },
  'echo-append': (ch, n) => {
    const path = sampleName(n) + '.txt', item = '4. 复核报告 ' + n
    const updated = renameText(renameHome(ch, 'todo.txt', path), '4. 练习 grep', item)
    return { ...updated, check: c => c.read(path)?.trimEnd() === ch.home['todo.txt'] + item }
  },
  'cp-r': (ch, n) => {
    const folder = sampleName(n), dest = folder + '_backup'
    return {
      ...renameHome(ch, 'photos', folder),
      check: c => ['2025/beach.jpg', '2025/mountain.jpg', 'cat.png'].every(f =>
        c.isFile(folder + '/' + f) && c.read(folder + '/' + f) === c.read(dest + '/' + f)),
    }
  },
  'mv-glob': (ch, n) => {
    const from = sampleName(n), to = 'images-' + n, ext = ['png', 'gif', 'webp'][(n - 1) % 3]
    const imgs = ['sky', 'tree', 'lake'].map(k => k + '.' + ext)
    const files = Object.fromEntries(imgs.map(name => [name, 'image: ' + name]))
    const updated = renameText(renameHome(renameHome(ch, 'downloads', from), 'pictures', to), 'jpg', ext)
    return {
      ...updated, home: { ...updated.home, [from]: { ...files, 'notes.txt': 'keep' } },
      check: c => imgs.every(f => c.read(to + '/' + f) === files[f] && !c.exists(from + '/' + f)) && c.read(from + '/notes.txt') === 'keep',
    }
  },
  'rm-file': (ch, n) => {
    const path = sampleName(n) + '.log'
    return { ...renameHome(ch, 'temp.log', path), check: c => !c.exists(path) && c.isFile('notes.txt') }
  },
  'rm-r': (ch, n) => {
    const path = sampleName(n)
    return { ...renameHome(ch, 'old_project', path), check: c => !c.exists(path) && c.isFile('notes.txt') }
  },
  'rmdir-empty': (ch, n) => {
    const path = sampleName(n)
    return { ...renameHome(ch, 'empty_dir', path), check: c => !c.exists(path) && c.ran('rmdir') }
  },
  'cat-read': (ch, n) => {
    const path = sampleName(n), note = 'release note ' + n
    return { ...renameText(ch, 'projects/my-app/README.md', path + '/README.md'), home: { ...ch.home, [path]: { 'README.md': note + '\n' } }, check: c => c.last.stdout.trim() === note }
  },
  'head-n': (ch, n) => {
    const path = sampleName(n) + '.csv', count = 4 + n % 5
    const rows = ['id,name,score', ...Array.from({ length: 39 }, (_, i) => `${i + 1},staff${n + i},${(n + i) % 100}`)]
    const updated = renameHome(renameText(renameText(ch, '1000 行', rows.length + ' 行'), '3', String(count)), 'big.csv', path)
    return { ...updated, home: { ...updated.home, [path]: rows.join('\n') + '\n' }, check: c => c.last.stdout.trimEnd() === rows.slice(0, count).join('\n') }
  },
  'find-name': (ch, n) => {
    const folder = sampleName(n), files = [folder + '/guide.md', folder + '/v' + n + '/index.md']
    const updated = renameHome(ch, 'wiki', folder)
    return {
      ...updated, home: { ...updated.home, [folder]: { 'guide.md': '# Guide', ['v' + n]: { 'index.md': '# Index', 'cover.png': 'png' } } },
      check: c => c.lines('md_list.txt').map(p => p.replace(/^(?:\.\/|\/home\/user\/)/, '')).sort().join('\n') === [...files].sort().join('\n'),
    }
  },
  'sort-uniq': (ch, n) => {
    const path = sampleName(n) + '.txt', users = ['sam', 'alex', 'lee', 'alex', 'sam'].map(u => u + n)
    const updated = renameHome(ch, 'visitors.txt', path)
    return { ...updated, home: { ...updated.home, [path]: users.join('\n') + '\n' }, check: c => c.read('unique.txt')?.trim() === [...new Set(users)].sort().join('\n') }
  },
  'pipeline-top': (ch, n) => {
    const addr = '192.0.2.' + (1 + n % 250)
    const ips = ['198.51.100.2', addr, addr, '198.51.100.2', addr, '203.0.113.1']
    const log = ips.map((ip, i) => ip + ' GET /item/' + i).join('\n') + '\n'
    return { ...ch, home: { ...ch.home, 'access.log': log }, check: c => [addr, '3 ' + addr].includes(c.lines('top_ip.txt').join('\n').replace(/\s+/g, ' ')) }
  },
  'ls-l-perm': (ch, n) => ({
    ...renameHome(ch, 'deploy.sh', sampleName(n) + '.sh'),
  }),
  'chmod-600': (ch, n) => {
    const key = 'id_ed25519_' + n
    return {
      ...renameText(ch, 'id_rsa', key), home: { ...ch.home, '.ssh': { [key]: file('PRIVATE KEY (training only)\n', 0o644), [key + '.pub']: 'public key\n' } },
      check: c => c.mode('.ssh/' + key) === 0o600,
    }
  },
}
