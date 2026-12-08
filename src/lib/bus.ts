type Handler = (payload: string) => void

/** 极简事件总线：界面其他地方 → 终端（插入命令、聚焦） */
const handlers = new Map<string, Set<Handler>>()

export const bus = {
  on(evt: string, fn: Handler) {
    if (!handlers.has(evt)) handlers.set(evt, new Set())
    handlers.get(evt)!.add(fn)
    return () => void handlers.get(evt)!.delete(fn)
  },
  emit(evt: string, payload = '') {
    handlers.get(evt)?.forEach((fn) => fn(payload))
  },
}
