export * from '../fs'
import { globToRegex } from '../parser'

export function globToRegexSafe(pat: string, ignoreCase = false): RegExp {
  const re = globToRegex(pat)
  return ignoreCase ? new RegExp(re.source, 'i') : re
}
