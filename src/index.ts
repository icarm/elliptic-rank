import { Hono } from 'hono'
import { getGp } from './pari'
import { verify, type VerifyInput, type VerifyResult } from './verify'
import {
  checkSubmissionRateLimit,
  SUBMISSION_RATE_LIMIT,
  SUBMISSION_RATE_PERIOD_SEC,
} from './rateLimit'
import {
  landingPage,
  submitResultPage,
  apiDocsPage,
  notFoundPage,
  paginate,
  profilePage,
  curveDetailPage,
  improvePage,
  commentHistoryPage,
  activityPage,
  curveTablePage,
  acknowledgePage,
  literaturePage,
  SITE_ORIGIN,
  progressPage,
  userPage,
  ABOUT_MAX,
  type PublicUser,
  type TokenRow,
  type SubmitInfo,
  type CurveRow,
} from './pages'
import { plotCurves, tableCurves, userCurves, loadWitness, recordCurve, backfillPrimes, postComment, commentHistory, recentActivity, parseCursor, cachedDatabaseJson, invalidateDatabaseJson, recordBadges, recordBadgesForCurves, curveEvents, allCurveEvents, userContributions, COMMENT_MAX, type CommentView, type CurveEvent } from './store'
import { notifyRecord, notifyBackfillRecord } from './zulip'
import { curveFamilies, legacyFamily } from './family'
import { parsePoints, parseTokens } from './input'
import {
  type AppEnv,
  type Bindings,
  loadCurrentUser,
  loadUserFromToken,
  startOAuth,
  handleCallback,
  logout,
  generateApiToken,
  updateSessionUser,
} from './auth'

const app = new Hono<AppEnv>()
const MAX_SUBMISSION_BODY_BYTES = 128 * 1024

// Resolve the current user (session cookie, else API bearer token) for every
// request. Both lookups short-circuit cheaply when their credential is absent.
app.use('*', async (c, next) => {
  const user = (await loadCurrentUser(c)) ?? (await loadUserFromToken(c))
  c.set('user', user)
  await next()
})

app.get('/', async (c) => {
  // ?from=<id> prefills the submission form with that curve's equation and
  // witness (the "improve this curve" link on a curve page). Unknown ids just
  // leave the form empty.
  const from = Number(c.req.query('from'))
  const [curves, prefill] = await Promise.all([
    plotCurves(c.env),
    Number.isInteger(from) && from >= 0 ? loadWitness(c.env, from) : Promise.resolve(null),
  ])
  // The plot form sends show=all then, when "best only" is checked, show=best;
  // the last one wins (see landingPage).
  const show = c.req.queries('show')?.at(-1)
  return c.html(landingPage(c.get('user'), curves, c.req.query('metric'), show, prefill, {
    subset: c.req.query('subset'),
    torsion: c.req.query('torsion'),
    family: c.req.query('family'),
  }))
})

app.get('/curves', async (c) => {
  const curves = await tableCurves(c.env)
  return c.html(curveTablePage(curves, c.get('user'), {
    sort: c.req.query('sort'),
    dir: c.req.query('dir'),
    minrank: c.req.query('minrank'),
    rankmode: c.req.query('rankmode'),
    page: c.req.query('page'),
    subset: c.req.query('subset'),
    torsion: c.req.query('torsion'),
    family: c.req.query('family'),
  }))
})

app.get('/recent', async (c) => {
  // Pages used to be numbered (?p=N); those links now start at the top.
  if (c.req.query('p') !== undefined) return c.redirect('/recent', 301)
  const before = parseCursor(c.req.query('before')) ?? undefined
  const after = parseCursor(c.req.query('after')) ?? undefined
  const { items, older, newer } = await recentActivity(c.env, { before, after })
  const records = await recordBadgesForCurves(
    c.env,
    items.map((a) => ({ ...a, id: a.curve_id, rank_lower_bound: a.rank })),
  )
  return c.html(activityPage(items, records, older, newer, c.get('user')))
})

