import { useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ChevronLeft, ChevronRight, Flag, Plus, RotateCcw, X } from 'lucide-react'
import type { Area } from '../../types'
import { addGoal, carryGoals, patchGoal, periodKey, removeGoal, shiftPeriod, useApp, weekStart, type GoalScope } from '../../store'
import { addDays, fmtMonth, fmtShort, parseKey, todayKey } from '../../lib/dates'
import { AREAS, AREA_ORDER } from '../../lib/meta'
import { Card, Check, Empty, IconBtn, Item, List, Progress, Seg, cx, ease } from '../../components/ui'

const SCOPE_KEY = 'jornada:goal-scope'

/** Textos de cada período. */
const SCOPES: Record<GoalScope, { tab: string; cur: string; prev: string; next: string; from: string; ask: string; add: string }> = {
  semana: { tab: 'Semana', cur: 'Esta semana', prev: 'Semana passada', next: 'Próxima semana', from: 'da semana anterior', ask: 'O que precisa estar feito até o fim desta semana?', add: 'Nova meta da semana…' },
  mes: { tab: 'Mês', cur: 'Este mês', prev: 'Mês passado', next: 'Próximo mês', from: 'do mês anterior', ask: 'Quais são as grandes metas deste mês?', add: 'Nova meta do mês…' },
  trimestre: { tab: 'Trimestre', cur: 'Este trimestre', prev: 'Trimestre passado', next: 'Próximo trimestre', from: 'do trimestre anterior', ask: 'Onde você quer chegar até o fim deste trimestre?', add: 'Nova meta do trimestre…' },
  ano: { tab: 'Ano', cur: 'Este ano', prev: 'Ano passado', next: 'Próximo ano', from: 'do ano anterior', ask: 'O que vai fazer deste ano um bom ano?', add: 'Nova meta do ano…' },
}
const SCOPE_ORDER: GoalScope[] = ['semana', 'mes', 'trimestre', 'ano']

function periodLabel(scope: GoalScope, ref: string) {
  const d = parseKey(ref)
  if (scope === 'mes') return fmtMonth(d.getFullYear(), d.getMonth())
  if (scope === 'trimestre') {
    const q = Math.floor(d.getMonth() / 3)
    const m = (i: number) => new Date(2000, i, 1).toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')
    return `${q + 1}º tri ${d.getFullYear()} · ${m(q * 3)}–${m(q * 3 + 2)}`
  }
  if (scope === 'ano') return String(d.getFullYear())
  const a = weekStart(ref)
  return `${fmtShort(a)} – ${fmtShort(addDays(a, 6))}`
}
function relative(scope: GoalScope, ref: string) {
  const k = periodKey(scope, ref)
  const t = SCOPES[scope]
  if (k === periodKey(scope, todayKey())) return t.cur
  if (k === periodKey(scope, shiftPeriod(scope, todayKey(), -1))) return t.prev
  if (k === periodKey(scope, shiftPeriod(scope, todayKey(), 1))) return t.next
  return null
}

