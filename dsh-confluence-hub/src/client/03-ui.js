// ---------------------------------------------------------------------------
// Shared presentational components.
//
// Nothing here reads another plugin's DOM or stylesheet, and no component
// renders into document.body: everything is a normal React subtree.
// ---------------------------------------------------------------------------
function Style() {
  return h('style', null, CSS)
}

function Card(props) {
  const p = props || {}
  const head = p.title || p.side
    ? h('div', { className: 'wbx-card-head' },
        p.title ? h('h3', { className: 'wbx-card-title' }, p.title) : null,
        p.sub ? h('span', { className: 'wbx-muted' }, p.sub) : null,
        p.side ? h('div', { className: 'wbx-card-side' }, p.side) : null)
    : null
  return h('div', { className: cx('wbx-card', p.className) }, head, p.children)
}

function Stat(props) {
  const p = props || {}
  return h('div', { className: 'wbx-stat', 'data-tone': p.tone || undefined, title: p.title || undefined },
    h('p', { className: 'wbx-stat-k' }, p.label || ''),
    h('div', { className: 'wbx-stat-v' }, p.value === undefined || p.value === null ? '—' : p.value),
    p.sub ? h('p', { className: 'wbx-stat-s' }, p.sub) : null)
}

function Pill(props) {
  const p = props || {}
  return h('span', { className: 'wbx-pill', 'data-tone': p.tone || undefined, title: p.title || undefined },
    h('span', { className: 'wbx-pill-dot' }), p.children ?? p.text ?? '')
}

function Chip(props) {
  const p = props || {}
  return h('span', { className: 'wbx-chip', 'data-tone': p.tone || undefined, title: p.title || undefined },
    p.children ?? p.text ?? '')
}

function Empty(props) {
  return h('div', { className: 'wbx-empty' }, (props && props.children) || '暂无数据')
}

function Notice(props) {
  const p = props || {}
  if (!p.children) return null
  return h('div', { className: 'wbx-notice', 'data-tone': p.tone || undefined },
    h('div', { className: 'wbx-notice-text' }, p.children),
    p.onClose ? h('button', { className: 'wbx-notice-x', type: 'button', onClick: p.onClose, 'aria-label': '关闭' }, '×') : null)
}

function Btn(props) {
  const p = props || {}
  const variant = p.variant ? `wbx-btn--${p.variant}` : ''
  const size = p.mini ? 'wbx-btn--mini' : ''
  return h('button', {
    type: 'button',
    className: cx('wbx-btn', variant, size, p.className),
    disabled: p.disabled === true || p.busy === true,
    title: p.title || undefined,
    'data-selected': p.selected === true ? 'true' : undefined,
    'aria-pressed': p.selected === undefined ? undefined : (p.selected ? 'true' : 'false'),
    onClick: p.onClick,
    // A busy button says '…' by default. Where the work takes tens of seconds and has
    // named stages (installing a release), the caller passes `busyLabel` instead so
    // the button keeps telling the user what is happening rather than going blank.
  }, p.busy ? (p.busyLabel || '…') : p.children)
}

function Switch(props) {
  const p = props || {}
  return h('button', {
    type: 'button',
    role: 'switch',
    className: 'wbx-switch',
    'aria-checked': p.checked === true ? 'true' : 'false',
    'aria-label': p.label || undefined,
    disabled: p.disabled === true,
    onClick: p.onChange ? () => p.onChange(p.checked !== true) : undefined,
  })
}

function SwitchLine(props) {
  const p = props || {}
  return h('label', { className: 'wbx-switchline' },
    h(Switch, { checked: p.checked, onChange: p.onChange, disabled: p.disabled, label: p.children }),
    h('span', null, p.children))
}

function Field(props) {
  const p = props || {}
  return h('label', { className: cx('wbx-field', p.className) },
    h('span', { className: 'wbx-field-label' }, p.label || ''),
    h('input', {
      className: 'wbx-input',
      type: p.type || 'text',
      value: p.value === undefined || p.value === null ? '' : String(p.value),
      placeholder: p.placeholder || '',
      disabled: p.disabled === true,
      autoComplete: 'off',
      ref: p.inputRef || undefined,
      onChange: event => p.onChange && p.onChange(event.target.value),
    }),
    p.hint ? h('span', { className: 'wbx-field-hint' }, p.hint) : null)
}

