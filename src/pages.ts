// Server-rendered HTML pages. Plain template literals (like eq677), with a
// shared layout that already accommodates an authenticated user in the header
// so GitHub login / profiles can slot in later without reworking the chrome.

import type { VerifyResult } from './verify'
import { COMMENT_MAX, encodeCursor, type ActivityCursor, type CommentView, type ActivityItem, type BatchRecords, type CurveEvent, type Contribution, type RecordStatus } from './store'
import { diffWords, excerptDiff, clipText, CURVE_REF } from './diff'
import { BOARD_TOP_K, HIGH_RANK, HIGH_RANK_TOP_K, boardTopK, boardRecords, type Placement, type Records } from './gate'
import { FAMILIES, curveFamilies, familyByKey, impliedByParent, type Family } from './family'
import { LITERATURE, type BibEntry } from './literature'

export const ABOUT_MAX = 1000

export interface User {
  id: number
  provider: string
  email?: string | null
  display_name?: string | null
  avatar_url?: string | null
}

export interface TokenRow {
  id: number
  name: string | null
  prefix: string
  created_at: string
  last_used_at: string | null
  revoked_at: string | null
}

export function escapeHtml(s: unknown): string {
  if (s == null) return ''
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// Timestamps come from SQLite's CURRENT_TIMESTAMP, which is UTC; say so
// wherever one is displayed.
function utcTime(ts: string): string {
  const text = `${escapeHtml(ts)} UTC`
  // D1's CURRENT_TIMESTAMP form, "YYYY-MM-DD HH:MM:SS" in UTC. Wrapped in a
  // <time> so relative-time.js (loaded where wanted) can show "3 hours ago",
  // keeping the exact time as the tooltip.
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(ts)) return text
  return `<time datetime="${ts.replace(' ', 'T')}Z" title="${text}">${text}</time>`
}

// A user's name, linked to their public page. Submissions require login, so a
// missing user is a legacy row or a deleted account, not an anonymous one.
function userLink(id: number | null | undefined, name: string | null | undefined): string {
  if (id == null) return '<span class="muted">(deleted user)</span>'
  return `<a href="/user/${id}">${escapeHtml(name || `user #${id}`)}</a>`
}

function authNav(user: User | null): string {
  if (user) {
    const name = escapeHtml(user.display_name || user.email || 'user')
    return (
      `<a href="/profile" class="auth-user">${name}</a>` +
      `<form class="auth-logout" method="post" action="/auth/logout"><button type="submit">log out</button></form>`
    )
  }
  return `<a href="/auth/github">log in with GitHub</a>`
}

export const SITE_ORIGIN = 'https://elliptic-rank.icarm.cloud'
const SITE_DESCRIPTION =
  'Can we find small elliptic curves of high rank? A leaderboard of certified ' +
  'Mordell–Weil rank lower bounds, ordered by conductor, discriminant, Faltings height, and naive height.'

// What search engines should do with a page, as markup for layout's `head`.
// Every indexable page names its own path as canonical, so that the same page
// under other query strings (?metric=, ?sort=, ?primes_error=, …) is not
// crawled as a separate, duplicate one; views that are not worth a search
// result of their own (edit histories, feed pages past the first) are noindex.
// Never both on one page: Google treats that as conflicting signals.
function canonicalLink(path: string): string {
  return `<link rel="canonical" href="${SITE_ORIGIN}${path}" />`
}
const NOINDEX = '<meta name="robots" content="noindex, follow" />'

// Shown in place of the regulator of a witness whose points were too large to
// compute it quickly (verify.REGULATOR_MAX_POINT_BYTES).
const REGULATOR_NOT_COMPUTED = '<span class="muted">not computed (the points are too large)</span>'

// `head` is extra markup for <head> (canonicalLink or NOINDEX); `description`
// is the page's own summary for search results and link previews.
export function layout(
  title: string,
  bodyInner: string,
  user: User | null = null,
  head = '',
  description = SITE_DESCRIPTION,
): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(title)}</title>
    <meta name="description" content="${escapeHtml(description)}" />
    <meta property="og:site_name" content="Elliptic Curve Rank Leaderboard" />
    <meta property="og:type" content="website" />
    <meta property="og:title" content="${escapeHtml(title)}" />
    <meta property="og:description" content="${escapeHtml(description)}" />
    <meta property="og:image" content="${SITE_ORIGIN}/og.png" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta name="twitter:card" content="summary_large_image" />
    <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" />
    <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16.png" />
    <link rel="apple-touch-icon" sizes="180x180" href="/favicon-180.png" />
    <link rel="stylesheet" href="/style.css" />${head ? `
    ${head}` : ''}
  </head>
  <body>
    <header>
      <div class="inner">
        <h1><a href="/">Elliptic Curve Rank Leaderboard</a></h1>
        <nav><span class="auth-nav">${authNav(user)}</span></nav>
      </div>
    </header>
    <main>${bodyInner}</main>
    <footer>
      <nav class="footer-links">
        <a href="/curves">all curves</a> &nbsp;&middot;&nbsp;
        <a href="/recent">recent activity</a> &nbsp;&middot;&nbsp;
        <a href="/api">API</a> &nbsp;&middot;&nbsp;
        <a href="/literature">literature</a> &nbsp;&middot;&nbsp;
        <a class="external" href="https://github.com/icarm/elliptic-rank">source</a> &nbsp;&middot;&nbsp;
        <a class="external" href="https://icarm.zulipchat.com/#narrow/channel/519875-general/topic/Elliptic.20Curve.20Rank.20Leaderboard/near/603443505">zulip</a> &nbsp;&middot;&nbsp;
        <a class="external" href="https://icarm.io">icarm.io</a>
      </nav>
      <p class="acknowledgment">This website is maintained by the NSF Institute for Computer-Aided
      Reasoning in Mathematics <span class="nowrap">(<a class="external" href="https://icarm.io">ICARM</a>)</span>. Please <a href="/acknowledge">acknowledge</a> ICARM and NSF Grant DMS 2425401 in related publications,
      projects, or other scholarly work.</p>
    </footer>
  </body>
</html>
`
}

const SAMPLE_AINVS = '0, 0, 1, -6349808647, 193146346911036'
const SAMPLE_POINTS = `49421, 200114
49493, 333458
49513, 362258
49632, 502899
49667, 538049
49797, 654674
49899, 735713
50012, 818375
50165, 921837
50215, 954017
51108, 1454591
-3659, 14708205`

export interface PlotCurve {
  id: number
  rank_lower_bound: number
  naive_height: number
  faltings_height: number | null
  conductor: string | null
  discriminant: string
  torsion: string | null // JSON array of invariant factors, e.g. "[2,2]"
  c4: string // c-invariants of the minimal model, for the families
  c6: string
}

type ProgressMetric = 'conductor' | 'naive' | 'faltings' | 'disc'

// 'disc' matches the landing page's ?metric= values and the table's sort key;
// 'discriminant' is accepted as a legacy spelling from earlier /progress URLs.
function progressMetricKey(metric: string | undefined): ProgressMetric {
  if (metric === 'discriminant') return 'disc'
  return metric === 'naive' || metric === 'faltings' || metric === 'conductor' || metric === 'disc'
    ? metric
    : 'conductor'
}

// Natural log of |n| for a big integer given as a (possibly signed) decimal
// string.
export function logBigInt(s: string): number {
  const t = s.replace('-', '')
  const k = Math.min(15, t.length)
  return Math.log(Number(t.slice(0, k))) + (t.length - k) * Math.LN10
}

interface PlotPoint {
  id: number
  rank: number
  x: number
  // Tiebreaks for which of several dots at the same spot is on top (see
  // paintOrder); Infinity when the curve has no such value.
  logN: number
  faltings: number
}

// A curve's dot at the value `x` of the plotted quantity.
function plotPoint(c: PlotCurve, x: number): PlotPoint {
  return {
    id: c.id,
    rank: c.rank_lower_bound,
    x,
    logN: c.conductor != null ? logBigInt(c.conductor) : Infinity,
    faltings: c.faltings_height ?? Infinity,
  }
}

// The order dots are painted in: the last one painted is on top, and so is the
// one a click on that spot opens. Largest value first, so the smaller of two
// overlapping dots is on top. Curves that tie exactly (isogenous curves share a
// conductor, a curve and its twist by -1 often share a height) are drawn at
// the same point, and there the top one is the smallest by conductor, then by
// Faltings height (which picks one curve out of an isogeny class), then the
// earliest submitted: a choice that doesn't depend on submission order unless
// the curves tie on everything. The /curves table breaks ties the same way
// (curveTablePage), so the top dot is the first of the tied rows there.
function paintOrder(a: PlotPoint, b: PlotPoint): number {
  const desc = (u: number, v: number): number => (u < v ? 1 : u > v ? -1 : 0)
  return desc(a.x, b.x) || desc(a.logN, b.logN) || desc(a.faltings, b.faltings) || b.id - a.id
}

// Empty rank-width on the left of the rank axis, so rank-0 dots sit inside
// the plot rather than on the vertical axis. progress.js reads it from the
// page's geometry.
const RANK_PAD = 0.5

// The values that set a plot's vertical scale: those of the curves that place
// in the top BOARD_TOP_K among curves of rank >= their own, i.e. the rule of
// the entry gate (which admits more from HIGH_RANK up; the scales deliberately
// don't follow it there). Scaling to these (rather than to every curve) keeps a
// deliberately huge low-rank submission from stretching the axis for everyone,
// while scaling to them all (rather than only the best per rank) keeps the top
// ranks' full top-10 in view, since at rank 30+ almost every curve is in the
// top 10. Judging against higher ranks too (not just the curve's own rank)
// matters when few curves share a rank, e.g. within one torsion subgroup.
function scaleValues(pts: { rank: number; x: number }[]): number[] {
  const byRank = new Map<number, number[]>()
  for (const p of pts) {
    const vs = byRank.get(p.rank)
    if (vs) vs.push(p.x)
    else byRank.set(p.rank, [p.x])
  }
  // Walk the ranks downward, keeping every value at rank >= the current one
  // sorted; a value is in when fewer than BOARD_TOP_K of those are smaller.
  const seen: number[] = []
  const countBelow = (v: number): number => {
    let lo = 0, hi = seen.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (seen[mid] < v) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  const out: number[] = []
  for (const rank of [...byRank.keys()].sort((a, b) => b - a)) {
    const vs = byRank.get(rank)!
    for (const v of vs) seen.splice(countBelow(v), 0, v)
    for (const v of vs) if (countBelow(v) < BOARD_TOP_K) out.push(v)
  }
  return out
}

// Server-rendered SVG scatter of a quantity `q` (e.g. naive/Faltings height or
// log conductor, on the vertical axis) against rank (horizontal). Each dot is an
// anchor to the curve's page — clickable, no JS.
// `sort` is the table column key for this plot's quantity ('conductor',
// 'naive', or 'faltings'); the rank ticks link to the table filtered to that
// rank and sorted on it (ascending — smallest first, matching the frontier),
// and restricted to the plot's subset (its query parameter, e.g. "torsion=2x4"
// or "family=mordell", see Subset) when there is one.
// `qFmt` formats the (coarse) axis ticks; dot tooltips always show 4 decimals.
// With `bestOnly`, only the best dot per rank column is drawn (the landing
// page's default view); the axis scale is the same either way, so toggling
// doesn't move the dots that stay. Leaving the rest out of the HTML, rather
// than hiding them with CSS, keeps the page small enough for crawlers to read
// past the plots: with every curve drawn, each plot is ~1 MB of anchors.
function scatterPlot(pts: PlotPoint[], qLabel: string, qFmt: (v: number) => string, sort: string, subsetParam: string | null = null, bestOnly = false): string {
  if (pts.length === 0) {
    return `<p class="muted plot-empty">No curves with a recorded ${qLabel} yet.</p>`
  }
  const W = 720, H = 440, L = 60, R = 18, T = 18, B = 46
  const plotW = W - L - R, plotH = H - T - B
  // A point is on the frontier (a record) when no curve of equal or higher rank
  // has a smaller value — the same rule that earns the star badge on curve pages.
  const minByRank = new Map<number, number>()
  for (const p of pts) {
    const prev = minByRank.get(p.rank)
    if (prev == null || p.x < prev) minByRank.set(p.rank, p.x)
  }
  const frontierValueByRank = new Map<number, number>()
  let bestAtHigherRank = Infinity
  const ranks = [...minByRank.keys()].sort((a, b) => b - a)
  for (const rank of ranks) {
    const rankMin = minByRank.get(rank)!
    frontierValueByRank.set(rank, Math.min(rankMin, bestAtHigherRank))
    if (rankMin < bestAtHigherRank) bestAtHigherRank = rankMin
  }
  const isRecord = (p: PlotPoint): boolean => p.x <= frontierValueByRank.get(p.rank)!
  // Best in its rank column (ties included) — unlike isRecord, every rank that
  // has any point has a best, even when a higher rank beats its minimum. The
  // default plot view shows only these.
  const isBest = (p: PlotPoint): boolean => p.x <= minByRank.get(p.rank)!
  // Scale to the gated top BOARD_TOP_K curves (see scaleValues). The global
  // minimum is always among them, so nothing falls below the scale; dots above
  // it are skipped when drawing.
  const scaleQs = scaleValues(pts)
  let qmin = Math.min(...scaleQs), qmax = Math.max(...scaleQs)
  if (qmin === qmax) { qmin -= 1; qmax += 1 }
  const qpad = (qmax - qmin) * 0.05
  qmin -= qpad
  qmax += qpad
  const rankMax = Math.max(...pts.map((p) => p.rank)) + 1
  const X = (r: number) => L + ((r + RANK_PAD) / (rankMax + RANK_PAD)) * plotW
  const Y = (q: number) => T + plotH - ((q - qmin) / (qmax - qmin)) * plotH

  let grid = ''
  // Gridlines and numeric labels are spaced out for readability, but every
  // integer rank is clickable: labeled ranks use their number as the target,
  // unlabeled ones get a small tick mark, and each owns a full-width hit column.
  const rStep = rankMax <= 16 ? 1 : Math.ceil(rankMax / 12)
  const dx = plotW / (rankMax + RANK_PAD) // x-distance between adjacent integer ranks
  for (let r = 0; r <= rankMax; r++) {
    const x = X(r)
    const labeled = r % rStep === 0
    if (labeled) {
      grid += `<line class="grid" x1="${x.toFixed(1)}" y1="${T}" x2="${x.toFixed(1)}" y2="${T + plotH}"/>`
    }
    const label = labeled
      ? `<text class="tick" x="${x.toFixed(1)}" y="${T + plotH + 18}" text-anchor="middle">${r}</text>`
      : ''
    // rankMax is empty padding past the data, so link only the real ranks
    // 0..rankMax-1. Every rank gets a tick mark: a short one under the numbered
    // ranks, a taller one for the in-between ranks that have no label.
    if (r < rankMax) {
      const tickLen = labeled ? 5 : 10
      const mark = `<line class="tick-mark" x1="${x.toFixed(1)}" y1="${T + plotH}" x2="${x.toFixed(1)}" y2="${T + plotH + tickLen}"/>`
      const hit = `<rect class="tick-hit" x="${(x - dx / 2).toFixed(1)}" y="${T + plotH}" width="${dx.toFixed(1)}" height="22"/>`
      grid += `<a class="tick-link" href="/curves?sort=${sort}&amp;minrank=${r}&amp;rankmode=eq${subsetParam != null ? `&amp;${subsetParam}` : ''}"><title>curves with rank lower bound = ${r}</title>${hit}${mark}${label}</a>`
    } else {
      grid += label
    }
  }
  for (let i = 0; i <= 5; i++) {
    const q = qmin + (i / 5) * (qmax - qmin)
    const y = Y(q).toFixed(1)
    grid += `<line class="grid" x1="${L}" y1="${y}" x2="${W - R}" y2="${y}"/><text class="tick" x="${L - 8}" y="${(Y(q) + 4).toFixed(1)}" text-anchor="end">${qFmt(q)}</text>`
  }
  const dot = (p: PlotPoint): string => {
    const x = X(p.rank).toFixed(1)
    const y = Y(p.x).toFixed(1)
    return `<a href="/curve/${p.id}"><circle class="dot${isBest(p) ? ' best' : ''}" cx="${x}" cy="${y}" r="4"><title>curve #${p.id}: rank &ge; ${p.rank}, ${qLabel} ${p.x.toFixed(4)}</title></circle></a>`
  }
  // Non-records first, records last so they paint on top of any overlapping dot
  // and are therefore the easiest to click; within each, in paintOrder.
  const visible = pts.filter((p) => p.x <= qmax && (!bestOnly || isBest(p))).sort(paintOrder)
  const dots = visible.filter((p) => !isRecord(p)).map(dot).join('')
  const records = visible.filter(isRecord).map(dot).join('')
  return `<svg class="rank-plot" viewBox="0 0 ${W} ${H}" role="img" aria-label="${qLabel} versus rank scatter plot">
      ${grid}
      <line class="axis" x1="${L}" y1="${T}" x2="${L}" y2="${T + plotH}"/>
      <line class="axis" x1="${L}" y1="${T + plotH}" x2="${W - R}" y2="${T + plotH}"/>
      <text class="axis-title" x="${L + plotW / 2}" y="${H - 6}" text-anchor="middle">rank (lower bound) &rarr;</text>
      <text class="axis-title" transform="rotate(-90)" x="${-(T + plotH / 2)}" y="15" text-anchor="middle">size (${qLabel}) &rarr;</text>
      ${dots}
      ${records}
    </svg>`
}

