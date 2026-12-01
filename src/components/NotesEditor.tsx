import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ListChecks } from 'lucide-react'
import { cx } from './ui'

/**
 * Bloco de notas simples com checkboxes.
 *
 * É um único bloco editável (contenteditable), para que seleção, Ctrl+A, copiar e colar
 * funcionem entre linhas como num editor de texto comum. Cada linha é um <div class="nl">;
 * linhas de checkbox têm a classe "ck" e um quadradinho não editável no começo.
 *
 * O texto continua salvo como texto puro; checkboxes usam "- [ ] item" / "- [x] item"
 * (o mesmo formato do Markdown), então anotações antigas continuam funcionando.
 */
interface Line {
  check: boolean
  done: boolean
  text: string
}

const RE = /^\s*(?:[-*]\s*)?\[( |x|X)?\]\s?/
const SHORTCUT = /^\s*(?:[-*]\s*)?\[\s?\]\s/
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

/* ---------- DOM <-> linhas ---------- */

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const BOX = '<span class="nbox" contenteditable="false"></span>'
const lineHtml = (l: Line) => `<div class="nl${l.check ? ' ck' : ''}${l.done ? ' done' : ''}">${l.check ? BOX : ''}${l.text ? esc(l.text) : '<br>'}</div>`
const render = (lines: Line[]) => lines.map(lineHtml).join('')

/** Texto de um nó, tratando <br> e blocos internos como quebras de linha. */
function textOf(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? '').replace(/ /g, ' ')
  const el = node instanceof HTMLElement ? node : null
  // fragmentos (seleção copiada, trecho antes do cursor) são lidos como um bloco
  if (!el && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return ''
  if (el?.classList.contains('nbox')) return ''
  if (el?.tagName === 'BR') return '\n'
  let out = ''
  node.childNodes.forEach((c, i) => {
    const block = c instanceof HTMLElement && (c.tagName === 'DIV' || c.tagName === 'P')
    if (block && i > 0 && !out.endsWith('\n')) out += '\n'
    out += textOf(c)
  })
  return out
}

/** Lê as linhas a partir do DOM (tolera o que o navegador criar ao editar). */
function readLines(root: HTMLElement): Line[] {
  const lines: Line[] = []
  root.childNodes.forEach((n) => {
    const el = n instanceof HTMLElement ? n : null
    const check = !!el?.classList.contains('ck')
    const done = !!el?.classList.contains('done')
    let t = textOf(n)
    if (t.endsWith('\n')) t = t.slice(0, -1) // <br> de linha vazia
    const parts = t.split('\n')
    parts.forEach((p, i) => lines.push(i === 0 ? { check, done, text: p } : { check: false, done: false, text: p }))
  })
  return lines.length ? lines : [{ check: false, done: false, text: '' }]
}

/** O DOM está no formato esperado? (se não, é re-renderizado preservando o cursor) */
function isClean(root: HTMLElement) {
  for (const n of Array.from(root.childNodes)) {
    if (!(n instanceof HTMLDivElement) || !n.classList.contains('nl')) return false
    const ck = n.classList.contains('ck')
    const boxes = n.querySelectorAll('.nbox')
    if (ck ? boxes.length !== 1 || n.firstChild !== boxes[0] : boxes.length) return false
    if (n.querySelector('div, p')) return false
    for (const c of Array.from(n.childNodes)) if (c instanceof HTMLElement && c.tagName !== 'BR' && !c.classList.contains('nbox')) return false
  }
  return root.childNodes.length > 0
}

/* ---------- Cursor ---------- */

const lineOf = (root: HTMLElement, node: Node | null): HTMLElement | null => {
  while (node && node.parentNode !== root) node = node.parentNode
  return node instanceof HTMLElement ? node : null
}
/** Posição do cursor como (linha, caractere). */
function getCaret(root: HTMLElement) {
  const sel = getSelection()
  if (!sel || !sel.rangeCount || !root.contains(sel.anchorNode)) return null
  const r = sel.getRangeAt(0)
  const line = lineOf(root, r.startContainer)
  if (!line) return null
  const pre = document.createRange()
  pre.selectNodeContents(line)
  pre.setEnd(r.startContainer, r.startOffset)
  const i = Array.prototype.indexOf.call(root.childNodes, line)
  return { i, at: textOf(pre.cloneContents()).replace(/\n/g, '').length, line, collapsed: r.collapsed }
}
function setCaret(root: HTMLElement, i: number, at: number) {
  const line = root.childNodes[Math.max(0, Math.min(i, root.childNodes.length - 1))] as HTMLElement | undefined
  if (!line) return
  const range = document.createRange()
  let left = at
  const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
  let placed = false
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    const len = t.textContent?.length ?? 0
    if (left <= len) {
      range.setStart(t, left)
      placed = true
      break
    }
    left -= len
  }
  if (!placed) {
    // linha sem texto (ou cursor no fim): depois do checkbox / antes do <br>
    const br = line.querySelector('br')
    if (br) range.setStartBefore(br)
    else range.setStart(line, line.childNodes.length)
  }
  range.collapse(true)
  const sel = getSelection()
  sel?.removeAllRanges()
  sel?.addRange(range)
}