app.get('/progress', async (c) => {
  const startParam = c.req.query('start')
  const parsedStartId = startParam === undefined ? undefined : Math.floor(Number(startParam))
  const startId = parsedStartId !== undefined && Number.isFinite(parsedStartId) ? parsedStartId : undefined
  const metric = c.req.query('metric')
  const curves = await plotCurves(c.env)
  return c.html(progressPage(curves, c.get('user'), startId, metric))
})

// Single curve as downloadable JSON — the same shape as a database.json entry.
app.get('/curve/:file{[0-9]+\\.json}', async (c) => {
  const id = Number(c.req.param('file').replace(/\.json$/, ''))
  const row = await c.env.DB.prepare(`${CURVE_JSON_SELECT} WHERE c.id = ?`)
    .bind(id)
    .first<CurveJsonRow>()
  if (!row) return c.json({ error: 'no such curve' }, 404)
  const history = await curveEvents(c.env, id)
  return jsonDownload(c.req.raw, JSON.stringify(curveJson(row, history), null, 2), `elliptic-rank-curve-${id}.json`)
})

// A JSON response with a strong ETag over the exact body, so clients can
// revalidate cheaply. no-cache = clients may store but must revalidate every
// time; paired with the ETag, a fresh request returns 304 (no body) when
// nothing changed — the body only changes when a submission does. With a
// filename it is served as an attachment (the downloadable .json files);
// without one, inline (API queries).
// noindex: curve pages link to these files, so crawlers fetch them, but the
// page is the thing to find in a search, not its raw data.
async function jsonDownload(req: Request, payload: string, filename?: string): Promise<Response> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload))
  const etag =
    '"' +
    [...new Uint8Array(digest)]
      .slice(0, 16)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('') +
    '"'
  const headers: Record<string, string> = {
    'content-type': 'application/json; charset=UTF-8',
    'cache-control': 'no-cache',
    'x-robots-tag': 'noindex',
    etag,
  }
  if (filename) headers['content-disposition'] = `attachment; filename="${filename}"`
  if (req.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers })
  return new Response(payload, { status: 200, headers })
}

// Load a curve with its submitter name and current commentary, or null if no
// such curve. Shared by the detail page (GET) and the bad-primes form (POST).
async function loadCurveWithComment(
  env: Bindings,
  id: number,
): Promise<{ row: CurveRow; comment: CommentView | null } | null> {
  const row = await env.DB.prepare(
    `SELECT c.*, u.display_name AS submitter_name,
            cl.id AS comment_id, cl.content AS comment_content,
            cl.created_at AS comment_at, cu.display_name AS comment_author,
            cu.id AS comment_author_id
       FROM curves c
       LEFT JOIN users u ON u.id = c.submitter_user_id
       LEFT JOIN comments_log cl ON cl.id = c.current_comment_id
       LEFT JOIN users cu ON cu.id = cl.user_id
       WHERE c.id = ?`,
  )
    .bind(id)
    .first<
      CurveRow & {
        comment_id: number | null
        comment_content: string | null
        comment_at: string | null
        comment_author: string | null
        comment_author_id: number | null
      }
    >()
  if (!row) return null
  const comment: CommentView | null =
    row.comment_id != null
      ? {
          id: row.comment_id,
          content: row.comment_content ?? '',
          created_at: row.comment_at ?? '',
          author: row.comment_author,
          author_id: row.comment_author_id,
        }
      : null
  return { row, comment }
}

app.get('/curve/:id', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.html(notFoundPage(c.get('user')), 404)
  const loaded = await loadCurveWithComment(c.env, id)
  if (!loaded) return c.html(notFoundPage(c.get('user')), 404)
  const { row, comment } = loaded
  // A failed bad-primes submission redirects back here with the reason in the
  // query (and a #bad-primes fragment) so the page scrolls to the form.
  const primesError = c.req.query('primes_error') ?? null
  const [records, events] = await Promise.all([recordBadges(c.env, row), curveEvents(c.env, id)])
  return c.html(curveDetailPage(row, comment, c.get('user'), records, primesError, events))
})