export function progressPage(
  curves: PlotCurve[],
  user: User | null = null,
  requestedStartId?: number,
  requestedMetric?: string,
): string {
  if (curves.length === 0) {
    return layout(
      'Progress — Elliptic Curve Rank Leaderboard',
      `<p class="page-nav"><a href="/">&larr; home</a></p>
      <h2>Progress</h2>
      <p class="muted">No curves recorded yet.</p>`,
      user,
      NOINDEX,
    )
  }

  const selectedMetric = progressMetricKey(requestedMetric)
  const metricLabels: Record<ProgressMetric, string> = {
    conductor: 'log conductor',
    naive: 'naive height',
    faltings: 'Faltings height',
    disc: 'log |discriminant|',
  }
  const referenceCurves = [
    {
      key: 'c1',
      c: 1,
      label: 'c = 1',
      equation: 'r = 1 * (log N) / (log (log N))',
      className: 'progress-ref-c1',
    },
    {
      key: 'c0865',
      c: 0.865,
      label: 'c = 0.865',
      equation: 'r = 0.865 * (log N) / (log (log N))',
      className: 'progress-ref-c0865',
    },
    {
      key: 'c05',
      c: 0.5,
      label: 'c = 0.5',
      equation: 'r = 0.5 * (log N) / (log (log N))',
      className: 'progress-ref-c05',
    },
  ] as const
  // Axis-tick formatting; dot tooltips show 4 decimals regardless of metric.
  const fmtMetric = (metric: ProgressMetric, value: number): string =>
    metric === 'faltings' ? value.toFixed(2) : value.toFixed(0)
  const pts = curves
    .slice()
    .sort((a, b) => a.id - b.id)
    .map((c) => ({
      id: c.id,
      rank: c.rank_lower_bound,
      conductor: c.conductor == null ? null : logBigInt(c.conductor),
      naive: c.naive_height,
      faltings: c.faltings_height,
      disc: logBigInt(c.discriminant),
    }))
  const W = 900, H = 540, L = 68, R = 28, T = 22, B = 54
  const plotW = W - L - R, plotH = H - T - B
  const rankMax = Math.max(...pts.map((p) => p.rank)) + 1
  const X = (r: number) => L + ((r + RANK_PAD) / (rankMax + RANK_PAD)) * plotW
  const scaleForMetric = (metric: ProgressMetric): { qmin: number; qmax: number } => {
    // Scale to the curves in the top BOARD_TOP_K among rank >= their own, like
    // the home-page plots (see scaleValues); progress.js mirrors this, so keep
    // them in step.
    // Dots above the scale are clipped to the plot area.
    const withValue: { rank: number; x: number }[] = []
    for (const p of pts) {
      const v = p[metric]
      if (v != null) withValue.push({ rank: p.rank, x: v })
    }
    if (withValue.length === 0) return { qmin: 0, qmax: 1 }
    const qs = scaleValues(withValue)
    let qmin = Math.min(...qs), qmax = Math.max(...qs)
    if (qmin === qmax) { qmin -= 1; qmax += 1 }
    const qpad = (qmax - qmin) * 0.05
    return { qmin: qmin - qpad, qmax: qmax + qpad }
  }
  const initialScale = scaleForMetric(selectedMetric)
  const Y = (q: number, scale = initialScale) => T + plotH - ((q - scale.qmin) / (scale.qmax - scale.qmin)) * plotH
  const conductorScale = scaleForMetric('conductor')
  const referenceGeometry = (c: number, scale: { qmin: number; qmax: number }) => {
    const qStart = Math.max(scale.qmin, 1.000001)
    const qEnd = scale.qmax
    if (qEnd <= qStart) return { d: '', label: null as null | { x: number; y: number; anchor: string } }
    let d = ''
    let drawing = false
    let last: null | { x: number; y: number } = null
    for (let i = 0; i <= 180; i++) {
      const q = qStart + (i / 180) * (qEnd - qStart)
      const denom = Math.log(q)
      const rank = c * q / denom
      if (!Number.isFinite(rank) || rank < 0 || rank > rankMax) {
        drawing = false
        continue
      }
      const x = X(rank)
      const y = Y(q, scale)
      d += `${drawing ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`
      drawing = true
      last = { x, y }
    }
    if (last == null) return { d, label: null }
    const nearRight = last.x > W - R - 80
    return {
      d,
      label: {
        x: nearRight ? Math.max(L + 8, last.x - 8) : Math.min(W - R - 8, last.x + 8),
        y: Math.max(T + 16, Math.min(T + plotH - 8, last.y - 6)),
        anchor: nearRight ? 'end' : 'start',
      },
    }
  }
  const maxId = pts[pts.length - 1].id
  const initialStartId = requestedStartId === undefined
    ? 0
    : Math.min(maxId, Math.max(0, requestedStartId))
  const initialId = initialStartId

  let grid = ''
  const rStep = rankMax <= 16 ? 1 : Math.ceil(rankMax / 12)
  for (let r = 0; r <= rankMax; r++) {
    const x = X(r).toFixed(1)
    if (r % rStep === 0) {
      grid += `<line class="grid" x1="${x}" y1="${T}" x2="${x}" y2="${T + plotH}"/><text class="tick" x="${x}" y="${T + plotH + 20}" text-anchor="middle">${r}</text>`
    }
  }
  for (let i = 0; i <= 5; i++) {
    const q = initialScale.qmin + (i / 5) * (initialScale.qmax - initialScale.qmin)
    const y = (T + plotH - (i / 5) * plotH).toFixed(1)
    grid += `<line class="grid" x1="${L}" y1="${y}" x2="${W - R}" y2="${y}"/><text class="tick progress-y-tick" data-tick="${i}" x="${L - 8}" y="${(Number(y) + 4).toFixed(1)}" text-anchor="end">${fmtMetric(selectedMetric, q)}</text>`
  }

  const dots = pts
    .map((p) => {
      const value = p[selectedMetric]
      const baseline = value != null && p.id <= initialStartId
      const active = value != null && p.id > initialStartId && p.id <= initialId
      const title = value == null
        ? `curve #${p.id}: ${metricLabels[selectedMetric]} not recorded`
        : `curve #${p.id}: rank >= ${p.rank}, ${metricLabels[selectedMetric]} ${value.toFixed(4)}`
      return `<a href="/curve/${p.id}" class="progress-link" data-id="${p.id}">
          <circle class="progress-dot${baseline ? ' is-baseline' : ''}${active ? ' is-visible' : ''}" cx="${X(p.rank).toFixed(1)}" cy="${value == null ? (T + plotH).toFixed(1) : Y(value).toFixed(1)}" r="${baseline ? '3.5' : active ? '5' : '0'}">
            <title>${title}</title>
          </circle>
        </a>`
    })
    .join('\n')
  // Everything /progress.js needs that the server knows: the points, the
  // reference curves, and the plot geometry (so client y-values match the
  // server-rendered dots). Escaped so the JSON can never close its <script>.
  const progressData = JSON.stringify({
    points: pts,
    referenceCurves: referenceCurves.map(({ key, c, label, equation }) => ({ key, c, label, equation })),
    geometry: { T, plotH, L, rankMax, rankPad: RANK_PAD, plotW, plotRight: W - R, topK: BOARD_TOP_K },
  }).replace(/</g, '\\u003c')
  const metricControls = (['conductor', 'disc', 'faltings', 'naive'] as const)
    .map((key) => `<label><input type="radio" name="progress-metric" value="${key}"${key === selectedMetric ? ' checked' : ''} /><span>${metricLabels[key]}</span></label>`)
    .join('\n')
  const referenceControls = referenceCurves
    .map((curve) => `<label title="${curve.equation}"><input class="progress-reference-toggle" type="checkbox" value="${curve.key}"${selectedMetric === 'conductor' ? '' : ' disabled'} /><span class="progress-ref-swatch ${curve.className}"></span><span>${curve.label.replace('c = ', 'c=')}</span></label>`)
    .join('\n')
  const referenceCurvesMarkup = referenceCurves
    .map((curve) => {
      const geom = referenceGeometry(curve.c, conductorScale)
      return `<path class="progress-reference-line ${curve.className}" data-ref="${curve.key}" d="${geom.d}">
            <title>${curve.equation}</title>
          </path>
          <text class="progress-reference-label ${curve.className}" data-ref-label="${curve.key}" x="${geom.label?.x.toFixed(1) ?? 0}" y="${geom.label?.y.toFixed(1) ?? 0}" text-anchor="${geom.label?.anchor ?? 'start'}"${geom.label == null ? ' style="display:none"' : ''}>${curve.label}</text>`
    })
    .join('\n')
  const referenceHiddenClass = selectedMetric === 'conductor' ? '' : ' is-hidden'
  const referenceControlsDisabledClass = selectedMetric === 'conductor' ? '' : ' is-disabled'

  const inner = `
      <p class="page-nav"><a href="/">&larr; home</a></p>
      <h2>Progress</h2>
      <section class="progress-tool">
        <div class="progress-controls">
          <div class="progress-metric" role="radiogroup" aria-label="plot measure">
            <span class="progress-control-label">measure</span>
            ${metricControls}
          </div>
          <div id="progress-reference-controls" class="progress-reference-controls${referenceControlsDisabledClass}">
            <span class="progress-control-label">reference curves</span>
            <span class="progress-reference-formula">r = c * log N / log log N</span>
            <span class="progress-reference-separator" aria-hidden="true"></span>
            ${referenceControls}
          </div>
          <label for="progress-start">starting id</label>
          <input id="progress-start" type="range" min="0" max="${maxId}" value="${initialStartId}" step="1" />
          <output id="progress-start-current" for="progress-start">#${initialStartId}</output>
          <label class="progress-row-start" for="progress-id">curve id</label>
          <input id="progress-id" type="range" min="0" max="${maxId}" value="${initialId}" step="1" />
          <output id="progress-current" for="progress-id">#${initialId}</output>
          <button id="progress-play" type="button">Play</button>
          <span id="progress-count" class="muted">0 / ${pts.length}</span>
        </div>
        <svg class="rank-plot progress-plot" viewBox="0 0 ${W} ${H}" role="img" aria-label="${metricLabels[selectedMetric]} versus rank over time">
          <defs>
            <clipPath id="progress-plot-clip">
              <rect x="${L}" y="${T}" width="${plotW}" height="${plotH}"/>
            </clipPath>
          </defs>
          ${grid}
          <line class="axis" x1="${L}" y1="${T}" x2="${L}" y2="${T + plotH}"/>
          <line class="axis" x1="${L}" y1="${T + plotH}" x2="${W - R}" y2="${T + plotH}"/>
          <text class="axis-title" x="${L + plotW / 2}" y="${H - 8}" text-anchor="middle">rank (lower bound) &rarr;</text>
          <text id="progress-y-title" class="axis-title" transform="rotate(-90)" x="${-(T + plotH / 2)}" y="16" text-anchor="middle">${metricLabels[selectedMetric]} &rarr;</text>
          <g id="progress-reference-curves" class="progress-reference-curves${referenceHiddenClass}" clip-path="url(#progress-plot-clip)">
            ${referenceCurvesMarkup}
          </g>
          <g clip-path="url(#progress-plot-clip)">
            ${dots}
          </g>
        </svg>
      </section>
      <script type="application/json" id="progress-data">${progressData}</script>
      <script src="/progress.js" defer></script>`
  return layout(
    'Progress — Elliptic Curve Rank Leaderboard',
    inner,
    user,
    canonicalLink('/progress'),
    'How the smallest known elliptic curve of each rank has improved as curves were submitted, by conductor, discriminant, Faltings height, or naive height.',
  )
}

// The submission form's initial contents (from ?from=<id>): a curve's
// equation and witness, ready to extend with a new point.
export interface FormPrefill {
  id: number
  ainvs: string[]
  points: [string, string][]
}