function SelectField(props) {
  const p = props || {}
  const options = arr(p.options)
  return h('label', { className: cx('wbx-field', p.className) },
    h('span', { className: 'wbx-field-label' }, p.label || ''),
    h('select', {
      className: 'wbx-select',
      value: p.value === undefined || p.value === null ? '' : String(p.value),
      disabled: p.disabled === true,
      onChange: event => p.onChange && p.onChange(event.target.value),
    }, options.map(option => h('option', { key: str(option.value), value: str(option.value) }, str(option.label)))),
    p.hint ? h('span', { className: 'wbx-field-hint' }, p.hint) : null)
}

function KV(props) {
  const p = props || {}
  return h('div', { className: 'wbx-kv' },
    h('span', { className: 'wbx-kv-k' }, p.k || ''),
    h('span', { className: 'wbx-kv-v' }, p.v === undefined || p.v === null ? '—' : p.v))
}

function Skeleton(props) {
  const rows = num(props && props.rows) || 3
  const items = []
  for (let i = 0; i < rows; i += 1) {
    items.push(h('div', { key: i, className: 'wbx-skel', style: { width: `${92 - i * 14}%` } }))
  }
  return h('div', { className: 'wbx-stack' }, items)
}

// ---------------------------------------------------------------------------
// Charts — inline SVG, no dependency
// ---------------------------------------------------------------------------

/**
 * Area/line chart over a numeric series.
 *
 * `series` is `[{ key, label, className, values: number[] }]`; `labels` supplies
 * the x captions. Values are scaled to the maxima across all series so two
 * series stay comparable.
 */