// Supply the primes of bad reduction from the curve's detail page, backfilling
// the conductor (no factoring). Only meaningful when it is not yet recorded;
// otherwise it is a no-op.
app.post('/curve/:id/primes', async (c) => {
  const user = c.get('user')
  if (!user) return c.redirect('/auth/github', 302)
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.html(notFoundPage(user), 404)
  const form = await c.req.parseBody()
  // "Compute automatically" attempts bounded trial division; otherwise use the
  // primes the submitter typed.
  const mode = String(form.mode ?? '') === 'auto' ? 'auto' : 'manual'
  // The primes field is free text; a malformed token (e.g. a bracket inside a
  // number) is a rejection to report on the form, not a server error.
  let primes: string[]
  try {
    primes = parseTokens(String(form.primes ?? ''))
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e)
    return c.redirect(`/curve/${id}?primes_error=${encodeURIComponent(error)}#bad-primes`, 303)
  }
  const gp = await getGp()
  const outcome = await backfillPrimes(c.env, gp, user.id, id, mode, primes)
  if (outcome.status === 'no-curve') return c.html(notFoundPage(user), 404)
  // Recorded or already-recorded: back to the curve page (Post/Redirect/Get). A
  // fresh backfill may have made the curve a conductor/Faltings record.
  if (outcome.status !== 'rejected') {
    if (outcome.status === 'recorded') {
      c.executionCtx.waitUntil(
        notifyBackfillRecord(c.env, id, user.display_name ?? null, new URL(c.req.url).origin),
      )
    }
    return c.redirect(`/curve/${id}`, 302)
  }
  // Failed: redirect back with the reason in the query and a fragment so the
  // browser scrolls to the form.
  const res = outcome.result
  const error = res.note ?? res.errors[0] ?? 'could not record the supplied primes of bad reduction'
  return c.redirect(`/curve/${id}?primes_error=${encodeURIComponent(error)}#bad-primes`, 303)
})

app.post('/curve/:id/commentary', async (c) => {
  const user = c.get('user')
  if (!user) return c.redirect('/auth/github', 302)
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.html(notFoundPage(user), 404)
  const exists = await c.env.DB.prepare('SELECT id FROM curves WHERE id = ?').bind(id).first()
  if (!exists) return c.html(notFoundPage(user), 404)
  const form = await c.req.parseBody()
  // An explicit empty string is a deliberate "clear"; a missing field is a
  // malformed request and must not clear anything.
  if (typeof form.content !== 'string') {
    return c.text('missing or invalid form field: content', 400)
  }
  const content = form.content.slice(0, COMMENT_MAX)
  await postComment(c.env, id, user.id, content)
  return c.redirect(`/curve/${id}`, 302)
})

app.get('/curve/:id/commentary-history', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.html(notFoundPage(c.get('user')), 404)
  const curve = await c.env.DB.prepare('SELECT * FROM curves WHERE id = ?').bind(id).first<CurveRow>()
  if (!curve) return c.html(notFoundPage(c.get('user')), 404)
  return c.html(commentHistoryPage(curve, await commentHistory(c.env, id), c.get('user')))
})

// Every page worth a search result, for crawlers (public/robots.txt points
// here): the fixed pages and one entry per curve. The /curves table links
// every curve too, but it is far larger than the 2 MB of a page Googlebot
// reads, so most of its links are never seen.
app.get('/sitemap.xml', async (c) => {
  const paths = ['/', '/curves', '/recent', '/progress', '/literature', '/api', '/acknowledge']
  for (const curve of await plotCurves(c.env)) paths.push(`/curve/${curve.id}`)
  const urls = paths.map((p) => `<url><loc>${SITE_ORIGIN}${p}</loc></url>`).join('\n')
  return c.body(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
    200,
    { 'content-type': 'application/xml; charset=UTF-8', 'cache-control': 'public, max-age=3600' },
  )
})

app.get('/api', (c) => c.html(apiDocsPage(c.get('user'))))

app.get('/acknowledge', (c) => c.html(acknowledgePage(c.get('user'))))

