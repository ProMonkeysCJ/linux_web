import type { Challenge } from './types'

export type Generator = (ch: Challenge, attempt: number) => Challenge

// Keep examples, hints and reference commands in sync with renamed fixture paths.
export function renameText(ch: Challenge, from: string, to: string): Challenge {
  const rename = (text: string) => text.replaceAll(from, to)
  return {
    ...ch, title: rename(ch.title), task: rename(ch.task), explain: rename(ch.explain),
    hints: [rename(ch.hints[0]), rename(ch.hints[1]), rename(ch.hints[2])],
    answer: rename(ch.answer),
    ...(ch.vimKeys ? { vimKeys: rename(ch.vimKeys) } : {}),
  }
}

export function renameHome(ch: Challenge, from: string, to: string): Challenge {
  const { [from]: entry, ...rest } = ch.home
  return { ...renameText(ch, from, to), home: { ...rest, [to]: entry } }
}

export function sampleName(attempt: number) {
  const stems = ['ledger', 'catalog', 'metrics', 'reports', 'assets']
  return stems[(attempt - 1) % stems.length] + '-' + attempt
}

