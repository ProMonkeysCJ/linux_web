import { Fragment, type ReactNode } from 'react'

/** 渲染题目文字：**加粗** 与 `代码` */
export function Rich({ text }: { text: string }): ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
  return parts.map((p, i) => {
    if (p.startsWith('**') && p.endsWith('**'))
      return (
        <strong key={i} className="font-semibold text-slate-50">
          <Rich text={p.slice(2, -2)} />
        </strong>
      )
    if (p.startsWith('`') && p.endsWith('`'))
      return (
        <code key={i} className="code-inline">
          {p.slice(1, -1)}
        </code>
      )
    return <Fragment key={i}>{p}</Fragment>
  })
}
