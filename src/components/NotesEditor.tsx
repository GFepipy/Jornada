import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AArrowDown, AArrowUp, Heading1, Heading2, ListChecks } from 'lucide-react'
import { cx } from './ui'

/**
 * Bloco de notas simples com títulos e checkboxes.
 *
 * É um único bloco editável (contenteditable), para que seleção, Ctrl+A, copiar e colar
 * funcionem entre linhas como num editor de texto comum. Cada linha é um <div class="nl">
 * com a classe do seu tipo: "h1", "h2" ou "ck" (checkbox, com um quadradinho não editável).
 *
 * O texto continua salvo como texto puro, no formato do Markdown:
 * "# Título", "## Subtítulo", "- [ ] item", "- [x] item". Anotações antigas continuam funcionando.
 */
type Kind = 'p' | 'h1' | 'h2' | 'ck'
interface Line {
  kind: Kind
  done: boolean
  text: string
}

const CK = /^\s*(?:[-*]\s*)?\[( |x|X)?\]\s?/
const HEAD = /^(#{1,2})\s+/
/** Atalhos digitados no começo de uma linha comum: "[] ", "# ", "## ". */
const SHORTCUTS: [RegExp, Kind][] = [
  [/^\s*(?:[-*]\s*)?\[\s?\]\s/, 'ck'],
  [/^##\s/, 'h2'],
  [/^#\s/, 'h1'],
]

const parse = (raw: string): Line[] =>
  raw.split('\n').map((l) => {
    const c = l.match(CK)
    if (c) return { kind: 'ck', done: !!c[1] && c[1] !== ' ', text: l.slice(c[0].length) }
    const h = l.match(HEAD)
    if (h) return { kind: h[1].length === 1 ? 'h1' : 'h2', done: false, text: l.slice(h[0].length) }
    return { kind: 'p', done: false, text: l }
  })
const PREFIX: Record<Kind, (l: Line) => string> = {
  p: () => '',
  h1: () => '# ',
  h2: () => '## ',
  ck: (l) => `- [${l.done ? 'x' : ' '}] `,
}
const serialize = (lines: Line[]) => lines.map((l) => PREFIX[l.kind](l) + l.text).join('\n')
const plain = (text = ''): Line => ({ kind: 'p', done: false, text })

/** Quantos itens marcados / total — para mostrar progresso fora do editor. */
export function checklistCount(raw: string | undefined) {
  if (!raw) return { done: 0, total: 0 }
  const lines = parse(raw).filter((l) => l.kind === 'ck')
  return { done: lines.filter((l) => l.done).length, total: lines.length }
}

/* ---------- DOM <-> linhas ---------- */

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const BOX = '<span class="nbox" contenteditable="false"></span>'
const lineHtml = (l: Line) =>
  `<div class="nl${l.kind === 'p' ? '' : ' ' + l.kind}${l.done ? ' done' : ''}">${l.kind === 'ck' ? BOX : ''}${l.text ? esc(l.text) : '<br>'}</div>`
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

const kindOfEl = (el: HTMLElement | null): Kind =>
  el?.classList.contains('ck') ? 'ck' : el?.classList.contains('h1') ? 'h1' : el?.classList.contains('h2') ? 'h2' : 'p'

/** Lê as linhas a partir do DOM (tolera o que o navegador criar ao editar). */
function readLines(root: HTMLElement): Line[] {
  const lines: Line[] = []
  root.childNodes.forEach((n) => {
    const el = n instanceof HTMLElement ? n : null
    const kind = kindOfEl(el)
    const done = kind === 'ck' && !!el?.classList.contains('done')
    let t = textOf(n)
    if (t.endsWith('\n')) t = t.slice(0, -1) // <br> de linha vazia
    t.split('\n').forEach((p, i) => lines.push(i === 0 ? { kind, done, text: p } : plain(p)))
  })
  return lines.length ? lines : [plain()]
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
const indexOf = (root: HTMLElement, el: Node) => Array.prototype.indexOf.call(root.childNodes, el) as number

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
  return { i: indexOf(root, line), at: textOf(pre.cloneContents()).replace(/\n/g, '').length, line, collapsed: r.collapsed }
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

/* ---------- Tamanho do texto (preferência deste aparelho) ---------- */

const SIZES = [13, 14.5, 15.5, 17, 19, 22, 26]
const SIZE_KEY = 'jornada:notes-size'
const loadSize = () => {
  try {
    const n = Number(localStorage.getItem(SIZE_KEY))
    return SIZES.includes(n) ? n : 15.5
  } catch {
    return 15.5
  }
}

/* ---------- Componente ---------- */

export function NotesEditor({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const root = useRef<HTMLDivElement>(null)
  const emitted = useRef<string | null>(null)
  const composing = useRef(false)
  const [curKind, setCurKind] = useState<Kind>('p')
  const [empty, setEmpty] = useState(!value)
  const [size, setSize] = useState(loadSize)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  const changeSize = (dir: number) => {
    const i = SIZES.indexOf(size) + dir
    if (!SIZES[i]) return
    setSize(SIZES[i])
    try {
      localStorage.setItem(SIZE_KEY, String(SIZES[i]))
    } catch {}
  }

  const paint = (lines: Line[], caret?: { i: number; at: number } | null) => {
    const el = root.current!
    el.innerHTML = render(lines)
    if (caret) setCaret(el, caret.i, caret.at)
  }
  const emit = (lines: Line[]) => {
    const v = serialize(lines)
    setEmpty(lines.length === 1 && !lines[0].text && lines[0].kind === 'p')
    if (v === emitted.current) return
    emitted.current = v
    onChangeRef.current(v)
  }

  // valor vindo de fora (abertura, sincronização com outro aparelho)
  useLayoutEffect(() => {
    if (value === emitted.current) return
    const el = root.current!
    const caret = document.activeElement === el ? getCaret(el) : null
    emitted.current = value
    paint(parse(value), caret)
    setEmpty(!value)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])

  /** Aplica uma mudança de linhas, redesenha e reposiciona o cursor. */
  const apply = (lines: Line[], caret: { i: number; at: number }) => {
    paint(lines, caret)
    emit(lines)
    setCurKind(lines[caret.i]?.kind ?? 'p')
  }

  const sync = () => {
    const el = root.current!
    const lines = readLines(el)
    const caret = getCaret(el)
    // atalhos no começo de uma linha comum: "[] " vira checkbox, "# " e "## " viram títulos
    if (caret && lines[caret.i]?.kind === 'p') {
      for (const [re, kind] of SHORTCUTS) {
        const m = lines[caret.i].text.match(re)
        if (m) {
          lines[caret.i] = { kind, done: false, text: lines[caret.i].text.slice(m[0].length) }
          return apply(lines, { i: caret.i, at: Math.max(0, caret.at - m[0].length) })
        }
      }
    }
    if (!isClean(el)) paint(lines, caret)
    emit(lines)
    if (caret) setCurKind(lines[caret.i]?.kind ?? 'p')
  }

  useEffect(() => {
    const el = root.current!

    const split = (lines: Line[], i: number, at: number) => {
      const l = lines[i]
      const next = lines.slice()
      // depois de um título, a linha nova é texto comum; numa lista, continua sendo checkbox
      const after: Line = l.kind === 'ck' ? { kind: 'ck', done: false, text: l.text.slice(at) } : plain(l.text.slice(at))
      // Enter no começo de um título empurra o título para baixo
      if (at === 0 && l.text && l.kind !== 'ck') next.splice(i, 1, plain(), l)
      else next.splice(i, 1, { ...l, text: l.text.slice(0, at) }, after)
      apply(next, { i: i + 1, at: 0 })
    }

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
          requestAnimationFrame(() => {
            const c = getCaret(el)
            if (c) split(readLines(el), c.i, c.at)
          })
          return
        }
        // Enter num checkbox vazio sai da lista
        if (line.kind === 'ck' && !line.text) return apply(lines.map((l, i) => (i === caret.i ? plain() : l)), { i: caret.i, at: 0 })
        return split(lines, caret.i, caret.at)
      }

      if (e.inputType === 'deleteContentBackward' && caret.collapsed && caret.at === 0) {
        if (line.kind !== 'p') {
          // Backspace no começo de um título ou checkbox volta a ser texto comum
          e.preventDefault()
          return apply(lines.map((l, i) => (i === caret.i ? plain(l.text) : l)), { i: caret.i, at: 0 })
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

    // colar sempre como texto puro; "# ", "## " e "- [ ]" no texto colado viram títulos e checkboxes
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
      const keep = l.kind !== 'p' || before
      const first: Line = keep ? { ...l, text: before + parts[0].text } : { ...parts[0], text: parts[0].text }
      const rest = parts.slice(1)
      const last = rest.length ? rest[rest.length - 1] : first
      const caretAt = rest.length ? last.text.length : first.text.length
      if (rest.length) rest[rest.length - 1] = { ...last, text: last.text + after }
      else first.text += after
      lines.splice(caret.i, 1, first, ...rest)
      apply(lines, { i: caret.i + rest.length, at: caretAt })
    }

    // copiar mantendo títulos e checkboxes no texto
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
      if (c) setCurKind(kindOfEl(c.line))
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

  /** Botões da barra: aplica (ou tira) um tipo na linha do cursor ou em todas as linhas selecionadas. */
  const setKind = (kind: Kind) => {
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
      a = la ? indexOf(el, la) : a
      b = lb ? indexOf(el, lb) : a
      const c = getCaret(el)
      if (c) caret = { i: c.i, at: c.at }
    }
    const off = lines.slice(a, b + 1).every((l) => l.kind === kind)
    for (let i = a; i <= b; i++) lines[i] = { kind: off ? 'p' : kind, done: false, text: lines[i].text }
    el.focus()
    apply(lines, caret)
  }

  const tool = (kind: Kind, label: string, icon: React.ReactNode, text?: string) => (
    <button
      type="button"
      className={cx('btn ghost small tool', curKind === kind && 'on')}
      aria-pressed={curKind === kind}
      aria-label={label}
      title={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => setKind(kind)}
    >
      {icon}
      {text}
    </button>
  )

  return (
    <div className="notes-editor" style={{ '--notes-size': `${size}px` } as React.CSSProperties}>
      <div className="notes-toolbar">
        {tool('h1', 'Título (digite # e espaço)', <Heading1 size={16} />)}
        {tool('h2', 'Subtítulo (digite ## e espaço)', <Heading2 size={16} />)}
        {tool('ck', 'Checkbox (digite [] e espaço)', <ListChecks size={15} />, ' Checkbox')}
        <span className="grow" />
        <div className="size-ctl" role="group" aria-label="Tamanho do texto">
          <button type="button" className="icon-btn" aria-label="Diminuir texto" title="Diminuir texto" disabled={size === SIZES[0]} onMouseDown={(e) => e.preventDefault()} onClick={() => changeSize(-1)}>
            <AArrowDown size={17} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Aumentar texto"
            title="Aumentar texto"
            disabled={size === SIZES[SIZES.length - 1]}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => changeSize(1)}
          >
            <AArrowUp size={17} />
          </button>
        </div>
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