export function landingPage(
  user: User | null = null,
  curves: PlotCurve[] = [],
  metric?: string,
  show?: string,
  prefill: FormPrefill | null = null,
  subsetQuery: SubsetQuery = {},
): string {
  // Which plot the switcher shows first; honored from ?metric= so the view is
  // shareable and renders without a flash. Defaults to the conductor plot.
  const sel: 'conductor' | 'naive' | 'faltings' | 'disc' =
    metric === 'naive' || metric === 'faltings' || metric === 'disc' ? metric : 'conductor'
  // ?show=all plots every curve; the default shows only the best (lowest)
  // curve at each rank bound, and sends only those dots (see scatterPlot).
  // Without JS the form below submits a hidden show=all followed by the "best
  // only" checkbox's show=best when checked; the route passes the last value.
  const showAll = show === 'all'
  // ?torsion= or ?family= restricts the plots to one record pool (see Subset).
  // Only subsets some curve is in are offered; anything else means all curves.
  // The best-per-rank marks and the axis scale are then computed within the
  // subset, so this is rendered here rather than toggled client-side.
  const subsets = subsetsOf(curves)
  const subset = pickSubset(subsets, subsetQuery)
  if (subset != null) curves = curves.filter(subset.has)
  const subsetSel = subset != null ? subsetParam(subset) : null
  const inner = `
      <section class="hero">
        <p class="lede">Can we find <em>small</em> elliptic curves of <em>high rank</em>?</p>
      </section>
      <section class="board">
        <div class="plot-tabs">
          <span class="plot-metrics" role="radiogroup" aria-label="plot measure">
            <label title="Natural log of the conductor. Recorded when a submission supplies the primes of bad reduction."><input type="radio" name="plot-metric" value="conductor"${sel === 'conductor' ? ' checked' : ''} /><span><span class="long">log conductor</span><span class="short">log N</span></span></label>
            <label title="Natural log of the absolute discriminant of the global minimal model. Recorded for every curve."><input type="radio" name="plot-metric" value="disc"${sel === 'disc' ? ' checked' : ''} /><span>log |&Delta;|</span></label>
            <label title="Stable Faltings height (LMFDB normalization). Recorded for every curve."><input type="radio" name="plot-metric" value="faltings"${sel === 'faltings' ? ' checked' : ''} /><span><span class="long">Faltings height</span><span class="short">Faltings</span></span></label>
            <label title="log max(|c4|^3, |c6|^2) of the global minimal model. Recorded for every curve."><input type="radio" name="plot-metric" value="naive"${sel === 'naive' ? ' checked' : ''} /><span><span class="long">naive height</span><span class="short">naive</span></span></label>
          </span>
          <form class="plot-controls" method="get" action="/">
            <input type="hidden" name="metric" value="${sel}" />
            <label class="plot-subset" title="Plot only curves with one torsion subgroup or in one family."><span>within</span> <select id="plot-subset" name="subset" autocomplete="off">${subsetOptions(subsets, subset)}</select></label>
            <input type="hidden" name="show" value="all" />
            <label class="plot-filter" title="Plot only the best (lowest) curve at each rank bound."><input type="checkbox" id="plot-best-only" name="show" value="best" autocomplete="off"${showAll ? '' : ' checked'} /><span>best only</span></label>
            <noscript><button type="submit">apply</button></noscript>
          </form>
        </div>
        <div class="plot-area">
          <div class="plot-panel" data-metric="conductor"${sel === 'conductor' ? '' : ' hidden'}>
            ${scatterPlot(
              curves.filter((c) => c.conductor != null).map((c) => plotPoint(c, logBigInt(c.conductor as string))),
              'log conductor',
              (v) => v.toFixed(0),
              'conductor',
              subsetSel,
              !showAll,
            )}
          </div>
          <div class="plot-panel" data-metric="disc"${sel === 'disc' ? '' : ' hidden'}>
            ${scatterPlot(
              curves.map((c) => plotPoint(c, logBigInt(c.discriminant))),
              'log |Δ|',
              (v) => v.toFixed(0),
              'disc',
              subsetSel,
              !showAll,
            )}
          </div>
          <div class="plot-panel" data-metric="faltings"${sel === 'faltings' ? '' : ' hidden'}>
            ${scatterPlot(
              curves.filter((c) => c.faltings_height != null).map((c) => plotPoint(c, c.faltings_height as number)),
              'Faltings height',
              (v) => v.toFixed(1),
              'faltings',
              subsetSel,
              !showAll,
            )}
          </div>
          <div class="plot-panel" data-metric="naive"${sel === 'naive' ? '' : ' hidden'}>
            ${scatterPlot(
              curves.map((c) => plotPoint(c, c.naive_height)),
              'naive height',
              (v) => v.toFixed(0),
              'naive',
              subsetSel,
              !showAll,
            )}
          </div>
          <p class="plot-loading">loading&hellip;</p>
        </div>
        <noscript><style>.plot-tabs .plot-metrics { display: none; } .board .plot-panel[hidden] { display: block; }</style></noscript>
        <script src="/landing.js" defer></script>
      </section>

      <p>
      This site tracks the smallest known elliptic curves (over <span class="eqi">&#8474;</span>)
      for each <a class="external" href="https://en.wikipedia.org/wiki/Rank_of_an_elliptic_curve">Mordell&ndash;Weil rank</a>,
      taking inspiration from
      <a class="external" href="https://web.math.pmf.unizg.hr/~duje/tors/rankhist.html">Dujella's rank tables</a>
      and a <a class="external" href="https://arxiv.org/pdf/math/0403374">2004 paper by Elkies and Watkins</a>.
      Whether ranks are unbounded is an open question.
      See the <a href="/literature">literature page</a> for more background.
      </p>
      <p class="browse-cta"><a href="/database.json" download>Download the database (JSON) &darr;</a> <span class="cta-sep">|</span> <a href="/curves">Browse all curves as a table &rarr;</a> <span class="cta-sep">|</span> <a href="/recent">See recent activity &rarr;</a> <span class="cta-sep">|</span> <a class="external" href="https://icarm.zulipchat.com/#narrow/channel/519875-general/topic/Elliptic.20Curve.20Rank.20Leaderboard/near/603443505">Discuss on Zulip</a></p>

      <section class="submit" id="submit">
        <h2>Submit a curve</h2>
        ${
          prefill
            ? `<p class="prefill-note">Prefilled with the equation${prefill.points.length ? ` and the ${prefill.points.length}-point witness` : ''} of
        <a href="/curve/${prefill.id}">curve #${prefill.id}</a>. Add your new point(s)${prefill.points.length ? ' below the existing ones' : ''} and submit
        to improve its rank bound.</p>`
            : ''
        }
        <p class="submit-help">Give the Weierstrass coefficients and a set of independent rational points.
        Each point is checked to lie on the curve, and independence is certified by an exact 2-descent
        computation (quadratic characters at good primes, after
        <a href="https://johncremona.github.io/papers/filter.pdf">Cremona</a>/Brumer) &mdash; the points
        are proven independent in <span class="eqi">E(&#8474;)</span> modulo torsion, so
        rank &ge; the number of points, with no floating-point arithmetic in the decision. With no points,
        the curve is recorded at rank &ge; 0. Supplying the
        primes of bad reduction additionally records its conductor.</p>
        <div class="eq-line">
          <span class="eq">y<sup>2</sup> + a<sub>1</sub>xy + a<sub>3</sub>y = x<sup>3</sup> + a<sub>2</sub>x<sup>2</sup> + a<sub>4</sub>x + a<sub>6</sub></span>
        </div>
        <form method="post" action="/submit-form">
          <label class="field">
            <span>a-invariants <span class="muted">&mdash; [a<sub>4</sub>, a<sub>6</sub>] or [a<sub>1</sub>, a<sub>2</sub>, a<sub>3</sub>, a<sub>4</sub>, a<sub>6</sub>], comma- or space-separated</span></span>
            <input type="text" name="ainvs" ${user ? 'required' : 'disabled'} placeholder="${escapeHtml(SAMPLE_AINVS)}"${
              prefill ? ` value="${escapeHtml(prefill.ainvs.join(', '))}"` : ''
            } />
          </label>
          <label class="field">
            <span>points <span class="muted">&mdash; leave empty for rank &ge; 0; one per line, <code>x, y</code> (integers or rationals like <code>3/16</code>); bracketed forms such as <code>(x, y)</code> from a curve page or a PARI vector <code>[[x, y], ...]</code> are accepted too</span></span>
            <textarea name="points" rows="12" ${user ? '' : 'disabled'} placeholder="${escapeHtml(SAMPLE_POINTS)}">${
              prefill ? escapeHtml(prefill.points.map(([x, y]) => `${x}, ${y}`).join('\n')) : ''
            }</textarea>
          </label>
          <label class="field">
            <span>primes of bad reduction <span class="muted">&mdash; optional; equivalently, primes dividing the minimal discriminant. If given, the conductor is recorded. (Rarely, some are needed to find the curve's minimal model; the error then says which number to factor.)</span></span>
            <input type="text" name="primes" ${user ? '' : 'disabled'} />
          </label>
          <label class="field">
            <span>commentary <span class="muted">&mdash; optional; about this curve: how it was found, references, etc. (<a href="/api#commentary">what belongs here</a>). Plain text; <code>curve#123</code> or <code>curve #123</code> links to curve 123.</span></span>
            <textarea name="commentary" rows="3" ${user ? '' : 'disabled'}></textarea>
          </label>
          <div class="submit-row">${
            user
              ? '<button type="submit">Submit</button>'
              : '<a class="login-to-submit" href="/auth/github">Log in to submit</a>'
          }</div>
        </form>
      </section>`
  // Search engines should index the light default page: the ?metric=,
  // ?subset= and ?from= variants point at it as canonical, and the heavy
  // ?show=all view is kept out of the index (noindex, not canonical, since
  // Google treats the two together as conflicting signals).
  const head = showAll ? NOINDEX : canonicalLink('/')
  return layout('Elliptic Curve Rank Leaderboard', inner, user, head)
}

export interface TableCurve extends PlotCurve {
  ainvs: string // JSON [a1..a6]
}

// One row of a curves table: /curves and a profile's curve list share it.
type MetricRecords = Partial<Record<'conductor' | 'naive' | 'faltings' | 'disc', boolean>>

// How many curves a table shows per page (/curves and a profile's list).
// Googlebot reads only the first 2 MB of a page, and a row is about 0.7 KB.
const CURVES_PAGE_SIZE = 100

// One page of a list, for ?page=N (1-based). Anything unparsable is page 1
// and a page past the end is the last one, so a stale link still shows rows.
export interface Page<T> {
  items: T[] // this page's
  total: number // items in the whole list
  page: number
  pages: number // at least 1
}
export function paginate<T>(all: T[], rawPage: string | undefined): Page<T> {
  const pages = Math.max(1, Math.ceil(all.length / CURVES_PAGE_SIZE))
  const wanted = /^[0-9]+$/.test(rawPage ?? '') ? Number(rawPage) : 1
  const page = Math.min(Math.max(wanted, 1), pages)
  return { items: all.slice((page - 1) * CURVES_PAGE_SIZE, page * CURVES_PAGE_SIZE), total: all.length, page, pages }
}

// "« first · ‹ prev · page 3 of 85 · next › · last »" under a paged table;
// nothing when there is only one page. `href` is the (HTML-escaped) URL of a
// page.
function pagerNav(p: { page: number; pages: number }, href: (page: number) => string): string {
  if (p.pages <= 1) return ''
  const link = (label: string, to: number, rel = ''): string =>
    to !== p.page && to >= 1 && to <= p.pages
      ? `<a href="${href(to)}"${rel ? ` rel="${rel}"` : ''}>${label}</a>`
      : `<span class="muted">${label}</span>`
  return `<nav class="pager" aria-label="pages">${link('&laquo; first', 1)} ${link('&lsaquo; prev', p.page - 1, 'prev')} <span class="muted">page ${p.page} of ${p.pages}</span> ${link('next &rsaquo;', p.page + 1, 'next')} ${link('last &raquo;', p.pages)}</nav>`
}

// "101–200 of 697 curves", for a paged table.
function pageRange(p: Page<unknown>): string {
  if (p.total === 0) return 'no curves'
  const first = (p.page - 1) * CURVES_PAGE_SIZE + 1
  return `${first}&ndash;${first + p.items.length - 1} of ${p.total} curve${p.total === 1 ? '' : 's'}`
}

// Where a row's rank and torsion cells link to: the /curves table restricted
// to that rank lower bound or torsion subgroup (HTML-escaped URLs). /curves
// itself keeps its current sort and other filter in them.
interface RowLinks {
  rank: (rank: number) => string
  torsion: (key: string) => string
}
const PLAIN_ROW_LINKS: RowLinks = {
  rank: (rank) => `/curves?minrank=${rank}&amp;rankmode=eq`,
  torsion: (key) => `/curves?torsion=${key}`,
}

// `torsionRecords` are the records within the row's own torsion subgroup and
// `familyRecords` those within each of its families (keyed by family), and
// `use` says which of those sets to highlight too (a record only there gets
// ☆): the torsion records, and those of the listed families. /curves uses the
// set its subset filter selects; the profile list always uses all of them.
function curveTableRow(
  c: TableCurve,
  records: MetricRecords = {},
  torsionRecords: MetricRecords | null = null,
  familyRecords: Record<string, MetricRecords> | null = null,
  use: { torsion?: boolean; families?: readonly string[] } = {},
  links: RowLinks = PLAIN_ROW_LINKS,
): string {
  const unknown = '<span class="muted">?</span>'
  let ainvs: string[] = []
  try {
    ainvs = JSON.parse(c.ainvs)
  } catch {
    /* leave empty */
  }
  const logCond = c.conductor != null ? logBigInt(c.conductor) : null
  const logDisc = logBigInt(c.discriminant)
  const families = familiesOf(c)
  // A record cell (smallest value among curves of equal or higher rank — the
  // same rule as the curve page's ★ badge — or, with `use`, among those with
  // the same torsion subgroup or in one of its families) gets a highlight class.
  // As on the curve page, a record only within the subset (not overall) is
  // marked with a hollow star (class subset-record).
  const metricTd = (metric: keyof MetricRecords, content: string): string => {
    const overall = !!records[metric]
    const torsion = !!torsionRecords?.[metric]
    const recordFamilies = families.filter((f) => familyRecords?.[f.key]?.[metric])
    // Every overall record is also one within its subsets, except for a curve
    // whose torsion is not recorded, which has no torsion records at all.
    const inTorsion = !!use.torsion && torsion
    const highlighted = (key: string): boolean => !!use.families?.includes(key) && recordFamilies.some((f) => f.key === key)
    const inFamilies = recordFamilies.filter((f) => highlighted(f.key) && !impliedByParent(f.key, highlighted))
    const on = overall || inTorsion || inFamilies.length > 0
    const subsetOnly = on && !overall
    const title = !subsetOnly
      ? `record: smallest among curves of rank &ge; ${c.rank_lower_bound}`
      : [
          inTorsion ? `record for this torsion subgroup: smallest among curves of rank &ge; ${c.rank_lower_bound} with this torsion` : null,
          ...inFamilies.map((f) => `record for ${f.name}: smallest among ${f.name} of rank &ge; ${c.rank_lower_bound}`),
        ]
          .filter((t) => t != null)
          .join('; ')
    const cls = on ? (subsetOnly ? ' record subset-record' : ' record') : ''
    return `<td class="num${cls}"${on ? ` title="${title}"` : ''}>${content}</td>`
  }
  const tKey = c.torsion != null ? torsionKey(c.torsion) : null
  const tHtml = c.torsion != null ? torsionGroupHtml(c.torsion) : null
  return `<tr>
            <td><a href="/curve/${c.id}">#${c.id}</a></td>
            <td><code>[${ainvs.map((a) => escapeHtml(clip(a, 14))).join(', ')}]</code></td>
            <td class="num"><a class="rank-link" href="${links.rank(c.rank_lower_bound)}" title="show only curves with rank lower bound = ${c.rank_lower_bound}">&ge; ${c.rank_lower_bound}</a></td>
            <td class="torsion">${tKey != null && tHtml != null ? `<a class="torsion-link" href="${links.torsion(tKey)}" title="show only curves with this torsion subgroup">${tHtml}</a>` : unknown}</td>
            ${metricTd('conductor', logCond != null ? logCond.toFixed(2) : unknown)}
            ${metricTd('disc', logDisc.toFixed(2))}
            ${metricTd('faltings', c.faltings_height != null ? c.faltings_height.toFixed(2) : unknown)}
            ${metricTd('naive', c.naive_height.toFixed(2))}
          </tr>`
}