app.get('/literature', (c) => c.html(literaturePage(c.get('user'))))
// The page's first name, briefly live on 2026-11-19; keep old links working.
// Browsers carry a #fragment across the redirect.
app.get('/bibliography', (c) => c.redirect('/literature', 301))

// Shared SELECT + JSON shape for the database download and the per-curve JSON.
const CURVE_JSON_SELECT = `SELECT c.id, c.curve_key, c.ainvs, c.discriminant, c.naive_height, c.rank_lower_bound,
            c.regulator, c.points, c.conductor, c.bad_primes, c.faltings_height, c.torsion,
            c.created_at, c.updated_at, u.display_name AS submitter, cl.content AS commentary
       FROM curves c
       LEFT JOIN users u ON u.id = c.submitter_user_id
       LEFT JOIN comments_log cl ON cl.id = c.current_comment_id`

interface CurveJsonRow {
  id: number
  curve_key: string
  ainvs: string
  discriminant: string
  naive_height: number
  rank_lower_bound: number
  regulator: string // of the witness points; '' when not computed
  points: string
  conductor: string | null
  bad_primes: string | null // JSON array of decimal strings
  faltings_height: number | null
  torsion: string | null // JSON array of invariant factors, e.g. "[2,2]"
  created_at: string
  updated_at: string
  submitter: string | null
  commentary: string | null
}

// The curve's contribution history as exported: who improved the rank (and
// from/to what) or recorded the primes of bad reduction, oldest first. Only
// display names are exported, matching `submitter`.
function historyJson(events: CurveEvent[]) {
  return events.map((e) =>
    e.kind === 'rank_improved'
      ? { kind: e.kind, user: e.user, old_rank: e.old_rank, new_rank: e.new_rank, at: e.created_at }
      : { kind: e.kind, user: e.user, at: e.created_at },
  )
}

function curveJson(r: CurveJsonRow, history: CurveEvent[]) {
  // The families are computed from the c-invariants ("c4:c6"), as everywhere
  // on the site, not stored. `family` keeps its meaning from before families
  // nested (see family.legacyFamily); `families` lists them all.
  const [c4, c6] = r.curve_key.split(':')
  const parse = (s: string): unknown => {
    try {
      return JSON.parse(s)
    } catch {
      return s
    }
  }
  return {
    id: r.id,
    curve_key: r.curve_key,
    ainvs: parse(r.ainvs),
    rank_lower_bound: r.rank_lower_bound,
    torsion: r.torsion == null ? null : parse(r.torsion),
    family: legacyFamily(c4, c6),
    families: curveFamilies(c4, c6),
    naive_height: r.naive_height,
    faltings_height: r.faltings_height,
    conductor: r.conductor,
    bad_primes: r.bad_primes == null ? null : parse(r.bad_primes),
    discriminant: r.discriminant,
    // The regulator of the witness `points` (not necessarily of the curve: they
    // need not generate E(Q)); null when the points were too large to compute it.
    regulator: r.regulator || null,
    points: parse(r.points),
    submitter: r.submitter,
    history: historyJson(history),
    commentary: r.commentary || null,
    created_at: r.created_at,
    updated_at: r.updated_at,
  }
}

// Full database as downloadable JSON, served from its KV snapshot
// (store.cachedDatabaseJson) and built from D1 only on a miss.
app.get('/database.json', async (c) => {
  const payload = await cachedDatabaseJson(c.env, () => buildDatabaseJson(c.env))
  return jsonDownload(c.req.raw, payload, 'elliptic-rank-database.json')
})