/** Metas da semana, do mês, do trimestre e do ano. O período acompanha o dia selecionado na página. */
export function GoalsCard({ date, area: only }: { date: string; area?: Area }) {
  const s = useApp()
  const [scope, setScopeState] = useState<GoalScope>(() => {
    try {
      const v = localStorage.getItem(SCOPE_KEY) as GoalScope
      return v in SCOPES ? v : 'semana'
    } catch {
      return 'semana'
    }
  })
  const [offset, setOffset] = useState(0)
  const [text, setText] = useState('')
  const [area, setArea] = useState<Area>(only ?? 'pessoal')

  const setScope = (v: GoalScope) => {
    setScopeState(v)
    setOffset(0)
    try {
      localStorage.setItem(SCOPE_KEY, v)
    } catch {}
  }

  const ref = offset ? shiftPeriod(scope, date, offset) : date
  const key = periodKey(scope, ref)
  const prevKey = periodKey(scope, shiftPeriod(scope, ref, -1))
  const goals = (s.goals[key] ?? []).filter((g) => !only || g.area === only)
  const done = goals.filter((g) => g.done).length
  const have = new Set(goals.map((g) => g.text))
  const pendingPrev = (s.goals[prevKey] ?? []).filter((g) => !g.done && (!only || g.area === only) && !have.has(g.text)).length
  const rel = relative(scope, ref)

  return (
    <Card
      className="goals"
      title="Metas"
      right={<Seg<GoalScope> small className="goals-scope" value={scope} onChange={setScope} options={SCOPE_ORDER.map((v) => ({ value: v, label: SCOPES[v].tab }))} />}
    >
      <div className="goals-period">
        <IconBtn label={`Período anterior (${SCOPES[scope].tab.toLowerCase()})`} onClick={() => setOffset(offset - 1)}>
          <ChevronLeft size={16} />
        </IconBtn>
        <div className="grow goals-label">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div key={key} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.2, ease }}>
              <strong>{rel ?? periodLabel(scope, ref)}</strong>
              {rel && <span className="muted"> · {periodLabel(scope, ref)}</span>}
            </motion.div>
          </AnimatePresence>
        </div>
        <IconBtn label={`Próximo período (${SCOPES[scope].tab.toLowerCase()})`} onClick={() => setOffset(offset + 1)}>
          <ChevronRight size={16} />
        </IconBtn>
      </div>

      {goals.length > 0 && (
        <div className="goals-progress num">
          <Progress value={done / goals.length} color={done === goals.length ? 'var(--c-saude)' : undefined} />
          <span>
            {done} de {goals.length} · {Math.round((done / goals.length) * 100)}%
          </span>
        </div>
      )}

      <List className="goal-list">
        {goals.map((g) => (
          <Item key={g.id}>
            <div className={cx('goal', g.done && 'done')}>
              <Check checked={g.done} onChange={(v) => patchGoal(key, g.id, { done: v })} label={`Concluir meta: ${g.text}`} color={AREAS[g.area].color} />
              <input className="goal-text" value={g.text} aria-label="Texto da meta" onChange={(e) => patchGoal(key, g.id, { text: e.target.value })} onBlur={(e) => !e.target.value.trim() && removeGoal(key, g.id)} />
              {!only && g.area !== 'pessoal' && <span className="goal-area" style={{ color: AREAS[g.area].color }}>{AREAS[g.area].label}</span>}
              <IconBtn label="Excluir meta" onClick={() => removeGoal(key, g.id)}>
                <X size={14} />
              </IconBtn>
            </div>
          </Item>
        ))}
      </List>

      {goals.length === 0 && (
        <Empty icon={<Flag size={22} strokeWidth={1.5} />}>
          {SCOPES[scope].ask}
        </Empty>
      )}

      {pendingPrev > 0 && (
        <button type="button" className="carry" onClick={() => carryGoals(prevKey, key, only)}>
          <span>
            <RotateCcw size={14} />
            {pendingPrev} {pendingPrev === 1 ? 'meta pendente' : 'metas pendentes'} {SCOPES[scope].from} — trazer para cá
          </span>
        </button>
      )}

      <form
        className={cx('todo-add goals-add', only && 'single')}
        onSubmit={(e) => {
          e.preventDefault()
          addGoal(key, text, area)
          setText('')
        }}
      >
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={SCOPES[scope].add} aria-label="Nova meta" />
        {!only && (
          <select className="select" value={area} onChange={(e) => setArea(e.target.value as Area)} aria-label="Área">
            {AREA_ORDER.map((a) => (
              <option key={a} value={a}>
                {AREAS[a].label}
              </option>
            ))}
          </select>
        )}
        <button type="submit" className="btn add-btn" aria-label="Adicionar meta" disabled={!text.trim()}>
          <Plus size={18} />
        </button>
      </form>
    </Card>
  )
}