// Sortable/filterable table of all curves, a page (CURVES_PAGE_SIZE rows) at
// a time. The server sorts, filters and slices per the query string, so every
// view is a shareable URL and works without JS: the column headers, the rank
// and torsion cells and the pager are links, and the controls are a GET form.
// curves.js only submits that form as soon as a control changes (the "apply"
// button does it when JS is off).
export function curveTablePage(
  curves: TableCurve[],
  user: User | null = null,
  query: { sort?: string; dir?: string; minrank?: string; rankmode?: string; page?: string } & SubsetQuery = {},
): string {
  const KEYS = ['id', 'rank', 'naive', 'faltings', 'conductor', 'disc'] as const
  type SortKey = (typeof KEYS)[number]
  // Default: highest rank first. An explicit ?sort= is ascending unless
  // ?dir=desc.
  const explicitSort = (KEYS as readonly string[]).includes(query.sort ?? '')
  const sortKey: SortKey = explicitSort ? (query.sort as SortKey) : 'rank'
  const sortDir = !explicitSort || query.dir === 'desc' ? -1 : 1
  // Numeric sort values; null = missing, sorts last in either direction.
  const sortVal = (c: TableCurve): number | null => {
    switch (sortKey) {
      case 'id': return c.id
      case 'rank': return c.rank_lower_bound
      case 'naive': return c.naive_height
      case 'faltings': return c.faltings_height
      case 'conductor': return c.conductor != null ? logBigInt(c.conductor) : null
      case 'disc': return logBigInt(c.discriminant)
    }
  }
  // Missing values last either way; ties (common for rank, and for the
  // conductor within an isogeny class) by increasing conductor, then Faltings
  // height, then id. The landing plots' paintOrder sorts the same way: the
  // first of the rows that tie is the dot on top.
  const byNullsLast = (av: number | null, bv: number | null, dir: number): number => {
    if (av == null) return bv == null ? 0 : 1
    if (bv == null) return -1
    return (av - bv) * dir
  }
  const hasFilter = /^[0-9]+$/.test(query.minrank ?? '')
  const n = Number(query.minrank)
  const eq = query.rankmode === 'eq'
  // ?torsion= or ?family= keeps one record pool (see Subset); only subsets
  // some curve is in are offered, anything else means all curves.
  const subsets = subsetsOf(curves)
  const subset = pickSubset(subsets, query)
  const matches = (c: TableCurve): boolean =>
    !(hasFilter && (eq ? c.rank_lower_bound !== n : c.rank_lower_bound < n)) && (subset == null || subset.has(c))
  const sorted = curves
    .filter(matches)
    .map((c) => ({ c, v: sortVal(c), lc: c.conductor != null ? logBigInt(c.conductor) : null }))
    .sort((a, b) =>
      byNullsLast(a.v, b.v, sortDir) ||
      byNullsLast(a.lc, b.lc, 1) ||
      byNullsLast(a.c.faltings_height, b.c.faltings_height, 1) ||
      a.c.id - b.c.id)
    .map((x) => x.c)
  const paged = paginate(sorted, query.page)
  const restricted = hasFilter && (eq || n > 0)
  // Plain text: e.g. "Curves with rank lower bound ≥ 5 and torsion ℤ/2ℤ",
  // "Curves with trivial torsion", "Mordell curves with rank lower bound = 3".
  const rankPhrase = restricted ? `rank lower bound ${eq ? '=' : '≥'} ${n}` : null
  const phrases = [rankPhrase, subset?.phrase ?? null].filter((x) => x != null)
  const pageTitle =
    phrases.length || subset != null
      ? `${subset?.noun ?? 'Curves'}${phrases.length ? ` with ${phrases.join(' and ')}` : ''}`
      : 'All curves'
  const heading = escapeHtml(pageTitle)
  // The (HTML-escaped) URL of this view with some of its state changed,
  // leaving out whatever is the default; a change of sort or filter starts
  // again at page 1. curves.js builds the same query from the controls.
  interface View {
    sortKey: string
    sortDir: number
    minrank: number | null // the rank filter, when it restricts anything
    eq: boolean
    subset: { kind: string; key: string } | null
    page: number
  }
  const current: View = { sortKey, sortDir, minrank: restricted ? n : null, eq, subset, page: paged.page }
  const viewHref = (change: Partial<View>): string => {
    const v = { ...current, page: 1, ...change }
    const q = new URLSearchParams()
    if (v.sortKey !== 'rank' || v.sortDir !== -1) {
      q.set('sort', v.sortKey)
      if (v.sortDir === -1) q.set('dir', 'desc')
    }
    if (v.minrank != null) q.set('minrank', String(v.minrank))
    if (v.eq) q.set('rankmode', 'eq')
    if (v.subset != null) q.set(v.subset.kind, v.subset.key)
    if (v.page > 1) q.set('page', String(v.page))
    const qs = q.toString()
    return '/curves' + (qs ? '?' + qs.replace(/&/g, '&amp;') : '')
  }
  const links: RowLinks = {
    rank: (rank) => viewHref({ minrank: rank, eq: true }),
    torsion: (key) => viewHref({ subset: { kind: 'torsion', key } }),
  }
  // Record cells: for each metric, a curve is a record when no curve of equal
  // or higher rank has a strictly smaller value (ties share it) — the same
  // rule as store.recordBadges and the curve page's ★ badge, computed for all
  // rows at once by gate.boardRecords. The same within each torsion subgroup
  // and each family gives the records shown when one is selected.
  const records = boardRecords(curves)
  // Records within each pool, keyed by pool and then curve id; keysOf lists
  // the pools a curve is in.
  const poolRecords = (keysOf: (c: TableCurve) => readonly string[]): Map<string, Map<number, Records>> => {
    const pools = new Map<string, TableCurve[]>()
    for (const c of curves) {
      for (const k of keysOf(c)) {
        const g = pools.get(k)
        if (g) g.push(c)
        else pools.set(k, [c])
      }
    }
    return new Map([...pools].map(([k, list]) => [k, boardRecords(list)]))
  }
  const torsionRecords = new Map<number, Records>()
  const torsionKeys = (c: TableCurve): string[] => {
    const k = c.torsion != null ? torsionKey(c.torsion) : null
    return k != null ? [k] : []
  }
  for (const flags of poolRecords(torsionKeys).values()) {
    for (const [id, f] of flags) torsionRecords.set(id, f)
  }
  const familyRecords = poolRecords((c) => curveFamilies(c.c4, c.c6))
  const metricFlags = (f: Records | undefined): MetricRecords =>
    f ? { conductor: f.conductor, naive: f.naive, faltings: f.faltings, disc: f.discriminant } : {}
  const familyFlags = (c: TableCurve): Record<string, MetricRecords> =>
    Object.fromEntries(curveFamilies(c.c4, c.c6).map((k) => [k, metricFlags(familyRecords.get(k)?.get(c.id))]))
  const use = { torsion: subset?.kind === 'torsion', families: subset?.kind === 'family' ? [subset.key] : [] }
  const rows = paged.items
    .map((c) =>
      curveTableRow(c, metricFlags(records.get(c.id)), metricFlags(torsionRecords.get(c.id)), familyFlags(c), use, links),
    )
    .join('\n')
  // Clicking the active column reverses it; a new column gets its default
  // direction (high rank first, small values first).
  const headerHref = (key: string): string =>
    viewHref({ sortKey: key, sortDir: key === sortKey ? -sortDir : key === 'rank' ? -1 : 1 })
  const sortHeader = (key: string, label: string, extraClass = 'num', title = ''): string =>
    `<th class="${extraClass}"><a class="sort${key === sortKey ? (sortDir === 1 ? ' asc' : ' desc') : ''}" href="${headerHref(key)}"${title ? ` title="${title}"` : ''}>${label}</a></th>`
  const inner = `
      <p class="page-nav"><a href="/">&larr; home</a></p>
      <h2>${heading}</h2>
      <p class="page-subtitle">Click a column header to sort; click again to reverse. Curves missing a
      value (no primes of bad reduction supplied yet) sort last.</p>
      <p class="table-download"><a href="/database.json" download>Download the database (JSON) &darr;</a></p>
      <form class="table-controls" method="get" action="/curves">
        <label class="rank-filter">rank lower bound
          <select id="rank-op" name="rankmode" aria-label="rank lower bound comparison">
            <option value="gte">&ge;</option>
            <option value="eq"${eq ? ' selected' : ''}>=</option>
          </select>
          <input id="rank-filter" name="minrank" type="number" min="0" step="1" placeholder="${eq ? 'any' : '0'}" value="${hasFilter ? n : ''}" />
        </label>
        <label class="rank-filter">within
          <select id="subset-filter" name="subset" aria-label="torsion subgroup or family">${subsetOptions(subsets, subset)}</select>
        </label>${
          sortKey !== 'rank' || sortDir !== -1
            ? `
        <input type="hidden" name="sort" value="${sortKey}" />${sortDir === -1 ? '\n        <input type="hidden" name="dir" value="desc" />' : ''}`
            : ''
        }
        <noscript><button type="submit">apply</button></noscript>
        <span class="muted">showing ${pageRange(paged)}${paged.total !== curves.length ? ` &middot; ${curves.length} in all` : ''}</span>
      </form>
      <div class="table-scroll">
      <table class="curves-table" id="curves-table">
        <thead>
          <tr>
            ${sortHeader('id', 'curve', '')}
            <th>a-invariants</th>
            ${sortHeader('rank', 'rank')}
            <th class="torsion">torsion</th>
            ${sortHeader('conductor', 'log N', 'num', 'log conductor')}
            ${sortHeader('disc', '<span class="nowrap">log |&Delta;|</span>')}
            ${sortHeader('faltings', 'Faltings height')}
            ${sortHeader('naive', 'naive height')}
          </tr>
        </thead>
        <tbody>
          ${rows}
        </tbody>
      </table>
      </div>
      ${pagerNav(paged, (page) => viewHref({ page }))}
      <script src="/curves.js" defer></script>`
  // Every sort order and filter is a view of the one table; its later pages
  // are not search results of their own.
  return layout(
    `${pageTitle}${paged.page > 1 ? `, page ${paged.page}` : ''} — Elliptic Curve Rank Leaderboard`,
    inner,
    user,
    paged.page > 1 ? NOINDEX : canonicalLink('/curves'),
    'Every elliptic curve on the leaderboard as a sortable table: equation, rank lower bound, torsion subgroup, conductor, discriminant, Faltings height, and naive height.',
  )
}

export interface CurveRow {
  id: number
  curve_key: string
  c4: string
  c6: string
  ainvs: string // JSON [a1..a6]
  discriminant: string
  naive_height: number
  rank_lower_bound: number
  regulator: string // of the witness points; '' when not computed
  points: string // JSON [[x,y],...]
  conductor: string | null
  bad_primes: string | null // JSON array of decimal strings
  faltings_height: number | null
  torsion: string | null // JSON array of invariant factors, e.g. "[2,2]"
  submitter_user_id: number | null
  submitter_name: string | null
  created_at: string
  updated_at: string
}

// Format the Weierstrass equation from a-invariants [a1,a2,a3,a4,a6], dropping
// zero terms, omitting a coefficient of 1, and using real +/- operators.
function weierstrassEq(ainvs: string[]): string {
  const [a1, a2, a3, a4, a6] = ainvs.length === 2 ? ['0', '0', '0', ...ainvs] : ainvs
  // A term with coefficient `coeff` multiplying `v` (HTML; '' for the constant).
  const term = (coeff: string, v: string): { neg: boolean; body: string } | null => {
    const neg = coeff.startsWith('-')
    const mag = coeff.replace(/^[+-]/, '')
    if (mag === '0') return null
    if (v === '') return { neg, body: escapeHtml(mag) } // constant: keep magnitude
    if (mag === '1') return { neg, body: v } // 1·v → v
    return { neg, body: escapeHtml(mag) + v }
  }
  const append = (base: string, t: ReturnType<typeof term>): string =>
    t ? `${base} ${t.neg ? '&minus;' : '+'} ${t.body}` : base
  let lhs = 'y<sup>2</sup>'
  lhs = append(lhs, term(a1, 'xy'))
  lhs = append(lhs, term(a3, 'y'))
  let rhs = 'x<sup>3</sup>'
  rhs = append(rhs, term(a2, 'x<sup>2</sup>'))
  rhs = append(rhs, term(a4, 'x'))
  rhs = append(rhs, term(a6, ''))
  return `${lhs} = ${rhs}`
}

// weierstrassEq as plain text: "y² + y = x³ − 6349808647x + 193146346911036".
function weierstrassText(ainvs: string[]): string {
  return weierstrassEq(ainvs)
    .replace(/<sup>2<\/sup>/g, '\u00b2')
    .replace(/<sup>3<\/sup>/g, '\u00b3')
    .replace(/&minus;/g, '\u2212')
}

// A curve page's meta description: what tells this curve from the thousands
// of others in a search result — its equation, rank, torsion and conductor,
// then the start of its commentary. Long numbers are clipped.
function curveDescription(curve: CurveRow, ainvs: string[], comment: CommentView | null): string {
  const torsion = curve.torsion != null ? torsionText(curve.torsion) : null
  const facts = [
    `rank \u2265 ${curve.rank_lower_bound}`,
    torsion == null ? null : torsion === 'trivial' ? 'trivial torsion' : `torsion ${torsion}`,
    curve.conductor ? `conductor ${clip(curve.conductor, 40)}` : null,
  ].filter((x) => x != null)
  const note = comment?.content.replace(/\s+/g, ' ').trim()
  return `Elliptic curve ${clip(weierstrassText(ainvs), 120)} over \u211a: ${facts.join(', ')}.${note ? ` ${clip(note, 200)}` : ''}`
}

// Render a stored torsion structure (JSON array of invariant factors, e.g.
// "[2,2]") as the group it names: &#8484;/2&#8484; &times; &#8484;/2&#8484;, or
// "trivial" for "[]". Null when the stored value doesn't parse.
function torsionGroupHtml(torsion: string): string | null {
  const factors = torsionFactors(torsion)
  if (factors == null) return null
  if (factors.length === 0) return 'trivial'
  return `<span class="eqi">${factors.map((n) => `&#8484;/${n}&#8484;`).join(' &times; ')}</span>`
}

// A stored torsion structure's URL key, display HTML, and name as a record
// ("trivial torsion", "ℤ/5ℤ torsion"), for badges and links. Null when the
// value is missing or doesn't parse.
interface TorsionLabel {
  key: string
  html: string
  recordName: string
}

function torsionLabel(torsion: string | null | undefined): TorsionLabel | null {
  if (torsion == null) return null
  const key = torsionKey(torsion)
  const html = torsionGroupHtml(torsion)
  if (key == null || html == null) return null
  return { key, html, recordName: key === 'trivial' ? 'trivial torsion' : `${html} torsion` }
}

// URL key for a stored torsion structure: "trivial", or the invariant factors
// joined by "x" (e.g. "2x4"). Null when the stored value doesn't parse.
function torsionKey(torsion: string): string | null {
  const f = torsionFactors(torsion)
  return f == null ? null : f.length === 0 ? 'trivial' : f.join('x')
}

// The invariant factors of a stored torsion structure, smallest first
// (d1 | d2, the usual way to write e.g. Z/2Z x Z/4Z) — PARI's elltors, and
// hence the stored value, lists them largest first. Every display and URL key
// goes through here.
function torsionFactors(torsion: string): number[] | null {
  let factors: unknown
  try {
    factors = JSON.parse(torsion)
  } catch {
    return null
  }
  if (!Array.isArray(factors) || !factors.every((n) => Number.isInteger(n) && n > 1)) return null
  return (factors as number[]).slice().sort((a, b) => a - b)
}

// The torsion subgroups present among `curves`, in Mazur's order: trivial,
// then cyclic by order, then Z/2 x Z/2n by n. Labels are plain text (for
// <option>), e.g. "ℤ/2ℤ × ℤ/4ℤ".
function torsionGroups(curves: PlotCurve[]): { key: string; label: string }[] {
  const byKey = new Map<string, number[]>()
  for (const c of curves) {
    const factors = c.torsion == null ? null : torsionFactors(c.torsion)
    if (factors == null) continue
    byKey.set(factors.length === 0 ? 'trivial' : factors.join('x'), factors)
  }
  return [...byKey.entries()]
    .sort(([, a], [, b]) => a.length - b.length || (a.at(-1) ?? 0) - (b.at(-1) ?? 0))
    .map(([key, factors]) => ({ key, label: factorsText(factors) }))
}

// A stored torsion structure as plain text, e.g. "ℤ/2ℤ × ℤ/4ℤ", or "trivial"
// for "[]" (for Zulip messages). Null when the stored value doesn't parse.
export function torsionText(torsion: string): string | null {
  const factors = torsionFactors(torsion)
  return factors == null ? null : factorsText(factors)
}

// Invariant factors (smallest first) as plain text; see torsionText.
function factorsText(factors: number[]): string {
  return factors.length === 0 ? 'trivial' : factors.map((n) => `\u2124/${n}\u2124`).join(' \u00d7 ')
}

// A record pool the landing plot and the /curves table can be restricted to:
// one torsion subgroup or one family (see ./family). Both kinds share one
// selector (subsetOptions), whose option values are "torsion:<torsionKey>" and
// "family:<key>". Shareable URLs carry ?torsion=<key> or ?family=<key>; the
// no-JS forms submit the option value as ?subset=, accepted too (pickSubset).
interface Subset {
  kind: 'torsion' | 'family'
  key: string
  // <option> text, kept short so the selector fits beside the plot tabs (the
  // <optgroup> says which kind it is): "trivial torsion", "ℤ/2ℤ", "y² = x³ + k".
  option: string
  // Its <optgroup> label: "torsion", or the j-invariant that groups the
  // families ("j = 0"), each family of all such curves before its special case.
  group: string
  noun: string | null // family only: the table heading's noun, "Mordell curves"
  name: string | null // family only: its name in record titles, "congruent-number curves"
  phrase: string | null // torsion only: the heading's qualifier, "torsion ℤ/2ℤ"
  has: (c: PlotCurve) => boolean
}

export interface SubsetQuery {
  subset?: string
  torsion?: string
  family?: string
}

