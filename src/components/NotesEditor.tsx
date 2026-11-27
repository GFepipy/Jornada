import { useLayoutEffect, useRef, useState } from 'react'
import { ListChecks } from 'lucide-react'
import { Check, cx } from './ui'

/**
 * Bloco de notas simples com checkboxes.
 * O texto continua salvo como texto puro; linhas de checkbox usam o formato
 * "- [ ] item" / "- [x] item" (o mesmo do Markdown), então nada se perde.
 */
interface Line {
  check: boolean
  done: boolean
  text: string
}

const RE = /^\s*(?:[-*]\s*)?\[( |x|X)?\]\s?/
const parse = (raw: string): Line[] =>
  raw.split('\n').map((l) => {
    const m = l.match(RE)
    return m ? { check: true, done: !!m[1] && m[1] !== ' ', text: l.slice(m[0].length) } : { check: false, done: false, text: l }
  })
const serialize = (lines: Line[]) => lines.map((l) => (l.check ? `- [${l.done ? 'x' : ' '}] ${l.text}` : l.text)).join('\n')

/** Quantos itens marcados / total — para mostrar progresso fora do editor. */
export function checklistCount(raw: string | undefined) {
  if (!raw) return { done: 0, total: 0 }
  const lines = parse(raw).filter((l) => l.check)
  return { done: lines.filter((l) => l.done).length, total: lines.length }
}

export function NotesEditor({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const lines = parse(value)
  const refs = useRef<(HTMLTextAreaElement | null)[]>([])
  const focusNext = useRef<{ i: number; at: number } | null>(null)
  const [cur, setCur] = useState(0)

  // altura automática de cada linha e foco após dividir/juntar linhas
  useLayoutEffect(() => {
    for (const el of refs.current) {
      if (!el) continue
      el.style.height = 'auto'
      el.style.height = el.scrollHeight + 'px'
    }
    const f = focusNext.current
    if (f) {
      focusNext.current = null
      const el = refs.current[f.i]
      if (el) {
        el.focus()
        const at = Math.min(f.at, el.value.length)
        el.setSelectionRange(at, at)
      }
    }
  })

  const commit = (next: Line[], focus?: { i: number; at: number }) => {
    if (focus) focusNext.current = focus
    onChange(serialize(next))
  }

  const setText = (i: number, text: string, caret: number) => {
    const next = lines.slice()
    if (text.includes('\n')) {
      // texto colado com várias linhas: cada parte vira uma linha (checkbox continua checkbox)
      const parts = text.split('\n')
      const extra = parse(parts.slice(1).join('\n')).map((l) => (lines[i].check && !l.check ? { ...l, check: true } : l))
      next.splice(i, 1, { ...lines[i], text: parts[0] }, ...extra)
      commit(next, { i: i + extra.length, at: Infinity })
      return
    }
    // atalho: digitar "[] " ou "[ ] " no começo cria um checkbox
    const m = !lines[i].check && text.match(/^\s*(?:[-*]\s*)?\[\s?\]\s/)
    next[i] = m ? { check: true, done: false, text: text.slice(m[0].length) } : { ...lines[i], text }
    // mantém o cursor onde estava, descontando o atalho removido
    commit(next, m ? { i, at: Math.max(0, caret - m[0].length) } : undefined)
  }

  const toggleType = (i: number) => {
    const next = lines.slice()
    next[i] = { ...next[i], check: !next[i].check, done: false }
    commit(next, { i, at: Infinity })
  }

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>, i: number) => {
    const el = e.currentTarget
    const line = lines[i]
    const atStart = el.selectionStart === 0 && el.selectionEnd === 0
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      // Enter num checkbox vazio sai da lista
      if (line.check && !line.text) return toggleType(i)
      const pos = el.selectionStart
      const next = lines.slice()
      next.splice(i, 1, { ...line, text: line.text.slice(0, pos) }, { check: line.check, done: false, text: line.text.slice(el.selectionEnd) })
      commit(next, { i: i + 1, at: 0 })
    } else if (e.key === 'Backspace' && atStart) {
      if (line.check) {
        e.preventDefault()
        toggleType(i)
        focusNext.current = { i, at: 0 }
      } else if (i > 0) {
        e.preventDefault()
        const prev = lines[i - 1]
        const next = lines.slice()
        next.splice(i - 1, 2, { ...prev, text: prev.text + line.text })
        commit(next, { i: i - 1, at: prev.text.length })
      }
    } else if (e.key === 'ArrowUp' && atStart && i > 0) {
      e.preventDefault()
      refs.current[i - 1]?.focus()
    } else if (e.key === 'ArrowDown' && el.selectionStart === el.value.length && i < lines.length - 1) {
      e.preventDefault()
      const n = refs.current[i + 1]
      n?.focus()
      n?.setSelectionRange(0, 0)
    }
  }

  const empty = lines.length === 1 && !lines[0].text && !lines[0].check

  return (
    <div className="notes-editor">
      <div className="notes-toolbar">
        <button type="button" className={cx('btn ghost small', lines[cur]?.check && 'on')} onMouseDown={(e) => e.preventDefault()} onClick={() => toggleType(Math.min(cur, lines.length - 1))}>
          <ListChecks size={15} /> Checkbox
        </button>
        <span className="muted">ou digite [] e espaço</span>
      </div>
      <div className="notes-lines" onClick={(e) => e.target === e.currentTarget && refs.current[lines.length - 1]?.focus()}>
        {lines.map((l, i) => (
          <div key={i} className={cx('nline', l.check && 'check-line', l.done && 'done')}>
            {l.check && (
              <Check
                checked={l.done}
                label={`Marcar: ${l.text || 'item'}`}
                onChange={(v) => {
                  const next = lines.slice()
                  next[i] = { ...l, done: v }
                  commit(next)
                }}
              />
            )}
            <textarea
              ref={(el) => void (refs.current[i] = el)}
              rows={1}
              value={l.text}
              placeholder={empty ? placeholder : l.check && !l.text ? 'Item' : undefined}
              aria-label={l.check ? 'Item da lista' : 'Linha da anotação'}
              onFocus={() => setCur(i)}
              onChange={(e) => setText(i, e.target.value, e.target.selectionStart)}
              onKeyDown={(e) => onKey(e, i)}
            />
          </div>
        ))}
      </div>
    </div>
  )
}
