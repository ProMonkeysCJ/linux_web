import { parseKeys, tokenize } from './keys'

export const namedRegister = (name: string) => /^[a-zA-Z]$/.test(name)
export interface RegisterContent {
  text: string
  linewise: boolean
  macroKeys?: string[]
}
const asKeys = (entry: RegisterContent) => entry.macroKeys ?? tokenize(entry.text + (entry.linewise ? '\n' : ''))

/** 文本与宏共用寄存器。宏里的功能键按原始终端按键保存。 */
export class Registers<T extends RegisterContent> {
  private named = new Map<string, T>()
  private unnamed: T
  private empty: T
  constructor(empty: T) {
    this.unnamed = this.empty = empty
  }
  read(name: string) {
    return name === '"' ? this.unnamed : this.named.get(name.toLowerCase()) ?? this.empty
  }
  write(name: string, value: T, updateUnnamed = true) {
    if (name === '_') return
    if (name !== '"') {
      const prev = this.named.get(name.toLowerCase())
      if (name !== name.toLowerCase() && prev) {
        const keys = prev.macroKeys || value.macroKeys ? [...asKeys(prev), ...asKeys(value)] : undefined
        value = { ...value, text: prev.text + (prev.linewise ? '\n' : '') + value.text, linewise: prev.linewise || value.linewise, macroKeys: keys }
      }
      this.named.set(name.toLowerCase(), value)
    }
    if (updateUnnamed) this.unnamed = value
  }
}

export class Macros {
  recording = ''
  private keys: string[] = []
  private last = ''
  private stack = new Set<string>()
  private remaining = 0
  private halted = false

  get playing() { return this.stack.size !== 0 }
  stop() {
    if (this.playing) this.halted = true
  }
  start(name: string) {
    this.recording = name
    this.keys = []
  }
  record(key: string) {
    if (this.recording) this.keys.push(key)
  }
  finish() {
    const macroKeys = this.keys
    const text = macroKeys.map((key) => key.length === 1 ? key : parseKeys(key)).join('')
    this.recording = ''
    this.keys = []
    return { text, linewise: false, macroKeys }
  }
  play(name: string, count: number, read: (name: string) => RegisterContent, press: (key: string) => void, done: () => boolean) {
    if (name === '@') name = this.last
    name = name.toLowerCase()
    const reg = read(name)
    const keys = asKeys(reg)
    if (!keys.length) throw new Error('E748: Register does not contain a macro')
    if (!this.playing) {
      this.remaining = 5000
      this.halted = false
    }
    if (this.stack.has(name)) throw new Error('宏回放已停止：寄存器递归调用')
    this.last = name
    this.stack.add(name)
    try {
      for (let n = 0; n < count && !done(); n++) {
        for (const key of keys) {
          if (done() || this.halted) return name
          if (--this.remaining < 0) throw new Error('宏回放已停止：超过 5000 次按键')
          press(key)
        }
      }
    } finally {
      this.stack.delete(name)
      this.last = name
    }
    return name
  }
}