// The subsets some curve is in: the torsion groups in Mazur's order (see
// torsionGroups), then the families in FAMILIES order.
function subsetsOf(curves: PlotCurve[]): Subset[] {
  const torsion = torsionGroups(curves).map((g): Subset => {
    const phrase = g.key === 'trivial' ? 'trivial torsion' : `torsion ${g.label}`
    return { kind: 'torsion', key: g.key, option: g.key === 'trivial' ? phrase : g.label, group: 'torsion', noun: null, name: null, phrase, has: (c) => c.torsion != null && torsionKey(c.torsion) === g.key }
  })
  const present = new Set(curves.flatMap((c) => curveFamilies(c.c4, c.c6)))
  const families = FAMILIES.filter((f) => present.has(f.key)).map((f): Subset => ({
    kind: 'family',
    key: f.key,
    option: f.label,
    group: `j = ${f.j}`,
    noun: f.name[0].toUpperCase() + f.name.slice(1),
    name: f.name,
    phrase: null,
    has: (c) => curveFamilies(c.c4, c.c6).includes(f.key),
  }))
  return [...torsion, ...families]
}

// The families a curve is in (see ./family), in FAMILIES order.
function familiesOf(c: { c4: string; c6: string }): Family[] {
  return curveFamilies(c.c4, c.c6).map((k) => familyByKey(k)!)
}

// The subset a query selects: ?subset= (from a no-JS form), else ?family=,
// else ?torsion=. Only offered subsets count; anything else means all curves.
function pickSubset(subsets: Subset[], q: SubsetQuery): Subset | null {
  const [kind, key] = q.subset ? q.subset.split(':') : q.family ? ['family', q.family] : ['torsion', q.torsion]
  return subsets.find((s) => s.kind === kind && s.key === key) ?? null
}

// A subset's query parameter, e.g. "torsion=2x4" or "family=mordell".
function subsetParam(s: Subset): string {
  return `${s.kind}=${s.key}`
}

// The selector's options: all curves, then each group of subsets under its
// <optgroup> (torsion, then the families by j-invariant).
function subsetOptions(subsets: Subset[], sel: Subset | null): string {
  const groups = [...new Set(subsets.map((s) => s.group))]
  const optgroup = (group: string): string => {
    const opts = subsets
      .filter((s) => s.group === group)
      .map((s) => `<option value="${s.kind}:${s.key}"${s.noun ? ` title="${s.noun}"` : ''}${s === sel ? ' selected' : ''}>${s.option}</option>`)
    return `<optgroup label="${group}">${opts.join('')}</optgroup>`
  }
  return `<option value=""${sel == null ? ' selected' : ''}>all curves</option>${groups.map(optgroup).join('')}`
}

// Record badge for a curve-page metric: shown when no curve of equal or higher
// rank has a smaller value. Links to the table filtered to that rank and sorted
// by the metric, so the curve appears at the top among its rivals.
function badge(isRecord: boolean, rank: number, sort: string): string {
  if (!isRecord) return ''
  return ` <a class="record-badge" href="/curves?sort=${sort}&amp;minrank=${rank}" title="smallest on the board among curves of rank &ge; ${rank}">&#9733; record for rank &ge; ${rank}</a>`
}

// The badge for a record within the curve's torsion subgroup, shown only where
// the curve has no overall record (which would imply it). Styled like the
// overall badge but with a hollow star (☆ vs ★), the lesser record; the text
// says which record it is. Links to the table filtered to that rank and
// subgroup.
function torsionBadge(isRecord: boolean, rank: number, sort: string, torsion: string): string {
  const t = torsionLabel(torsion)
  if (!isRecord || t == null) return ''
  return ` <a class="record-badge torsion-badge" href="/curves?sort=${sort}&amp;minrank=${rank}&amp;torsion=${t.key}" title="smallest on the board among curves of rank &ge; ${rank} with this torsion subgroup">&#9734; record for ${t.recordName}, rank &ge; ${rank}</a>`
}

// The badge for a record within the curve's family (see ./family), shown, like
// torsionBadge, only where the curve has no overall record.
function familyBadge(isRecord: boolean, rank: number, sort: string, family: Family): string {
  if (!isRecord) return ''
  return ` <a class="record-badge torsion-badge" href="/curves?sort=${sort}&amp;minrank=${rank}&amp;family=${family.key}" title="smallest on the board among ${family.name} of rank &ge; ${rank}">&#9734; record for ${family.name}, rank &ge; ${rank}</a>`
}

// Escape commentary, turning `curve#<id>` and `curve #<id>` references (also
// with a capital C) into links to that curve (see diff.CURVE_REF), keeping the
// text as written.
function renderCommentContent(content: string): string {
  let out = ''
  let last = 0
  for (const m of content.matchAll(CURVE_REF)) {
    out += escapeHtml(content.slice(last, m.index))
    out += `<a href="/curve/${m[1]}">${m[0]}</a>`
    last = (m.index ?? 0) + m[0].length
  }
  return out + escapeHtml(content.slice(last))
}

function commentSection(curveId: number, comment: CommentView | null, user: User | null): string {
  const hasContent = !!comment && comment.content.length > 0
  const body = hasContent
    ? `<div class="comment-body">${renderCommentContent(comment!.content)}</div>`
    : `<p class="muted">No commentary yet.</p>`
  const meta = comment
    ? `<p class="comment-meta">last edited ${comment.author_id != null ? `by ${userLink(comment.author_id, comment.author)} ` : ''}at ${utcTime(comment.created_at)} &middot; <a href="/curve/${curveId}/commentary-history">history</a></p>`
    : ''
  const editor = user
    ? `<details class="comment-edit">
          <summary>edit</summary>
          <form method="post" action="/curve/${curveId}/commentary">
            <p class="comment-guide">Commentary is a shared note about this curve: how it was found and by whom, its construction, what is known about its rank, and references. Add to what others have written rather than replacing it. Contact details and descriptions of your other work belong in the About section of <a href="/profile">your profile</a>, which every edit you make links to. <a href="/api#commentary">Full guidance</a>.</p>
            <textarea name="content" rows="6" maxlength="${COMMENT_MAX}">${escapeHtml(comment?.content ?? '')}</textarea>
            <div><button type="submit">save</button> <span class="muted">plain text; <code>curve#123</code> or <code>curve #123</code> links to curve 123; submit empty to clear</span></div>
          </form>
        </details>`
    : `<p class="muted"><a href="/auth/github">Log in</a> to ${hasContent ? 'edit' : 'add'} commentary.</p>`
  return `<section class="comment-section" id="commentary">
        <h3>Commentary</h3>
        ${body}
        ${meta}
        ${editor}
      </section>`
}

// Which of a curve's metrics are records for its rank (no curve of equal or
// higher rank does better). Computed by the route; rendered as badges.
export interface RecordFlags {
  naive: boolean
  faltings: boolean
  conductor: boolean
  discriminant: boolean
}

// Form (on the curve page) for supplying the primes of bad reduction
// when they are
// not yet recorded, backfilling the conductor. `error` is
// shown when a prior submission was rejected.
function badPrimesSection(curveId: number, user: User | null, error: string | null): string {
  const err = error ? `<p class="result-errors primes-error">${escapeHtml(error)}</p>` : ''
  const body = user
    ? `<form method="post" action="/curve/${curveId}/primes" class="primes-form">
          ${err}
          <label class="field">
            <span>primes of bad reduction <span class="muted">&mdash; comma- or space-separated. Equivalently, primes dividing the minimal discriminant.</span></span>
            <input type="text" name="primes" autocomplete="off" />
          </label>
          <div class="submit-row">
            <button type="submit" name="mode" value="manual">Record</button>
            <button type="submit" name="mode" value="auto" class="secondary">Compute automatically</button>
            <span class="muted">&mdash; or let it find them by bounded trial division (gives up on hard cases)</span>
          </div>
        </form>`
    : `<p class="muted"><a href="/auth/github">Log in</a> to supply the primes of bad reduction.</p>`
  return `<section class="primes-section" id="bad-primes">
        <h3>Primes of bad reduction not yet recorded</h3>
        <p class="muted">Supplying the primes of bad reduction records this curve's conductor.</p>
        ${body}
      </section>`
}

// One line of a curve's contribution history, e.g.
// "rank ≥ 3 → ≥ 5 · alice · 2026-09-01 12:00:00 UTC".
function eventLine(e: CurveEvent): string {
  const what =
    e.kind === 'rank_improved'
      ? `rank &ge; ${e.old_rank} &rarr; &ge; ${e.new_rank}`
      : 'primes of bad reduction recorded'
  return `<li>${what} &middot; ${userLink(e.user_id, e.user)} &middot; ${utcTime(e.created_at)}</li>`
}

export function curveDetailPage(
  curve: CurveRow,
  comment: CommentView | null = null,
  user: User | null = null,
  records: { overall: RecordFlags; torsion: RecordFlags | null; families: Record<string, RecordFlags> } = {
    overall: { naive: false, faltings: false, conductor: false, discriminant: false },
    torsion: null,
    families: {},
  },
  primesError: string | null = null,
  // Later contributions (rank improvements, primes recorded), oldest first.
  events: CurveEvent[] = [],
): string {
  let ainvs: string[] = []
  let points: [string, string][] = []
  let badPrimes: string[] = []
  try {
    ainvs = JSON.parse(curve.ainvs)
    points = JSON.parse(curve.points)
    if (curve.bad_primes) badPrimes = JSON.parse(curve.bad_primes)
  } catch {
    /* leave empty */
  }
  const eq = weierstrassEq(ainvs)
  const torsionHtml = curve.torsion != null ? torsionGroupHtml(curve.torsion) : null
  const families = familiesOf(curve)
  // Per metric: the overall record badge, else the torsion-subgroup and family
  // ones (a curve may hold several; a subfamily's is left out where the
  // parent family's implies it).
  const badges = (metric: keyof RecordFlags, sort: string): string =>
    records.overall[metric]
      ? badge(true, curve.rank_lower_bound, sort)
      : (curve.torsion != null && records.torsion
          ? torsionBadge(records.torsion[metric], curve.rank_lower_bound, sort, curve.torsion)
          : '') +
        families
          .map((f) => {
            const holds = (key: string): boolean => !!records.families[key]?.[metric]
            return familyBadge(holds(f.key) && !impliedByParent(f.key, holds), curve.rank_lower_bound, sort, f)
          })
          .join('')
  const pointList = points
    .map(([x, y]) => `<li><code>(${escapeHtml(x)}, ${escapeHtml(y)})</code></li>`)
    .join('\n          ')
  const submitter = userLink(curve.submitter_user_id, curve.submitter_name)
  // The original submitter keeps "submitted by"; later contributors are
  // credited line by line. With no contributions the bare "last updated"
  // timestamp stands in (it may still differ from "submitted at" on curves
  // whose history predates the log).
  const historyRow = events.length
    ? `<dt>later contributions</dt><dd><ul class="curve-history">${events.map(eventLine).join('')}</ul></dd>`
    : `<dt>last updated</dt><dd>${utcTime(curve.updated_at)}</dd>`
  const inner = `
      <p class="page-nav"><a href="/">&larr; home</a> &nbsp;&middot;&nbsp; <a href="/curves">all curves</a> &nbsp;&middot;&nbsp; <a href="/curve/${curve.id}.json" download>JSON &darr;</a></p>
      <h2>curve #${curve.id}</h2>
      <div class="curve-eq eq">${eq}</div>
      <figure class="curve-plot" id="curve-plot" hidden data-ainvs="${escapeHtml(JSON.stringify(ainvs))}" data-points="${escapeHtml(JSON.stringify(points))}">
        <svg viewBox="0 0 600 380" role="img" aria-label="real locus of the curve with its witness points"></svg>
        <figcaption class="muted"></figcaption>
      </figure>
      <script src="/curve-plot.js" defer></script>
      <dl class="result-meta curve-meta">
        <dt>a-invariants</dt><dd><code>[${ainvs.map(escapeHtml).join(', ')}]</code></dd>
        <dt>c-invariants</dt><dd><code class="break">[${escapeHtml(curve.c4)}, ${escapeHtml(curve.c6)}]</code></dd>
        <dt>rank (lower bound)</dt><dd><a href="/curves?sort=conductor&amp;minrank=${curve.rank_lower_bound}&amp;rankmode=eq" title="all curves with rank lower bound = ${curve.rank_lower_bound}, by increasing conductor">&ge; ${curve.rank_lower_bound}</a></dd>
        ${torsionHtml ? `<dt>torsion subgroup</dt><dd>${torsionHtml}</dd>` : ''}
        ${
          families.length
            ? `<dt>${families.length === 1 ? 'family' : 'families'}</dt><dd>${families
                .map((f) => `<a href="/curves?family=${f.key}" title="show only ${f.name}">${f.html}</a> (${f.name})`)
                .join('; ')}</dd>`
            : ''
        }
        ${curve.conductor ? `<dt>conductor (N)</dt><dd><code class="break">${escapeHtml(curve.conductor)}</code>${badges('conductor', 'conductor')}</dd>` : ''}
        <dt>discriminant (&Delta;)</dt><dd><code class="break">${escapeHtml(curve.discriminant)}</code>${badges('discriminant', 'disc')}</dd>
        ${curve.faltings_height != null ? `<dt>Faltings height</dt><dd>${curve.faltings_height.toFixed(4)}${badges('faltings', 'faltings')}</dd>` : ''}
        <dt>naive height</dt><dd>${curve.naive_height.toFixed(4)}${badges('naive', 'naive')}</dd>
        ${badPrimes.length ? `<dt>primes of bad reduction</dt><dd><code class="break">${badPrimes.map(escapeHtml).join(', ')}</code></dd>` : ''}
        <dt>regulator of witness points</dt><dd>${curve.regulator ? `<code>${escapeHtml(curve.regulator)}</code>` : REGULATOR_NOT_COMPUTED}</dd>
        <dt>submitted by</dt><dd>${submitter}</dd>
        <dt>submitted at</dt><dd>${utcTime(curve.created_at)}</dd>
        ${historyRow}
      </dl>
      <section class="witness">
        <h3>Witness: ${points.length ? `${points.length} independent point${points.length === 1 ? '' : 's'}` : 'no points (rank &ge; 0 needs none)'}
          ${
            user
              ? `<a class="improve-link" href="/curve/${curve.id}/improve" title="edit or extend this curve's witness points, to improve its rank bound">add more points &rarr;</a>`
              : `<a class="improve-link" href="/auth/github?return_to=${encodeURIComponent(`/curve/${curve.id}/improve`)}" title="log in, then edit or extend this curve's witness points">log in to add more points &rarr;</a>`
          }</h3>
        <ul class="point-list">
          ${pointList}
        </ul>
      </section>
      ${curve.conductor == null ? badPrimesSection(curve.id, user, primesError) : ''}
      ${commentSection(curve.id, comment, user)}`
  return layout(
    `curve #${curve.id} (rank ≥ ${curve.rank_lower_bound}) — Elliptic Curve Rank Leaderboard`,
    inner,
    user,
    canonicalLink(`/curve/${curve.id}`),
    curveDescription(curve, ainvs, comment),
  )
}

// The curve an /improve page is about: its stored (global minimal) model, its
// witness, and its rank bound (store.loadWitness).
export interface ImproveCurve {
  id: number
  ainvs: string[]
  points: [string, string][]
  rank: number
}

