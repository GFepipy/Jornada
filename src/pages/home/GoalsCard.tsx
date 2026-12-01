import { useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ChevronLeft, ChevronRight, Flag, Plus, RotateCcw, X } from 'lucide-react'
import type { Area } from '../../types'
import { addGoal, carryGoals, patchGoal, periodKey, removeGoal, shiftPeriod, useApp, weekStart, type GoalScope } from '../../store'
import { addDays, fmtMonth, fmtShort, parseKey, todayKey } from '../../lib/dates'
import { AREAS, AREA_ORDER } from '../../lib/meta'
import { Card, Check, Empty, IconBtn, Item, List, Progress, Seg, cx, ease } from '../../components/ui'

const SCOPE_KEY = 'jornada:goal-scope'

function periodLabel(scope: GoalScope, ref: string) {
  if (scope === 'mes') {
    const d = parseKey(ref)
    return fmtMonth(d.getFullYear(), d.getMonth())
  }
  const a = weekStart(ref)
  return `${fmtShort(a)} – ${fmtShort(addDays(a, 6))}`
}
function relative(scope: GoalScope, ref: string) {
  const now = periodKey(scope, todayKey())
  const k = periodKey(scope, ref)
  if (k === now) return scope === 'semana' ? 'Esta semana' : 'Este mês'
  if (k === periodKey(scope, shiftPeriod(scope, todayKey(), -1))) return scope === 'semana' ? 'Semana passada' : 'Mês passado'
  if (k === periodKey(scope, shiftPeriod(scope, todayKey(), 1))) return scope === 'semana' ? 'Próxima semana' : 'Próximo mês'
  return null
}

/** Metas da semana e do mês. O período acompanha o dia selecionado na página. */
export function GoalsCard({ date, area: only }: { date: string; area?: Area }) {
  const s = useApp()
  const [scope, setScopeState] = useState<GoalScope>(() => {
    try {
      return (localStorage.getItem(SCOPE_KEY) as GoalScope) || 'semana'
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
      right={<Seg<GoalScope> small value={scope} onChange={setScope} options={[{ value: 'semana', label: 'Semana' }, { value: 'mes', label: 'Mês' }]} />}
    >
      <div className="goals-period">
        <IconBtn label={scope === 'semana' ? 'Semana anterior' : 'Mês anterior'} onClick={() => setOffset(offset - 1)}>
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
        <IconBtn label={scope === 'semana' ? 'Próxima semana' : 'Próximo mês'} onClick={() => setOffset(offset + 1)}>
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
          {scope === 'semana' ? 'O que precisa estar feito até o fim desta semana?' : 'Quais são as grandes metas deste mês?'}
        </Empty>
      )}

      {pendingPrev > 0 && (
        <button type="button" className="carry" onClick={() => carryGoals(prevKey, key, only)}>
          <span>
            <RotateCcw size={14} />
            {pendingPrev} {pendingPrev === 1 ? 'meta pendente' : 'metas pendentes'} {scope === 'semana' ? 'da semana anterior' : 'do mês anterior'} — trazer para cá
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
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={scope === 'semana' ? 'Nova meta da semana…' : 'Nova meta do mês…'} aria-label="Nova meta" />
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