async function buildDatabaseJson(env: Bindings): Promise<string> {
  const { results } = await env.DB.prepare(
    `${CURVE_JSON_SELECT} ORDER BY c.rank_lower_bound DESC, c.naive_height ASC`,
  ).all<CurveJsonRow>()
  const events = await allCurveEvents(env)
  const curves = results.map((r) => curveJson(r, events.get(r.id) ?? []))
  // Attribution travels with the file: a downloaded copy may be shared around
  // far from this site, so the metadata comes first and names the source, the
  // live URL, and the acknowledgement requested in the footer. Deliberately no
  // generation timestamp — the body must be byte-stable while the data is
  // unchanged so the ETag in jsonDownload keeps working. (Data-license terms
  // are not yet decided; add a `license` field here once they are.)
  const meta = {
    source: 'Elliptic Curve Rank Leaderboard',
    url: `${SITE_ORIGIN}/database.json`,
    maintainer:
      'The Institute for Computer-Aided Reasoning in Mathematics (ICARM), supported by U.S. National Science Foundation Grant DMS 2425401',
    acknowledgement:
      'Please acknowledge ICARM and NSF Grant DMS 2425401 in related publications, projects, or other scholarly work, for example: ' +
      '"This research made use of the Elliptic Curve Rank Leaderboard, maintained by the Institute for Computer-Aided Reasoning in Mathematics (ICARM) under NSF Grant DMS 2425401." ' +
      `See ${SITE_ORIGIN}/acknowledge.`,
    documentation: `${SITE_ORIGIN}/api`,
  }
  // Pretty-printed (2-space indent) so the download is readable line-by-line —
  // a single 60+ KB line is awkward for humans and tools alike.
  return JSON.stringify({ ...meta, count: curves.length, curves }, null, 2)
}

// JSON API: submit a curve + witness points. Requires a bearer token; the
// verified curve is recorded on the leaderboard if it passes the entry gate
// (store.recordCurve; a new curve must place in the top boardTopK(rank) on some
// metric for its rank). Body: { ainvs, points }.
app.post('/api/submit', async (c) => {
  const user = c.get('user')
  if (!user) return c.json({ ok: false, errors: ['authentication required'] }, 401)
  if (submissionBodyTooLarge(c.req.raw)) {
    return c.json({ ok: false, errors: [`request body too large (max ${MAX_SUBMISSION_BODY_BYTES} bytes)`] }, 413)
  }
  const rate = await checkSubmissionRateLimit(c.env, user.id)
  if (!rate.allowed) {
    c.header('Retry-After', String(rate.retryAfter))
    return c.json(
      {
        ...rejectedVerification(
          `submission rate limit exceeded: ${SUBMISSION_RATE_LIMIT} per ${SUBMISSION_RATE_PERIOD_SEC} seconds; retry in about ${rate.retryAfter} seconds`,
        ),
        rateLimit: {
          limit: SUBMISSION_RATE_LIMIT,
          period: SUBMISSION_RATE_PERIOD_SEC,
          retryAfter: rate.retryAfter,
        },
      },
      429,
    )
  }
  let body: VerifyInput & { commentary?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ ok: false, errors: ['request body must be JSON'] }, 400)
  }
  // `null`, an array, a string or a number parse as JSON but are not a
  // submission object; reading `.commentary` off `null` would throw.
  if (!isJsonObject(body)) return c.json({ ok: false, errors: ['request body must be a JSON object'] }, 400)
  // Optional initial commentary; recorded only for curves with none yet.
  const commentary =
    typeof body.commentary === 'string' ? body.commentary.slice(0, COMMENT_MAX) : undefined
  const gp = await getGp()
  const result = verify(gp, body)
  const leaderboard = result.ok ? await recordCurve(c.env, user.id, result, commentary) : undefined
  if (leaderboard) {
    c.executionCtx.waitUntil(
      notifyRecord(c.env, leaderboard, user.display_name ?? null, new URL(c.req.url).origin),
    )
  }
  return c.json({ ...result, leaderboard }, result.ok ? 200 : 422)
})

// "Add more points" on a curve page: a form for further points on that curve.
// Only the new points are entered; the handler below prepends the witness on
// record and submits the curve as the landing page's form would.
app.get('/curve/:id/improve', async (c) => {
  const id = Number(c.req.param('id'))
  const curve = Number.isInteger(id) && id >= 0 ? await loadWitness(c.env, id) : null
  if (!curve) return c.html(notFoundPage(c.get('user')), 404)
  return c.html(improvePage(curve, c.get('user')))
})