// /curve/:id/improve — "add more points" on a curve page leads here. The
// points box holds the whole witness, prefilled with the one on record, and
// what is submitted is exactly what is verified: an improver usually has a
// complete independent set rather than "extras", and may want to replace
// points, not only add them. Unlike the landing page's form, the equation is
// fixed, so there is none to mistype, and there is no commentary or primes
// field (a submission cannot change either for a curve that has them).
// `error` and `entered` re-show a submission that could not be parsed.
export function improvePage(
  curve: ImproveCurve,
  user: User | null = null,
  error: string | null = null,
  entered: string | null = null,
): string {
  const k = curve.points.length
  const here = `/curve/${curve.id}/improve`
  const text = entered ?? curve.points.map(([x, y]) => `${x}, ${y}`).join('\n')
  // Tall enough to show the witness and a few new lines without scrolling.
  const rows = Math.min(Math.max(text.split('\n').length + 3, 6), 24)
  const inner = `
      <p class="page-nav"><a href="/curve/${curve.id}">&larr; curve #${curve.id}</a></p>
      <section class="submit">
        <h2>Add points to curve #${curve.id}</h2>
        <div class="curve-eq eq">${weierstrassEq(curve.ainvs)}</div>
        <p class="submit-help">This curve is on record at rank &ge; ${curve.rank}.
        ${
          k
            ? `Its witness of ${k} independent point${k === 1 ? '' : 's'} is below: add your new point(s), or replace points, and submit.`
            : 'It has no witness points yet: enter some below and submit.'
        }
        All points are on the equation above (the curve's global minimal model) and must be independent
        in <span class="eqi">E(&#8474;)</span> modulo torsion. The record improves if they prove a rank
        above ${curve.rank}.</p>
        ${error ? `<p class="form-error">${escapeHtml(error)}</p>` : ''}
        <form method="post" action="${here}">
          <label class="field">
            <span>points <span class="muted">&mdash; the whole witness, one point per line, <code>x, y</code> (integers or rationals like <code>3/16</code>); bracketed forms such as <code>(x, y)</code> or a PARI vector <code>[[x, y], ...]</code> are accepted too</span></span>
            <textarea name="points" rows="${rows}" ${user ? 'required' : 'disabled'}>${escapeHtml(text)}</textarea>
          </label>
          <div class="submit-row">${
            user
              ? '<button type="submit">Submit</button>'
              : `<a class="login-to-submit" href="/auth/github?return_to=${encodeURIComponent(here)}">Log in to submit</a>`
          }</div>
        </form>
        <p class="muted">To submit the curve in another model, use the
        <a href="/?from=${curve.id}#submit">main form</a>, prefilled with this curve. Commentary is
        edited on <a href="/curve/${curve.id}#commentary">the curve's page</a>.</p>
      </section>`
  return layout(`Add points to curve #${curve.id} — Elliptic Curve Rank Leaderboard`, inner, user, NOINDEX)
}

// An edit to commentary shown as a word diff against the version before it:
// removed text in <del>, inserted text in <ins>, each still rendered by
// renderCommentContent so curve references keep their links.
// With `excerpt`, only the changes and some context around them (see
// diff.excerptDiff), for the activity feed.
function renderCommentDiff(before: string, after: string, excerpt = false): string {
  const segs = diffWords(before, after)
  return (excerpt ? excerptDiff(segs) : segs)
    .map((s) => {
      const html = renderCommentContent(s.text)
      return s.op === '-' ? `<del>${html}</del>` : s.op === '+' ? `<ins>${html}</ins>` : html
    })
    .join('')
}

export function commentHistoryPage(
  curve: CurveRow,
  entries: CommentView[],
  user: User | null = null,
): string {
  // Entries are newest first, so each one's previous version is the next
  // entry. The first version has nothing to diff against and is shown as is.
  const list = entries.length
    ? entries
        .map((e, i) => {
          const prev = entries[i + 1]
          const note =
            e.content.length === 0 ? ' &middot; cleared' : prev && prev.content === e.content ? ' &middot; no change' : ''
          const body =
            prev == null
              ? e.content.length > 0
                ? `<div class="comment-body">${renderCommentContent(e.content)}</div>`
                : ''
              : prev.content.length > 0 || e.content.length > 0
                ? `<div class="comment-body comment-diff">${renderCommentDiff(prev.content, e.content)}</div>`
                : ''
          return `<li>
          <p class="comment-meta">${e.author_id != null ? userLink(e.author_id, e.author) : '<span class="muted">(deleted user)</span>'} &middot; ${utcTime(e.created_at)}${note}</p>
          ${body}
        </li>`
        })
        .join('\n')
    : `<li class="muted">No commentary yet.</li>`
  const inner = `
      <p class="page-nav"><a href="/curve/${curve.id}">&larr; curve #${curve.id}</a></p>
      <h2>Commentary history</h2>
      <p class="page-subtitle">${entries.length} edit${entries.length === 1 ? '' : 's'}${entries.length > 1 ? ', newest first, each shown as changes from the version before it: <del>removed</del>, <ins>added</ins>' : ''}.</p>
      <ul class="comment-history">${list}</ul>`
  return layout('Commentary history — Elliptic Curve Rank Leaderboard', inner, user, NOINDEX)
}

// A feed entry's compact record badges: which metrics the curve currently
// holds overall records for at its rank (★, same rule as the curve page's
// badges), then those it holds only within its torsion subgroup or only within
// one of its families (☆, as the curve page's torsion and family badges). Each metric
// links to the table filtered to that rank (and subset) and sorted by the
// metric.
const ACTIVITY_METRICS: [keyof RecordFlags, string, string][] = [
  ['conductor', 'conductor', 'conductor'],
  ['discriminant', 'disc', 'discriminant'],
  ['faltings', 'faltings', 'Faltings height'],
  ['naive', 'naive', 'naive height'],
]

function activityRecordBadges(
  overall: RecordFlags | undefined,
  inGroup: RecordFlags | undefined,
  inFamilies: Record<string, RecordFlags> | undefined,
  rank: number,
  t: TorsionLabel | null,
  families: Family[],
): string {
  let out = ''
  const held = ACTIVITY_METRICS.filter(([m]) => overall?.[m])
  if (held.length > 0) {
    const links = held.map(([, sort, name]) => `<a href="/curves?sort=${sort}&amp;minrank=${rank}">${name}</a>`)
    out += ` <span class="record-badge activity-badge" title="smallest on the board among curves of rank &ge; ${rank}">&#9733; record for rank &ge; ${rank}: ${links.join(', ')}</span>`
  }
  const groupOnly = ACTIVITY_METRICS.filter(([m]) => inGroup?.[m] && !overall?.[m])
  if (t != null && groupOnly.length > 0) {
    const links = groupOnly.map(([, sort, name]) => `<a href="/curves?sort=${sort}&amp;minrank=${rank}&amp;torsion=${t.key}">${name}</a>`)
    out += ` <span class="record-badge torsion-badge activity-badge" title="smallest on the board among curves of rank &ge; ${rank} with this torsion subgroup">&#9734; record for ${t.recordName}, rank &ge; ${rank}: ${links.join(', ')}</span>`
  }
  for (const family of families) {
    const familyOnly = ACTIVITY_METRICS.filter(([m]) => {
      const holds = (key: string): boolean => !!inFamilies?.[key]?.[m]
      return holds(family.key) && !overall?.[m] && !impliedByParent(family.key, holds)
    })
    if (familyOnly.length === 0) continue
    const links = familyOnly.map(([, sort, name]) => `<a href="/curves?sort=${sort}&amp;minrank=${rank}&amp;family=${family.key}">${name}</a>`)
    out += ` <span class="record-badge torsion-badge activity-badge" title="smallest on the board among ${family.name} of rank &ge; ${rank}">&#9734; record for ${family.name}, rank &ge; ${rank}: ${links.join(', ')}</span>`
  }
  return out
}

// Recent-activity feed: submissions, later contributions, and commentary
// edits, newest first. `records` holds each curve's current record flags,
// overall and within its torsion subgroup and families, keyed by curve id.
export function activityPage(
  items: ActivityItem[],
  records: BatchRecords,
  older: ActivityCursor | null,
  newer: ActivityCursor | null,
  user: User | null = null,
): string {
  const entry = (a: ActivityItem): string => {
    const link = `<a href="/curve/${a.curve_id}">curve #${a.curve_id}</a>`
    const meta = `<p class="activity-meta">${utcTime(a.ts)} &middot; ${userLink(a.user_id, a.user)}</p>`
    // Nontrivial torsion (trivial or unrecorded shows nothing), linking to the
    // table filtered to that subgroup.
    const t = torsionLabel(a.torsion)
    const tors = t != null && t.key !== 'trivial'
      ? `torsion <a href="/curves?torsion=${t.key}" title="show only curves with this torsion subgroup">${t.html}</a>, `
      : ''
    // The families, if any, each linking to the table filtered to it.
    const families = familiesOf(a)
    const fam = families.map((f) => `<a href="/curves?family=${f.key}" title="show only ${f.name}">${f.html}</a>, `).join('')
    const badges = activityRecordBadges(
      records.overall.get(a.curve_id),
      records.torsion.get(a.curve_id),
      records.families.get(a.curve_id),
      a.rank,
      t,
      families,
    )
    const context = `${tors}${fam}log |&Delta;| = ${logBigInt(a.discriminant).toFixed(2)}${badges}`
    if (a.kind === 'submission') {
      return `<li>
          ${meta}
          <p class="activity-line">submitted ${link} &mdash; rank &ge; ${a.rank}, ${context}</p>
        </li>`
    }
    if (a.kind === 'rank_improved') {
      return `<li>
          ${meta}
          <p class="activity-line">improved ${link} from rank &ge; ${a.old_rank} to rank &ge; ${a.new_rank} &mdash; ${context}</p>
        </li>`
    }
    if (a.kind === 'primes_recorded') {
      return `<li>
          ${meta}
          <p class="activity-line">recorded the primes of bad reduction of ${link} &mdash; rank &ge; ${a.rank}, ${context}</p>
        </li>`
    }
    // A first commentary (or one added after a clear) is shown as is; an edit
    // to existing commentary as a diff excerpt against the version before it.
    // A save that changed nothing gets no body.
    const cleared = !a.content || a.content.length === 0
    const unchanged = !cleared && a.prev_content === a.content
    const edited = !cleared && !!a.prev_content
    const history = `(<a href="/curve/${a.curve_id}/commentary-history">history</a>)`
    const line = cleared
      ? `cleared commentary on ${link}`
      : unchanged
        ? `re-saved commentary on ${link} (no change)`
        : edited
          ? `edited commentary on ${link} ${history}`
          : `commented on ${link}`
    const body = cleared || unchanged
      ? ''
      : edited
        ? `<div class="comment-body comment-diff">${renderCommentDiff(a.prev_content!, a.content!, true)}</div>`
        : `<div class="comment-body">${renderCommentContent(clipText(a.content!, 280))}</div>`
    return `<li>
          ${meta}
          <p class="activity-line">${line}</p>
          ${body}
        </li>`
  }
  const list = items.length
    ? `<ul class="activity">${items.map(entry).join('\n')}</ul>`
    : `<p class="muted">No activity yet.</p>`
  const newerLink = newer
    ? `<a href="/recent?after=${encodeURIComponent(encodeCursor(newer))}">&larr; newer</a>`
    : `<span class="muted">&larr; newer</span>`
  const olderLink = older
    ? `<a href="/recent?before=${encodeURIComponent(encodeCursor(older))}">older &rarr;</a>`
    : `<span class="muted">older &rarr;</span>`
  const newest = newer ? `<a href="/recent">newest</a>` : `<span class="muted">newest</span>`
  const inner = `
      <p class="page-nav"><a href="/">&larr; home</a></p>
      <h2>Recent activity</h2>
      ${list}
      <nav class="pager">${newerLink} ${newest} ${olderLink}</nav>
      <script src="/relative-time.js" defer></script>`
  // Only the top of the feed is a page to index; `newer` is set on the rest.
  return layout(
    'Recent activity — Elliptic Curve Rank Leaderboard',
    inner,
    user,
    newer ? NOINDEX : canonicalLink('/recent'),
    'The newest curves, rank improvements, and commentary edits on the Elliptic Curve Rank Leaderboard.',
  )
}

// Render a number-ish string, truncating very long values with an ellipsis.
function clip(s: string, n = 60): string {
  return s.length > n ? s.slice(0, n) + '…' : s
}

// Outcome of recording a submitted curve on the leaderboard.
export type SubmitInfo = RecordStatus

// "14th by naive height, 12th by Faltings height, and 11th by log |Δ|" — where a
// declined curve placed on each metric it could be judged on.
function placementPhrase(p: Placement): string {
  const ord = (n: number) => {
    const teens = n % 100 >= 11 && n % 100 <= 13
    const suffix = teens ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'
    return `${n}${suffix}`
  }
  const parts = [`${ord(p.naive)} by naive height`]
  if (p.faltings != null) parts.push(`${ord(p.faltings)} by Faltings height`)
  if (p.conductor != null) parts.push(`${ord(p.conductor)} by conductor`)
  parts.push(`${ord(p.disc)} by log |&Delta;|`)
  return `${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}`
}

// Shown under the leaderboard status when the submission carried commentary
// that was not recorded (RecordStatus.commentaryRecorded === false): says why,
// and gives the text back so it is not lost with the form.
function commentaryNotRecorded(submit: SubmitInfo | null, commentary: string | undefined): string {
  if (!submit || submit.commentaryRecorded !== false || !commentary) return ''
  const why =
    submit.status === 'declined'
      ? 'The curve was not added to the leaderboard, so there is nothing to attach it to.'
      : `<a href="/curve/${submit.id}">Curve #${submit.id}</a> already has commentary, which a submission never
        replaces. To add to it, use <em>edit</em> under the commentary on
        <a href="/curve/${submit.id}#commentary">the curve's page</a>.`
  return `<div class="commentary-not-recorded">
          <p><strong>Your commentary was not recorded.</strong> ${why} You entered:</p>
          <div class="comment-body">${escapeHtml(commentary)}</div>
        </div>`
}

function leaderboardStatus(submit: SubmitInfo | null): string {
  if (!submit) return ''
  if (submit.status === 'declined') {
    const noConductor =
      submit.placement.conductor == null
        ? ' The conductor was not compared because no primes of bad reduction were supplied; if the curve is competitive on conductor, resubmit with them.'
        : ''
    const torsionGroup = torsionGroupHtml(submit.torsion) ?? `<code>${escapeHtml(submit.torsion)}</code>`
    const torsionNote = ` Among those with torsion subgroup ${torsionGroup} it places ${placementPhrase(submit.torsionPlacement)}.`
    const familyNote = submit.families
      .map((key) => {
        const family = familyByKey(key)
        const p = submit.familyPlacements[key]
        return family != null && p != null ? ` Among ${family.name} (${family.html}) it places ${placementPhrase(p)}.` : ''
      })
      .join('')
    // Rendered at the top of the result, directly under the heading: the
    // outcome is the one thing a submitter needs to see.
    return `<p class="leaderboard-status declined"><strong>Not added to the leaderboard.</strong> A curve not yet on
      the board must place in the top ${submit.limit} on some metric among curves of rank &ge; ${submit.rank},
      overall, among those with the same torsion subgroup, or among those in one of its families. Overall this one places
      ${placementPhrase(submit.placement)}.${torsionNote}${familyNote}${noConductor}
      <a href="/curves?minrank=${submit.rank}">see the curves of rank &ge; ${submit.rank} &rarr;</a></p>`
  }
  let msg: string
  let added = true
  switch (submit.status) {
    case 'created':
      {
        // The pools that let the curve in, when the overall board did not.
        const pools = [
          submit.viaTorsion ? 'those with the same torsion subgroup' : null,
          ...(submit.viaFamilies ?? []).map((key) => familyByKey(key)?.name ?? null),
        ].filter((x) => x != null)
        msg = pools.length
          ? `Added to the leaderboard as a top-${boardTopK(submit.rank)} curve among ${pools.join(' and among ')}.`
          : 'Added to the leaderboard.'
      }
      break
    case 'improved':
      msg = `Improved this curve's record from rank &ge; ${submit.previousRank} to rank &ge; ${submit.rank}.`
      break
    case 'unchanged':
      msg = `Already on the leaderboard at rank &ge; ${submit.rank}; this witness didn't improve it.`
      added = false
      break
  }
  const cond = submit.conductorRecorded ? ' Conductor recorded.' : ''
  const tick = added || submit.conductorRecorded ? '&#10003; ' : ''
  const cls = added || submit.conductorRecorded ? 'leaderboard-status added' : 'leaderboard-status'
  const link = ` <a href="/curve/${submit.id}">view the curve &rarr;</a>`
  return `<p class="${cls}">${tick}${msg}${cond}${link}</p>`
}