function LineChart(props) {
  const p = props || {}
  const series = arr(p.series).filter(item => arr(item.values).length > 0)
  if (series.length === 0) return h(Empty, null, p.emptyText || '该区间没有数据')

  const width = 640
  const height = num(p.height) || 150
  const padL = 44
  const padR = 10
  const padT = 8
  const padB = 20
  const plotW = width - padL - padR
  const plotH = height - padT - padB

  const count = series.reduce((max, item) => Math.max(max, arr(item.values).length), 0)
  const maxValue = series.reduce(
    (max, item) => Math.max(max, ...arr(item.values).map(num), 0),
    0,
  )
  const scale = maxValue > 0 ? maxValue : 1

  const xOf = index => (count <= 1 ? padL : padL + (index / (count - 1)) * plotW)
  const yOf = value => padT + plotH - (num(value) / scale) * plotH

  const children = []
  // horizontal gridlines + y labels
  for (let i = 0; i <= 3; i += 1) {
    const y = padT + (i / 3) * plotH
    children.push(h('line', { key: `g${i}`, className: 'wbx-gridline', x1: padL, y1: y, x2: width - padR, y2: y }))
    children.push(h('text', {
      key: `t${i}`, className: 'wbx-axis', x: padL - 6, y: y + 3, textAnchor: 'end',
    }, fmtCompact((1 - i / 3) * scale)))
  }

  // series paths
  series.forEach((item, seriesIndex) => {
    const values = arr(item.values)
    const points = values.map((value, index) => `${xOf(index).toFixed(1)},${yOf(value).toFixed(1)}`).join(' ')
    if (seriesIndex === 0) {
      const area = `M${padL.toFixed(1)},${(padT + plotH).toFixed(1)} L${points.replace(/ /g, ' L')} L${(padL + plotW).toFixed(1)},${(padT + plotH).toFixed(1)} Z`
      children.push(h('path', { key: 'area', className: 'wbx-area', d: area }))
    }
    children.push(h('polyline', {
      key: `p${seriesIndex}`,
      className: cx('wbx-line', item.className),
      points,
    }))
  })

  // x captions: first, middle, last
  const labels = arr(p.labels)
  if (labels.length > 0) {
    const positions = count <= 1 ? [0] : [0, Math.floor((count - 1) / 2), count - 1]
    positions.forEach(index => {
      const label = str(labels[index])
      if (!label) return
      children.push(h('text', {
        key: `x${index}`,
        className: 'wbx-axis',
        x: xOf(index),
        y: height - 5,
        textAnchor: index === 0 ? 'start' : (index === count - 1 ? 'end' : 'middle'),
      }, label))
    })
  }

  const legend = series.length > 1 || p.legend
    ? h('div', { className: 'wbx-legend' }, series.map((item, index) =>
        h('span', { key: index, className: 'wbx-legend-i' },
          h('span', { className: cx('wbx-swatch', item.className === 'wbx-line--alt' ? 'wbx-swatch--alt' : '') }),
          str(item.label))))
    : null

  return h('div', { className: 'wbx-chart-wrap' },
    h('svg', { className: 'wbx-chart', viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': p.ariaLabel || '趋势图' }, children),
    legend)
}

/** Vertical bars, one per value; used for hourly buckets and distribution. */
function BarChart(props) {
  const p = props || {}
  const values = arr(p.values).map(num)
  if (values.length === 0) return h(Empty, null, p.emptyText || '该区间没有数据')

  const width = 640
  const height = num(p.height) || 120
  const padT = 6
  const padB = 18
  const plotH = height - padT - padB
  const maxValue = Math.max(...values, 0) || 1
  const slot = width / values.length
  const barW = Math.max(1, Math.min(18, slot - 2))

  const children = []
  values.forEach((value, index) => {
    const barH = (value / maxValue) * plotH
    const tone = p.toneOf ? p.toneOf(value, index) : undefined
    children.push(h('rect', {
      key: index,
      className: 'wbx-bar',
      'data-tone': tone,
      x: (index * slot + (slot - barW) / 2).toFixed(2),
      y: (padT + plotH - barH).toFixed(2),
      width: barW.toFixed(2),
      height: Math.max(barH, value > 0 ? 1 : 0).toFixed(2),
      rx: 1.5,
    }))
  })

  const labels = arr(p.labels)
  if (labels.length > 0) {
    const positions = [0, Math.floor((values.length - 1) / 2), values.length - 1]
    positions.forEach(index => {
      const label = str(labels[index])
      if (!label) return
      children.push(h('text', {
        key: `l${index}`,
        className: 'wbx-axis',
        x: index * slot + slot / 2,
        y: height - 4,
        textAnchor: index === 0 ? 'start' : (index === values.length - 1 ? 'end' : 'middle'),
      }, label))
    })
  }

  return h('svg', { className: 'wbx-chart', viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': p.ariaLabel || '分布图' }, children)
}

/** Horizontal proportion bar, for "N of M" rows. */
function RatioBar(props) {
  const p = props || {}
  const ratio = Math.max(0, Math.min(1, num(p.ratio)))
  return h('div', {
    style: {
      height: '6px', borderRadius: '999px', background: 'var(--wbx-surface-inset)',
      overflow: 'hidden', minWidth: '40px', flex: '1 1 auto',
    },
  }, h('div', {
    style: {
      height: '100%', width: `${(ratio * 100).toFixed(1)}%`,
      background: p.tone === 'bad' ? 'var(--wbx-bad)' : (p.tone === 'warn' ? 'var(--wbx-warn)' : 'var(--wbx-accent)'),
      borderRadius: '999px',
    },
  }))
}

// ---------------------------------------------------------------------------
// async data hook
// ---------------------------------------------------------------------------

/**
 * Poll one loader, keeping the previous value visible while a refresh runs.
 *
 * `intervalMs = 0` loads once. The timer is owned by the effect, so unmounting
 * the card stops it; a generation counter drops results from a stale run so a
 * slow first response cannot overwrite a fresh one.
 */
function useLoader(loader, deps, intervalMs, enabled = true) {
  const [state, setState] = React.useState({ data: null, error: '', loading: true })
  const generation = React.useRef(0)

  const run = React.useCallback(async () => {
    generation.current += 1
    const mine = generation.current
    setState(prev => ({ ...prev, loading: true }))
    try {
      const value = await loader()
      if (mine !== generation.current) return
      setState({ data: value, error: '', loading: false })
    } catch (error) {
      if (mine !== generation.current) return
      setState(prev => ({ data: prev.data, error: errText(error), loading: false }))
    }
  }, deps || [])

  React.useEffect(() => {
    if (!enabled) return
    void run()
    const id = intervalMs ? setInterval(run, intervalMs) : null
    return () => {
      generation.current += 1
      if (id !== null) clearInterval(id)
    }
  }, [run, intervalMs, enabled])

  return { ...state, reload: run }
}
