import type { CommandDef } from '../shell'
import { fileCommands } from './files'
import { textCommands } from './text'
import { miscCommands, setRegistry } from './misc'
import { sysCommands } from './sys'
import { moreCommands } from './more'
import { awk } from './awk'
import { sed } from './sed'

export const commands: Record<string, CommandDef> = {}
// 后注册的覆盖先注册的（sys/more 里的 id、hostname、top 比 misc 里的简化版更完整）
for (const c of [...fileCommands, ...textCommands, ...miscCommands, ...sysCommands, ...moreCommands, awk, sed]) commands[c.name] = c
setRegistry(commands)

export const commandNames = Object.keys(commands).sort()