export function submitResultPage(
  result: VerifyResult,
  user: User | null = null,
  submit: SubmitInfo | null = null,
  // The commentary submitted with the curve, if any: shown back when it was
  // not recorded.
  commentary?: string,
  // Where the submission came from, when not the landing page's form: the
  // link back to it.
  origin: { href: string; label: string } | null = null,
): string {
  let inner: string
  if (result.ok && result.independence) {
    const ind = result.independence
    const c = result.curve!
    // "Accepted" only when the submission changed the board (new curve, higher
    // rank, or a newly recorded conductor); otherwise "Verified" — the proof
    // checked out but nothing was written. A declined submission additionally
    // leads with the outcome and drops the green accent.
    const declined = submit?.status === 'declined'
    const wrote =
      submit != null && submit.status !== 'declined' && (submit.status !== 'unchanged' || !!submit.conductorRecorded)
    inner = `
      <p class="page-nav">${origin ? `<a href="${origin.href}">&larr; ${origin.label}</a>` : '<a href="/">&larr; submit another</a>'}</p>
      <div class="result ${declined ? 'result-declined' : 'result-accepted'}">
        <h2>&#10003; ${wrote ? 'Accepted' : 'Verified'}: rank &ge; ${ind.rankLowerBound}</h2>
        ${declined ? leaderboardStatus(submit) + commentaryNotRecorded(submit, commentary) : ''}
        <dl class="result-meta">
          <dt>points</dt><dd>${result.points.length ? `${result.points.length}, all on the curve and independent` : 'none (rank &ge; 0)'}</dd>
          ${
            ind.certificate
              ? `<dt>certificate</dt><dd>quadratic characters at ${ind.certificate.primes.length} good primes (2-descent, exact)</dd>`
              : ''
          }
          <dt>regulator of witness points</dt><dd>${ind.regulator != null ? `<code>${escapeHtml(clip(ind.regulator))}</code>` : REGULATOR_NOT_COMPUTED}</dd>
          ${result.conductor ? `<dt>conductor</dt><dd><code>${escapeHtml(clip(result.conductor, 80))}</code></dd>` : ''}
          <dt>minimal discriminant</dt><dd><code>${escapeHtml(clip(c.discriminant, 80))}</code></dd>
          ${result.faltingsHeight ? `<dt>Faltings height</dt><dd><code>${escapeHtml(clip(result.faltingsHeight))}</code></dd>` : ''}
          <dt>naive height</dt><dd><code>${escapeHtml(clip(result.height!.naiveLogHeight))}</code></dd>
        </dl>
        <p class="result-method">${escapeHtml(ind.method)}.</p>
        ${
          result.conductorNote
            ? result.conductor
              ? `<p class="muted">Supplied primes ignored: ${escapeHtml(result.conductorNote)}. The primes of bad reduction were recovered automatically by trial division.</p>`
              : `<p class="muted">Conductor not recorded: ${escapeHtml(result.conductorNote)}.</p>`
            : ''
        }
        ${declined ? '' : leaderboardStatus(submit) + commentaryNotRecorded(submit, commentary)}
      </div>`
  } else {
    const offCurve = result.points.filter((p) => !p.onCurve).length
    const detail =
      result.points.length && offCurve
        ? `<p>${offCurve} of ${result.points.length} point(s) are not on the curve.</p>`
        : ''
    inner = `
      <p class="page-nav">${origin ? `<a href="${origin.href}">&larr; ${origin.label}</a>` : '<a href="/">&larr; back</a>'}</p>
      <div class="result result-rejected">
        <h2>&#10007; Not accepted</h2>
        <ul class="result-errors">
          ${result.errors.map((e) => `<li>${escapeHtml(e)}</li>`).join('\n          ')}
        </ul>
        ${detail}
      </div>`
  }
  return layout('Submission result', inner, user, NOINDEX)
}

export function apiDocsPage(user: User | null = null): string {
  const verifyReq = `curl -X POST https://elliptic-rank.icarm.cloud/api/submit \\
  -H 'content-type: application/json' \\
  -H 'authorization: Bearer erank_...' \\
  -d '{
    "ainvs": ["0","0","1","-6349808647","193146346911036"],
    "points": [["49421","200114"], ["49493","333458"], ...],
    "primes": ["2","3","211",...],
    "commentary": "Found by Mestre (1982)."
  }'`
  const verifyResp = `{
  "ok": true,
  "curve":   { "ainvs": [...], "c4": "...", "c6": "...", "discriminant": "...", "nonsingular": true },
  "canonical": { "c4": "...", "c6": "...", "key": "304790815056:-166878443731135320" },
  "points":  [ { "point": ["49421","200114"], "onCurve": true }, ... ],
  "allPointsOnCurve": true,
  "independence": {
    "independent": true, "rankLowerBound": 12,
    "certificate": {            // the exact independence proof
      "primes": ["7","11","17", ...], "matrixRank": 12, "torsionRank": 0,
      "halvings": 0, "torsion": "[]"
    },
    "regulator": "...", "precisionDigits": 62,    // of the witness points; informational
                                                  // (null if they are very large)
    "method": "..."
  },
  "height": { "naiveLogHeight": "79.3286..." },
  "faltingsHeight": "...",
  "conductor": "...",           // only if primes were supplied/recovered
  "badPrimes": ["2","3","211", ...],  // ditto: the verified primes, sorted
  "torsion": "[]",              // torsion structure (JSON invariant factors)
  "leaderboard": { "status": "created", "rank": 12 }
}`
  const primesReq = `curl -X POST https://elliptic-rank.icarm.cloud/api/curve/123/primes \\
  -H 'content-type: application/json' \\
  -H 'authorization: Bearer erank_...' \\
  -d '{ "primes": ["2","3","211"] }'   # or: { "mode": "auto" }`
  const primesResp = `{
  "ok": true,
  "id": 123,
  "alreadyRecorded": false,
  "conductor": "...",
  "badPrimes": ["2","3","211"]
}`
  const commentReq = `curl -X POST https://elliptic-rank.icarm.cloud/curve/123/commentary \\
  -H 'authorization: Bearer erank_...' \\
  --data-urlencode 'content=Found by Mestre (1982).'`
  const inner = `
      <p class="page-nav"><a href="/">&larr; home</a></p>
      <h2>API</h2>
      <p>All numbers are exact integers or rationals (e.g. <code>"49/4"</code>), passed
      <strong>as strings</strong> to avoid precision loss. <code>ainvs</code> may be the short
      <code>[a4, a6]</code> or full <code>[a1, a2, a3, a4, a6]</code> Weierstrass form. The
      <code>POST</code> endpoints require an <code>Authorization: Bearer &lt;token&gt;</code> header
      &mdash; create a token on your <a href="/profile">profile</a> page. The JSON downloads are
      public.</p>

      <h3>POST <code>/api/submit</code></h3>
      <p>Submits a curve with a set of witness points. The points are checked to lie on the curve, and
      their independence is certified exactly by 2-descent quadratic characters at good primes
      (Cremona/Brumer; torsion handled via exact torsion generators), proving
      <code>rank &ge; #points</code> in <span class="eqi">E(&#8474;)</span> modulo torsion with no
      floating-point arithmetic in the decision. The response's <code>independence.certificate</code>
      lists the primes used and the F<sub>2</sub> matrix ranks; the N&eacute;ron&ndash;Tate regulator of
      the witness points is still reported as an informational diagnostic (it is <code>null</code> for
      points too large to compute it quickly). On success the
      curve is <strong>recorded on the leaderboard</strong> (subject to the entry rule below); a new curve is attributed to you, while
      improving an already-recorded curve's rank bound updates its witness points but leaves the
      original submitter's credit in place (the improvement is credited to you in the curve's
      history and on your public page). Accepted curves and
      witness points are stored in the curve's global minimal model. Body:
      <code>{ ainvs, points }</code>, where <code>points</code> is a list of <code>[x, y]</code>
      (an empty list submits the curve at rank &ge; 0).</p>
      <p>The <strong>discriminant</strong> and <strong>Faltings height</strong> are recorded for every
      curve (neither needs the primes). Optionally include <code>primes</code>: the primes of bad
      reduction, equivalently the primes dividing the minimal discriminant. If they check out, the
      <strong>conductor</strong> is computed and recorded &mdash; no factoring needed &mdash; along
      with the verified prime list itself (deduplicated, sorted, extraneous good primes dropped).
      Re-submitting an existing curve with <code>primes</code> backfills the conductor even if the
      rank is unchanged.</p>
      <p>Rarely, <code>primes</code> is required. Putting a curve in its global minimal model means
      factoring gcd(<span class="eqi">c<sub>4</sub></span>, <span class="eqi">c<sub>6</sub></span>),
      which is done here unless that leaves a composite of more than 50 digits &mdash; as for
      <span class="eqi">y<sup>2</sup> = x<sup>3</sup> + k</span> with <span class="eqi">k</span> a
      product of two large primes. The submission is then rejected with an error naming the
      composite; factor it and resubmit with its prime factors among the <code>primes</code>. They
      need not be the complete list of primes of bad reduction (the curve is then recorded without
      a conductor).</p>
      <p>Optionally include <code>commentary</code>: a string recorded as the curve's initial
      commentary, attributed to you. It is applied only when the curve has no commentary yet
      &mdash; if the curve already exists and already has commentary, this field is
      <strong>ignored</strong> (use <code>POST /curve/:id/commentary</code> to edit existing
      commentary). When you send commentary, the response's <code>leaderboard.commentaryRecorded</code>
      says whether it was recorded. Commentary is plain text, with <code>curve#123</code> links as described
      there.</p>
      <pre><code>${escapeHtml(verifyReq)}</code></pre>
      <p>Returns <code>200</code> with the result below, <code>422</code> if the submission is
      invalid (singular curve, point off curve, or not independent), <code>401</code> without a valid
      token, <code>413</code> if the request body is too large, <code>429</code> if your account is
      submitting too quickly, or <code>400</code> if the body isn't JSON. <code>independence.rankLowerBound</code> is
      the proven bound (when the points are proven dependent, <code>independence.dependence</code>
      gives an integer relation among them: <code>indices</code> into your points, from 0, and
      their <code>coefficients</code>), <code>canonical.key</code> identifies the curve up to <span class="eqi">&#8474;</span>-isomorphism, and
      the <code>leaderboard</code> field reports the outcome &mdash; <code>status</code> is
      <code>"created"</code>, <code>"improved"</code> (with <code>previousRank</code>),
      <code>"unchanged"</code> (a curve's record only changes when a witness proves a strictly higher
      rank), or <code>"declined"</code>. A curve not yet on the board is added only if it places in the
      top <code>${BOARD_TOP_K}</code> (top <code>${HIGH_RANK_TOP_K}</code> at rank ${HIGH_RANK} and above) on some
      metric among curves of rank &ge; its own, overall, among those with the same torsion subgroup, or
      among those in one of its <a href="#families">families</a>.
      A <code>"created"</code> result carries <code>viaTorsion</code>, <code>viaFamilies</code> and
      <code>viaFamily</code>: when the curve placed in the overall top (<code>${BOARD_TOP_K}</code> or <code>${HIGH_RANK_TOP_K}</code>) they are
      <code>false</code>, <code>[]</code> and <code>false</code>; otherwise <code>viaTorsion</code> is
      <code>true</code> exactly when its placement within its torsion subgroup qualified,
      <code>viaFamilies</code> lists the keys of the families whose placement qualified, and
      <code>viaFamily</code> is <code>true</code> when that list is nonempty. Each is judged on its own, so
      several can apply. A new curve that places in that top in none of those is
      verified but not stored, and <code>leaderboard</code> is
      <code>{ "status": "declined", "rank", "limit", "torsion", "families", "placement": { "naive", "faltings", "conductor", "disc" }, "torsionPlacement": { ... }, "familyPlacements": { "&lt;family&gt;": { ... }, ... } }</code>
      with each 1-based place overall, within the torsion subgroup and within each of the curve's
      families (<code>families</code> lists their keys; both are empty for a curve in none;
      <code>conductor</code> is <code>null</code> when no primes were supplied, so include them if the
      conductor is the metric your curve is competitive on). It also carries <code>family</code> and
      <code>familyPlacement</code>, from before there were nested families: <code>"mordell"</code> or
      <code>"congruent"</code> and the placement among those, else <code>null</code>; use
      <code>families</code> and <code>familyPlacements</code> instead. Curves already on the board are
      never re-judged or removed.</p>
      <pre><code>${escapeHtml(verifyResp)}</code></pre>

      <h3>POST <code>/api/curve/:id/primes</code></h3>
      <p>Backfill the <strong>conductor</strong> of an
      already-recorded curve from its primes of bad reduction &mdash; the programmatic equivalent of
      the primes form on a curve's page, and an alternative to re-submitting through
      <code>/api/submit</code>. (The discriminant and Faltings height are already recorded at
      submission.) Send <code>{ primes: [...] }</code>
      with the primes of bad reduction (each a prime, together dividing the minimal discriminant to a
      unit), or <code>{ "mode": "auto" }</code> to attempt bounded trial division (which gives up on
      hard factorizations). No factoring of large discriminants is performed otherwise.</p>
      <pre><code>${escapeHtml(primesReq)}</code></pre>
      <p>Returns <code>200</code> with the computed invariants below. If the conductor is already
      recorded it is a no-op &mdash; <code>{ "ok": true, "alreadyRecorded": true }</code> (fetch
      <code>/curve/:id.json</code> for the stored values). Returns <code>422</code> if the primes are
      invalid or incomplete (with <code>errors</code> and <code>note</code>), <code>404</code> if there
      is no such curve, <code>401</code> without a valid token, <code>413</code> if the body is too
      large, or <code>400</code> if the body isn't JSON or the id isn't an integer.</p>
      <pre><code>${escapeHtml(primesResp)}</code></pre>

      <h3>GET <code>/api/curves/missing-primes</code></h3>
      <p>The curves whose primes of bad reduction (and so conductor) are not yet recorded, by id:
      <code>{ "curves": [{ "id": 12345, "discriminant": "76582385085647565163089..." }] }</code>.
      Each <code>discriminant</code> is the minimal discriminant, so its prime divisors (ignoring the
      sign) are exactly the primes to send to <code>/api/curve/:id/primes</code> above. No auth
      required.</p>

      <h3>GET <code>/database.json</code></h3>
      <p>The entire database as one JSON download. The top level carries attribution metadata
      (<code>source</code>, <code>url</code>, <code>maintainer</code>, <code>acknowledgement</code>,
      <code>documentation</code>) so a shared copy still says where it came from, then
      <code>count</code> and <code>curves</code>, each curve with its
      global-minimal a-invariants, transformed witness points, <code>discriminant</code> (the minimal
      discriminant), rank lower bound, <code>torsion</code> (the invariant factors of the torsion
      subgroup, e.g. <code>[2, 2]</code>; <code>[]</code> for trivial torsion), <code>families</code> (the
      keys of the <a href="#families">families</a> the curve is in, e.g. <code>["mordell", "cubesum"]</code>;
      <code>[]</code> for none), <code>family</code> (from before there were nested families:
      <code>"mordell"</code>, <code>"congruent"</code> or <code>null</code>; use <code>families</code>
      instead), naive height, Faltings height, and (when recorded) conductor,
      <code>bad_primes</code> (the verified primes of bad reduction &mdash; the factorization of the
      conductor's support), submitter, commentary, and <code>history</code>: later contributions by
      other users, oldest first, each <code>{ kind, user, at }</code> with <code>kind</code> either
      <code>"rank_improved"</code> (also carrying <code>old_rank</code> and <code>new_rank</code>)
      or <code>"primes_recorded"</code>. No auth required.</p>

      <h3>GET <code>/curve/:id.json</code></h3>
      <p>A single curve as JSON &mdash; the same shape as one entry of the
      <code>database.json</code> <code>curves</code> array. No auth required.</p>

      <h3 id="commentary">POST <code>/curve/:id/commentary</code></h3>
      <p>Edit a curve's commentary. Form-encoded <code>content</code>; an empty value clears it. Each
      edit is kept in the curve's commentary history.</p>
      <p><strong>What belongs in commentary.</strong> Commentary is a shared note about the curve it
      is attached to: how it was found and by whom, the construction or family it comes from, what
      is known about its exact rank, and references. Any logged-in user can edit it, so add to what
      others have written rather than replacing it; the history records who wrote what.</p>
      <p>It is <strong>not</strong> the place for anything outside this scope. In particular:</p>
      <ul>
        <li>Avoid including contact details such as an email address, and
        descriptions of your own other work. These can go
        in the About section of <a href="/profile">your profile</a>.</li>
        <li>Avoid adding information that is already included on a curve's page, such
        as the torsion subgroup, the discriminant, and the regulator. There is no
        need to mention that the witness points are verified to be independent.</li>
        <li>Do not say that a curve's points or rank were changed unless the curve page shows
        the change.</li>
      </ul>
      <p>Commentary not following these guidelines may be removed, and repeated violations may
      lead to account suspension.</p>
      <p>Commentary is plain text (HTML is shown literally), except that <code>curve#123</code>
      or <code>curve #123</code> is displayed as a link to curve 123.</p>
      <pre><code>${escapeHtml(commentReq)}</code></pre>

      <h3 id="families">Curve families</h3>
      <p>Besides each torsion subgroup, records are kept within these families of curves, named in the
      API by key. Membership is a property of the curve up to <span class="eqi">&#8474;</span>-isomorphism,
      decided from the c-invariants of the global minimal model (the two halves of
      <code>curve_key</code>), so it is computed rather than stored: a curve already on the board joins
      any family added later. Some families are special cases of others, so a curve can be in two.</p>
      <ul>
        ${FAMILIES.map(
          (f) =>
            `<li><code>"${f.key}"</code>: ${f.name}, ${f.html}. Rule: ${f.rule}.${
              f.within != null ? ` A special case of <code>"${f.within}"</code>.` : ''
            }</li>`,
        ).join('\n        ')}
      </ul>`
  return layout(
    'API — Elliptic Curve Rank Leaderboard',
    inner,
    user,
    canonicalLink('/api'),
    'How to download the Elliptic Curve Rank Leaderboard database as JSON and submit curves with an API token.',
  )
}