app.post('/curve/:id/improve', async (c) => {
  const user = c.get('user')
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id < 0) return c.html(notFoundPage(user), 404)
  const here = `/curve/${id}/improve`
  if (!user) return c.redirect(`/auth/github?return_to=${encodeURIComponent(here)}`, 302)
  const origin = { href: here, label: `add points to curve #${id}` }
  if (submissionBodyTooLarge(c.req.raw)) {
    return c.html(
      submitResultPage(
        rejectedVerification(`request body too large (max ${MAX_SUBMISSION_BODY_BYTES} bytes)`),
        user,
        null,
        undefined,
        origin,
      ),
      413,
    )
  }
  const curve = await loadWitness(c.env, id)
  if (!curve) return c.html(notFoundPage(user), 404)
  // A submission that cannot be parsed, or has no points, goes back to the form
  // with what was entered; it does not count against the rate limit.
  const entered = String((await c.req.parseBody()).points ?? '')
  let added: [string, string][]
  try {
    added = parsePoints(entered)
    if (added.length === 0) throw new Error('enter at least one point')
  } catch (e) {
    return c.html(improvePage(curve, user, e instanceof Error ? e.message : String(e), entered), 422)
  }
  const rate = await checkSubmissionRateLimit(c.env, user.id)
  if (!rate.allowed) {
    c.header('Retry-After', String(rate.retryAfter))
    return c.html(
      submitResultPage(
        rejectedVerification(
          `submission rate limit exceeded: ${SUBMISSION_RATE_LIMIT} per ${SUBMISSION_RATE_PERIOD_SEC} seconds; retry in about ${rate.retryAfter} seconds`,
        ),
        user,
        null,
        undefined,
        origin,
      ),
      429,
    )
  }
  const k = curve.points.length
  const gp = await getGp()
  const result = verify(gp, { ainvs: curve.ainvs, points: [...curve.points, ...added] })
  const submit: SubmitInfo | null = result.ok ? await recordCurve(c.env, user.id, result) : null
  if (submit) {
    c.executionCtx.waitUntil(
      notifyRecord(c.env, submit, user.display_name ?? null, new URL(c.req.url).origin),
    )
  }
  // The verifier numbers the points of the combined list.
  const errorNote = k
    ? `Points are numbered from 0, with the ${k} already on record first: yours ${added.length === 1 ? `is point ${k}` : `are points ${k} to ${k + added.length - 1}`}.`
    : undefined
  return c.html(submitResultPage(result, user, submit, undefined, { ...origin, errorNote }), result.ok ? 200 : 422)
})

// JSON API: backfill the conductor of an already-recorded curve from its primes
// of bad reduction — the programmatic counterpart of the curve page's primes
// form. Requires a bearer token. Body: { primes: [...] } to use a supplied list,
// or { mode: "auto" } to attempt bounded trial division. No factoring of large
// discriminants.
app.post('/api/curve/:id/primes', async (c) => {
  const user = c.get('user')
  if (!user) return c.json({ ok: false, errors: ['authentication required'] }, 401)
  if (submissionBodyTooLarge(c.req.raw)) {
    return c.json({ ok: false, errors: [`request body too large (max ${MAX_SUBMISSION_BODY_BYTES} bytes)`] }, 413)
  }
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ ok: false, errors: ['curve id must be an integer'] }, 400)
  let body: { primes?: unknown; mode?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ ok: false, errors: ['request body must be JSON'] }, 400)
  }
  if (!isJsonObject(body)) return c.json({ ok: false, errors: ['request body must be a JSON object'] }, 400)
  const gp = await getGp()
  // "auto" attempts bounded trial division; otherwise use the supplied list.
  const mode = body.mode === 'auto' ? 'auto' : 'manual'
  const primes = Array.isArray(body.primes) ? (body.primes as (string | number)[]) : []
  const outcome = await backfillPrimes(c.env, gp, user.id, id, mode, primes)
  switch (outcome.status) {
    case 'no-curve':
      return c.json({ ok: false, errors: ['no such curve'] }, 404)
    // Already recorded: a no-op. Fetch /curve/:id.json for the stored values.
    case 'already-recorded':
      return c.json({ ok: true, id, alreadyRecorded: true })
    case 'recorded':
      // A fresh backfill may have made the curve a conductor/Faltings record.
      c.executionCtx.waitUntil(
        notifyBackfillRecord(c.env, id, user.display_name ?? null, new URL(c.req.url).origin),
      )
      return c.json({
        ok: true,
        id,
        alreadyRecorded: false,
        conductor: outcome.result.conductor,
        badPrimes: outcome.result.badPrimes,
      })
    case 'rejected': {
      const res = outcome.result
      const errors = res.errors.length ? res.errors : [res.note ?? 'could not record the supplied primes of bad reduction']
      return c.json({ ok: false, id, errors, note: res.note }, 422)
    }
  }
})