/* ---------- Componente ---------- */

export function NotesEditor({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const root = useRef<HTMLDivElement>(null)
  const emitted = useRef<string | null>(null)
  const composing = useRef(false)
  const [curCheck, setCurCheck] = useState(false)
  const [empty, setEmpty] = useState(!value)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  const paint = (lines: Line[], caret?: { i: number; at: number } | null) => {
    const el = root.current!
    el.innerHTML = render(lines)
    if (caret) setCaret(el, caret.i, caret.at)
  }
  const emit = (lines: Line[]) => {
    const v = serialize(lines)
    setEmpty(lines.length === 1 && !lines[0].text && !lines[0].check)
    if (v === emitted.current) return
    emitted.current = v
    onChangeRef.current(v)
  }

  // valor vindo de fora (abertura, sincronização com outro aparelho)
  useLayoutEffect(() => {
    if (value === emitted.current) return
    const el = root.current!
    const focused = document.activeElement === el
    const caret = focused ? getCaret(el) : null
    emitted.current = value
    paint(parse(value), caret)
    setEmpty(!value)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])

  /** Aplica uma mudança de linhas, redesenha e reposiciona o cursor. */
  const apply = (lines: Line[], caret: { i: number; at: number }) => {
    paint(lines, caret)
    emit(lines)
    setCurCheck(lines[caret.i]?.check ?? false)
  }

  const sync = () => {
    const el = root.current!
    const lines = readLines(el)
    const caret = getCaret(el)
    // atalho "[] " no começo de uma linha comum vira checkbox
    if (caret && !lines[caret.i]?.check) {
      const m = lines[caret.i]?.text.match(SHORTCUT)
      if (m) {
        lines[caret.i] = { check: true, done: false, text: lines[caret.i].text.slice(m[0].length) }
        return apply(lines, { i: caret.i, at: Math.max(0, caret.at - m[0].length) })
      }
    }
    if (!isClean(el)) paint(lines, caret)
    emit(lines)
    if (caret) setCurCheck(lines[caret.i]?.check ?? false)
  }

  useEffect(() => {
    const el = root.current!

    const onBeforeInput = (e: InputEvent) => {
      if (composing.current) return
      const caret = getCaret(el)
      if (!caret) return
      const lines = readLines(el)
      const line = lines[caret.i]
      if (!line) return

      if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') {
        e.preventDefault()
        const sel = getSelection()
        if (sel && !sel.isCollapsed) {
          sel.deleteFromDocument()
          return requestAnimationFrame(() => {
            const c = getCaret(el)
            const ls = readLines(el)
            if (c) split(ls, c.i, c.at)
          })
        }
        // Enter num checkbox vazio sai da lista
        if (line.check && !line.text) return apply(lines.map((l, i) => (i === caret.i ? { ...l, check: false, done: false } : l)), { i: caret.i, at: 0 })
        return split(lines, caret.i, caret.at)
      }

      if (e.inputType === 'deleteContentBackward' && caret.collapsed && caret.at === 0) {
        if (line.check) {
          // Backspace no começo de um checkbox volta a ser texto comum
          e.preventDefault()
          return apply(lines.map((l, i) => (i === caret.i ? { ...l, check: false, done: false } : l)), { i: caret.i, at: 0 })
        }
        if (caret.i > 0) {
          e.preventDefault()
          const prev = lines[caret.i - 1]
          const next = lines.slice()
          next.splice(caret.i - 1, 2, { ...prev, text: prev.text + line.text })
          return apply(next, { i: caret.i - 1, at: prev.text.length })
        }
      }
    }

    const split = (lines: Line[], i: number, at: number) => {
      const l = lines[i]
      const next = lines.slice()
      next.splice(i, 1, { ...l, text: l.text.slice(0, at) }, { check: l.check, done: false, text: l.text.slice(at) })
      apply(next, { i: i + 1, at: 0 })
    }

    // colar sempre como texto puro; "- [ ]" no texto colado vira checkbox
    const onPaste = (e: ClipboardEvent) => {
      const text = e.clipboardData?.getData('text/plain')
      if (text == null) return
      e.preventDefault()
      const sel = getSelection()
      if (sel && !sel.isCollapsed) sel.deleteFromDocument()
      const caret = getCaret(el)
      const lines = readLines(el)
      if (!caret) return
      const l = lines[caret.i]
      const parts = parse(text.replace(/\r\n?/g, '\n'))
      const before = l.text.slice(0, caret.at)
      const after = l.text.slice(caret.at)
      const first = { ...l, text: before + parts[0].text, check: l.check || (parts[0].check && !before), done: l.check ? l.done : parts[0].done }
      const rest = parts.slice(1)
      const last = rest.length ? rest[rest.length - 1] : first
      const caretAt = last.text.length
      if (rest.length) rest[rest.length - 1] = { ...last, text: last.text + after }
      else first.text += after
      lines.splice(caret.i, 1, first, ...rest)
      apply(lines, { i: caret.i + rest.length, at: rest.length ? caretAt : before.length + parts[0].text.length })
    }

    // copiar mantendo os checkboxes no texto ("- [ ] item")
    const onCopy = (e: ClipboardEvent) => {
      const sel = getSelection()
      if (!sel || sel.isCollapsed || !sel.rangeCount) return
      const holder = document.createElement('div')
      holder.appendChild(sel.getRangeAt(0).cloneContents())
      // seleção dentro de uma só linha: só o texto
      const whole = holder.querySelector('.nl') ? serialize(readLines(holder)) : textOf(holder)
      e.clipboardData?.setData('text/plain', whole)
      e.preventDefault()
    }
    const onCut = (e: ClipboardEvent) => {
      onCopy(e)
      getSelection()?.deleteFromDocument()
      requestAnimationFrame(sync)
    }

    // clique no quadradinho marca/desmarca
    const onDown = (e: MouseEvent) => {
      const box = (e.target as HTMLElement).closest?.('.nbox')
      if (!box) return
      e.preventDefault()
      const line = box.parentElement!
      line.classList.toggle('done')
      if (line.classList.contains('done')) {
        box.classList.remove('pop')
        void (box as HTMLElement).offsetWidth
        box.classList.add('pop')
      }
      emit(readLines(el))
    }

    const onSel = () => {
      const c = getCaret(el)
      if (c) setCurCheck(!!c.line.classList.contains('ck'))
    }

    el.addEventListener('beforeinput', onBeforeInput)
    el.addEventListener('paste', onPaste)
    el.addEventListener('copy', onCopy)
    el.addEventListener('cut', onCut)
    el.addEventListener('mousedown', onDown)
    document.addEventListener('selectionchange', onSel)
    return () => {
      el.removeEventListener('beforeinput', onBeforeInput)
      el.removeEventListener('paste', onPaste)
      el.removeEventListener('copy', onCopy)
      el.removeEventListener('cut', onCut)
      el.removeEventListener('mousedown', onDown)
      document.removeEventListener('selectionchange', onSel)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** Botão da barra: liga/desliga checkbox na linha do cursor (ou em todas as linhas selecionadas). */
  const toggleCheck = () => {
    const el = root.current!
    const lines = readLines(el)
    const sel = getSelection()
    let a = lines.length - 1
    let b = a
    let caret = { i: a, at: lines[a].text.length }
    if (sel && sel.rangeCount && el.contains(sel.anchorNode)) {
      const r = sel.getRangeAt(0)
      const la = lineOf(el, r.startContainer)
      const lb = lineOf(el, r.endContainer)
      a = la ? Array.prototype.indexOf.call(el.childNodes, la) : a
      b = lb ? Array.prototype.indexOf.call(el.childNodes, lb) : a
      const c = getCaret(el)
      if (c) caret = { i: c.i, at: c.at }
    }
    const on = !lines.slice(a, b + 1).every((l) => l.check)
    for (let i = a; i <= b; i++) lines[i] = { ...lines[i], check: on, done: false }
    el.focus()
    apply(lines, caret)
  }

  return (
    <div className="notes-editor">
      <div className="notes-toolbar">
        <button type="button" className={cx('btn ghost small', curCheck && 'on')} onMouseDown={(e) => e.preventDefault()} onClick={toggleCheck}>
          <ListChecks size={15} /> Checkbox
        </button>
        <span className="muted">ou digite [] e espaço</span>
      </div>
      <div className="notes-area">
        {empty && <div className="notes-placeholder">{placeholder}</div>}
        <div
          ref={root}
          className="notes-lines"
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label="Anotações da tarefa"
          spellCheck
          onInput={() => !composing.current && sync()}
          onCompositionStart={() => (composing.current = true)}
          onCompositionEnd={() => {
            composing.current = false
            sync()
          }}
        />
      </div>
    </div>
  )
}