// The curves attributed to the signed-in user (they were the first to record
// each curve; later rank improvements by others leave that credit in place).
// Best rank first, so a contributor's strongest results lead. A static table —
// no client-side sorting needed here.
function submittedCurvesSection(userId: number, curves: Page<TableCurve>, records: BatchRecords): string {
  const heading = `<h3>Curves <span class="muted">(${curves.total})</span></h3>`
  if (curves.total === 0) {
    return `<section class="my-curves">
        ${heading}
        <p class="muted">No curves currently attributed to this user.</p>
      </section>`
  }
  // Records overall (★) and those held only within the curve's torsion
  // subgroup or one of its families (☆), as on the curve page and in recent
  // activity.
  const metricFlags = (r: RecordFlags | undefined): MetricRecords =>
    r ? { conductor: r.conductor, naive: r.naive, faltings: r.faltings, disc: r.discriminant } : {}
  const rows = curves.items
    .map((c) => {
      const families = records.families.get(c.id) ?? {}
      const familyFlags = Object.fromEntries(Object.entries(families).map(([k, f]) => [k, metricFlags(f)]))
      return curveTableRow(c, metricFlags(records.overall.get(c.id)), metricFlags(records.torsion.get(c.id)), familyFlags, {
        torsion: true,
        families: Object.keys(families),
      })
    })
    .join('\n')
  // Page links land back on the table, below the profile's header.
  const pager = pagerNav(curves, (page) => `/user/${userId}${page > 1 ? `?page=${page}` : ''}#curves`)
  return `<section class="my-curves" id="curves">
        ${heading}${pager ? `
        <p class="muted">showing ${pageRange(curves)}</p>` : ''}
        <div class="table-scroll">
        <table class="curves-table">
          <thead>
            <tr>
              <th>curve</th>
              <th>a-invariants</th>
              <th class="num">rank</th>
              <th class="torsion">torsion</th>
              <th class="num" title="log conductor">log N</th>
              <th class="num"><span class="nowrap">log |&Delta;|</span></th>
              <th class="num">Faltings height</th>
              <th class="num">naive height</th>
            </tr>
          </thead>
          <tbody>
          ${rows}
          </tbody>
        </table>
        </div>
        ${pager}
      </section>`
}

// Contributions to other people's curves: rank improvements and primes of bad
// reduction recorded. Newest first. The curve's a-invariants are shown so the
// list reads without clicking through.
function contributionsSection(contributions: Contribution[]): string {
  if (contributions.length === 0) return ''
  const rows = contributions
    .map((x) => {
      let ainvs: string[] = []
      try {
        ainvs = (JSON.parse(x.ainvs) as unknown[]).map(String)
      } catch {
        /* leave empty */
      }
      const what =
        x.kind === 'rank_improved'
          ? `improved rank &ge; ${x.old_rank} &rarr; &ge; ${x.new_rank}`
          : 'recorded the primes of bad reduction'
      return `<tr>
            <td><a href="/curve/${x.curve_id}">#${x.curve_id}</a></td>
            <td><code>[${ainvs.map(escapeHtml).join(', ')}]</code></td>
            <td>${what}</td>
            <td class="num">${x.rank_lower_bound}</td>
            <td>${utcTime(x.created_at)}</td>
          </tr>`
    })
    .join('\n')
  return `<section class="my-curves my-contributions">
        <h3>Contributions to other curves <span class="muted">(${contributions.length})</span></h3>
        <div class="table-scroll">
        <table class="curves-table">
          <thead>
            <tr>
              <th>curve</th>
              <th>a-invariants</th>
              <th>contribution</th>
              <th class="num" title="current rank lower bound">rank</th>
              <th>when</th>
            </tr>
          </thead>
          <tbody>
          ${rows}
          </tbody>
        </table>
        </div>
      </section>`
}

export function profilePage(
  user: User,
  tokens: TokenRow[],
  newToken: { token: string; prefix: string } | null,
  about: string | null = null,
): string {
  const newTokenBlock = newToken
    ? `<div class="new-token">
        <p><strong>New token created.</strong> Copy it now &mdash; this is the only time it will be shown.</p>
        <pre class="token-secret">${escapeHtml(newToken.token)}</pre>
        <p class="muted">Send it as <code>Authorization: Bearer ${escapeHtml(newToken.token)}</code> when calling the API.</p>
      </div>`
    : ''
  const tokenRows = tokens.length
    ? tokens
        .map((t) => {
          const label = t.name ? escapeHtml(t.name) : '<span class="muted">(unnamed)</span>'
          const status = t.revoked_at
            ? `<span class="muted">revoked ${utcTime(t.revoked_at)}</span>`
            : `<form method="post" action="/profile/tokens/${t.id}/revoke" class="inline-form"><button type="submit" class="link-button">revoke</button></form>`
          const lastUsed = t.last_used_at
            ? escapeHtml(t.last_used_at)
            : '<span class="muted">never</span>'
          return `<tr>
            <td><code>${escapeHtml(t.prefix)}&hellip;</code></td>
            <td>${label}</td>
            <td>${escapeHtml(t.created_at)}</td>
            <td>${lastUsed}</td>
            <td>${status}</td>
          </tr>`
        })
        .join('\n')
    : `<tr><td colspan="5" class="muted">No tokens yet.</td></tr>`
  const inner = `
      <p class="page-nav"><a href="/">&larr; home</a></p>
      <h2>Profile</h2>
      <p class="page-subtitle">Signed in as ${escapeHtml(user.display_name || user.email || 'user')} (via ${escapeHtml(user.provider)}). &nbsp;&middot;&nbsp; <a href="/user/${user.id}">view your public page</a></p>
      ${newTokenBlock}
      <section class="profile-name">
        <h3>Display name</h3>
        <form method="post" action="/profile/name" class="profile-name-form">
          <input type="text" name="name" value="${escapeHtml(user.display_name || '')}" maxlength="100" required />
          <button type="submit">save</button>
        </form>
      </section>
      <section class="profile-about">
        <h3>About</h3>
        <form method="post" action="/profile/about" class="profile-about-form">
          <textarea name="about" rows="4" maxlength="${ABOUT_MAX}" placeholder="A sentence or two about yourself.">${escapeHtml(about ?? '')}</textarea>
          <button type="submit">save</button>
        </form>
      </section>
      <section class="tokens">
        <h3>API tokens</h3>
        <p>Send a token in the <code>Authorization: Bearer &hellip;</code> header to call the <a href="/api">API</a> as yourself.</p>
        <table class="tokens-table">
          <thead><tr><th>Prefix</th><th>Name</th><th>Created (UTC)</th><th>Last used (UTC)</th><th></th></tr></thead>
          <tbody>${tokenRows}</tbody>
        </table>
        <form method="post" action="/profile/tokens" class="new-token-form">
          <label>Name (optional) <input type="text" name="name" maxlength="100" placeholder="e.g. laptop CLI" /></label>
          <button type="submit">Generate new token</button>
        </form>
      </section>`
  return layout('Profile — Elliptic Curve Rank Leaderboard', inner, user, NOINDEX)
}

// The public profile shown at /user/:id. Deliberately excludes email and
// anything else not already visible elsewhere on the site.
export interface PublicUser {
  id: number
  display_name: string | null
  avatar_url: string | null
  about: string | null
  created_at: string
}

export function userPage(
  profile: PublicUser,
  // One page of the user's curves; `records` covers the curves on it.
  curves: Page<TableCurve>,
  records: BatchRecords,
  contributions: Contribution[] = [],
  viewer: User | null = null,
): string {
  const name = escapeHtml(profile.display_name || `user #${profile.id}`)
  const avatar = profile.avatar_url
    ? `<img class="user-avatar" src="${escapeHtml(profile.avatar_url)}" alt="" width="64" height="64" />`
    : ''
  const about = profile.about
    ? `<section class="user-about"><h3>About</h3><div class="comment-body">${renderCommentContent(profile.about)}</div></section>`
    : ''
  const editHint =
    viewer && viewer.id === profile.id
      ? ` &nbsp;&middot;&nbsp; <a href="/profile">edit your profile</a>`
      : ''
  const inner = `
      <p class="page-nav"><a href="/">&larr; home</a></p>
      <div class="user-header">
        ${avatar}
        <div>
          <h2>${name}</h2>
          <p class="page-subtitle">Member since ${utcTime(profile.created_at)}.${editHint}</p>
        </div>
      </div>
      ${about}
      ${submittedCurvesSection(profile.id, curves, records)}
      ${contributionsSection(contributions)}`
  const plainName = profile.display_name || `user #${profile.id}`
  return layout(
    `${plainName}${curves.page > 1 ? `, page ${curves.page}` : ''} — Elliptic Curve Rank Leaderboard`,
    inner,
    viewer,
    curves.page > 1 ? NOINDEX : canonicalLink(`/user/${profile.id}`),
    `Curves and contributions submitted to the Elliptic Curve Rank Leaderboard by ${plainName}.`,
  )
}

export function notFoundPage(user: User | null = null): string {
  return layout(
    'Not found',
    `<p class="page-nav"><a href="/">&larr; home</a></p><h2>Not found</h2><p>No such page.</p>`,
    user,
    NOINDEX,
  )
}

function bibEntryHtml(e: BibEntry): string {
  const links: string[] = []
  if (e.doi) links.push(`<a class="external" href="https://doi.org/${escapeHtml(e.doi)}">doi:${escapeHtml(e.doi)}</a>`)
  if (e.arxiv) links.push(`<a class="external" href="https://arxiv.org/abs/${escapeHtml(e.arxiv)}">arXiv:${escapeHtml(e.arxiv)}</a>`)
  if (e.url) {
    // Site-relative URLs (e.g. a record announced on a curve page) are labeled
    // by path and aren't external.
    const local = e.url.startsWith('/')
    const label = local ? e.url : new URL(e.url).hostname
    links.push(`<a${local ? '' : ' class="external"'} href="${escapeHtml(e.url)}">${escapeHtml(label)}</a>`)
  }
  // Math-style venues carry the year inline ("Math. Comp. 88 (2019), …"); only
  // append it when the venue doesn't already say it.
  const year = e.year != null && !e.venue?.includes(String(e.year)) ? e.year : null
  const tail = [e.venue, year].filter((x) => x != null).map(escapeHtml).join(', ')
  return `
          <li id="${escapeHtml(e.id)}">
            <span class="bib-authors">${escapeHtml(e.authors)}</span>,
            <cite>${escapeHtml(e.title)}</cite>${tail ? `, ${tail}` : ''}.
            ${links.length ? `<span class="bib-links">${links.join(' ')}</span>` : ''}
            <span class="bib-note">${escapeHtml(e.note)}</span>
          </li>`
}

export function literaturePage(user: User | null = null): string {
  const toc = LITERATURE.map((s) => `<a href="#${escapeHtml(s.id)}">${escapeHtml(s.title)}</a>`).join(' &middot; ')
  const sections = LITERATURE.map(
    (s) => `
      <section class="bib-section" id="${escapeHtml(s.id)}">
        <h3>${escapeHtml(s.title)}</h3>${s.intro ? `
        <p>${s.intro}</p>` : ''}
        <ul class="bib">${s.entries.map(bibEntryHtml).join('')}
        </ul>
      </section>`,
  ).join('')
  const inner = `
      <p class="page-nav"><a href="/">&larr; home</a></p>
      <h2>Literature</h2>
      <p>A short list of the essential literature behind this leaderboard: the history of rank
      records, the families and K3 surfaces the records come from, how curves and points are
      searched for, and how ranks are bounded.
      Sources for individual curves are cited in their commentary.
      Suggestions are welcome on <a class="external" href="https://icarm.zulipchat.com/#narrow/channel/519875-general/topic/Elliptic.20Curve.20Rank.20Leaderboard/near/603443505">Zulip</a>
      or <a class="external" href="https://github.com/icarm/elliptic-rank/issues">GitHub</a>.</p>
      <p class="bib-toc">${toc}</p>${sections}`
  return layout(
    'Literature — Elliptic Curve Rank Leaderboard',
    inner,
    user,
    canonicalLink('/literature'),
    'The essential literature on elliptic curves of high rank: the history of rank records, the families and K3 surfaces they come from, search methods, and rank bounds.',
  )
}

export function acknowledgePage(user: User | null = null): string {
  const inner = `
      <p class="page-nav"><a href="/">&larr; home</a></p>
      <h2>Acknowledgement</h2>
      <p>The Institute for Computer-Aided Reasoning in Mathematics
      <span class="nowrap">(<a class="external" href="https://icarm.io">ICARM</a>)</span> is supported by
      U.S. National Science Foundation Grant DMS 2425401. The views expressed on these pages do not
      necessarily reflect those of the NSF.</p>
      <p>If any ICARM meetings, resources, or innovation engineers are helpful to you, you can indicate
      that in associated publications with a brief acknowledgment, such as the following:</p>
      <ul>
        <li>&ldquo;Part of this research has been carried out at the Institute for Computer-Aided
        Reasoning in Mathematics (ICARM), which is supported by NSF Grant DMS 2425401.&rdquo;</li>
        <li>&ldquo;This research made use of the Elliptic Curve Rank Leaderboard, maintained by the
        Institute for Computer-Aided Reasoning in Mathematics (ICARM) under NSF Grant DMS 2425401.&rdquo;</li>
        <li>&ldquo;We are grateful to the Institute for Computer-Aided Reasoning in Mathematics (ICARM)
        for technical support provided under NSF Grant DMS 2425401.&rdquo;</li>
      </ul>`
  return layout(
    'Acknowledgement — Elliptic Curve Rank Leaderboard',
    inner,
    user,
    canonicalLink('/acknowledge'),
    'How to acknowledge ICARM and NSF Grant DMS 2425401 in work that uses the Elliptic Curve Rank Leaderboard.',
  )
}