// JSON API: the curves whose primes of bad reduction (hence conductor) are not
// yet recorded, with their minimal discriminants — the numbers to factor before
// POSTing to /api/curve/:id/primes. No auth.
app.get('/api/curves/missing-primes', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT id, discriminant FROM curves WHERE bad_primes IS NULL ORDER BY id',
  ).all<{ id: number; discriminant: string }>()
  return jsonDownload(c.req.raw, JSON.stringify({ curves: results }, null, 2))
})

// HTML form on the landing page posts here; requires login, records, and
// renders a result page.
app.post('/submit-form', async (c) => {
  const user = c.get('user')
  if (!user) return c.redirect('/auth/github', 302)
  if (submissionBodyTooLarge(c.req.raw)) {
    return c.html(
      submitResultPage(
        rejectedVerification(`request body too large (max ${MAX_SUBMISSION_BODY_BYTES} bytes)`),
        user,
        null,
      ),
      413,
    )
  }
  const rate = await checkSubmissionRateLimit(c.env, user.id)
  if (!rate.allowed) {
    c.header('Retry-After', String(rate.retryAfter))
    return c.html(
      submitResultPage(
        rejectedVerification(
          `submission rate limit exceeded: ${SUBMISSION_RATE_LIMIT} per ${SUBMISSION_RATE_PERIOD_SEC} seconds; retry in about ${rate.retryAfter} seconds`,
        ),
        user,
        null,
      ),
      429,
    )
  }
  let input: VerifyInput
  // Optional commentary, as in /api/submit: recorded only for curves with none yet.
  let commentary: string | undefined
  try {
    const form = await c.req.parseBody()
    input = {
      ainvs: parseTokens(String(form.ainvs ?? '')),
      points: parsePoints(String(form.points ?? '')),
      primes: parseTokens(String(form.primes ?? '')),
    }
    commentary = typeof form.commentary === 'string' ? form.commentary.slice(0, COMMENT_MAX) : undefined
  } catch (e) {
    const result = rejectedVerification(e instanceof Error ? e.message : String(e))
    return c.html(submitResultPage(result, user, null), 422)
  }
  const gp = await getGp()
  const result = verify(gp, input)
  const submit: SubmitInfo | null = result.ok ? await recordCurve(c.env, user.id, result, commentary) : null
  if (submit) {
    c.executionCtx.waitUntil(
      notifyRecord(c.env, submit, user.display_name ?? null, new URL(c.req.url).origin),
    )
  }
  return c.html(submitResultPage(result, user, submit, commentary), result.ok ? 200 : 422)
})

// --- Auth ---
app.get('/auth/:provider', startOAuth)
app.get('/auth/:provider/callback', handleCallback)
app.post('/auth/logout', logout)

// Public user page: display name, about text, and attributed curves. No email
// or provider details.
app.get('/user/:id', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.html(notFoundPage(c.get('user')), 404)
  const profile = await c.env.DB.prepare(
    'SELECT id, display_name, avatar_url, about, created_at FROM users WHERE id = ?',
  )
    .bind(id)
    .first<PublicUser>()
  if (!profile) return c.html(notFoundPage(c.get('user')), 404)
  const [allCurves, contributions] = await Promise.all([userCurves(c.env, id), userContributions(c.env, id)])
  const curves = paginate(allCurves, c.req.query('page'))
  const records = await recordBadgesForCurves(c.env, curves.items)
  return c.html(userPage(profile, curves, records, contributions, c.get('user')))
})

// --- Profile & API tokens ---
app.get('/profile', async (c) => {
  const user = c.get('user')
  if (!user) return c.redirect('/auth/github?return_to=/profile', 302)
  const [tokens, about] = await Promise.all([listTokens(c.env, user.id), getAbout(c.env, user.id)])
  return c.html(profilePage(user, tokens, null, about))
})

app.post('/profile/tokens', async (c) => {
  const user = c.get('user')
  if (!user) return c.redirect('/auth/github', 302)
  const form = await c.req.parseBody()
  const name = String(form.name ?? '').trim().slice(0, 100) || null
  const newToken = await generateApiToken(c.env, user.id, name)
  const [tokens, about] = await Promise.all([listTokens(c.env, user.id), getAbout(c.env, user.id)])
  return c.html(profilePage(user, tokens, newToken, about))
})

app.post('/profile/tokens/:id/revoke', async (c) => {
  const user = c.get('user')
  if (!user) return c.redirect('/auth/github', 302)
  const id = Number(c.req.param('id'))
  if (Number.isInteger(id)) {
    await c.env.DB.prepare(
      'UPDATE api_tokens SET revoked_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ? AND revoked_at IS NULL',
    )
      .bind(id, user.id)
      .run()
  }
  return c.redirect('/profile', 302)
})

app.post('/profile/about', async (c) => {
  const user = c.get('user')
  if (!user) return c.redirect('/auth/github', 302)
  const form = await c.req.parseBody()
  // Empty submission clears the field.
  const about = String(form.about ?? '').trim().slice(0, ABOUT_MAX) || null
  await c.env.DB.prepare('UPDATE users SET about = ? WHERE id = ?').bind(about, user.id).run()
  return c.redirect('/profile', 302)
})

app.post('/profile/name', async (c) => {
  const user = c.get('user')
  if (!user) return c.redirect('/auth/github', 302)
  const form = await c.req.parseBody()
  const name = String(form.name ?? '').trim().slice(0, 100)
  if (name) {
    await c.env.DB.prepare('UPDATE users SET display_name = ? WHERE id = ?').bind(name, user.id).run()
    // database.json names submitters and contributors.
    await invalidateDatabaseJson(c.env)
    await updateSessionUser(c, { display_name: name })
  }
  return c.redirect('/profile', 302)
})

app.notFound((c) => c.html(notFoundPage(c.get('user') ?? null), 404))

function getAbout(env: Bindings, userId: number): Promise<string | null> {
  return env.DB.prepare('SELECT about FROM users WHERE id = ?')
    .bind(userId)
    .first<{ about: string | null }>()
    .then((r) => r?.about ?? null)
}

function listTokens(env: Bindings, userId: number): Promise<TokenRow[]> {
  return env.DB.prepare(
    `SELECT id, name, prefix, created_at, last_used_at, revoked_at
       FROM api_tokens WHERE user_id = ? ORDER BY id DESC`,
  )
    .bind(userId)
    .all<TokenRow>()
    .then((r) => r.results)
}

// A parsed JSON body that is a plain object (not null, an array, or a scalar).
function isJsonObject(body: unknown): body is Record<string, unknown> {
  return typeof body === 'object' && body !== null && !Array.isArray(body)
}

// Reject oversized submissions up front from the declared Content-Length.
function submissionBodyTooLarge(req: Request): boolean {
  const length = Number(req.headers.get('content-length') ?? '')
  return Number.isFinite(length) && length > MAX_SUBMISSION_BODY_BYTES
}

function rejectedVerification(message: string): VerifyResult {
  return {
    ok: false,
    errors: [message],
    curve: null,
    canonical: null,
    points: [],
    allPointsOnCurve: false,
    independence: null,
    height: null,
    conductor: null,
    badPrimes: null,
    faltingsHeight: null,
    torsion: null,
    conductorNote: null,
  }
}

export default app
