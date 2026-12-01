import { REGULATOR_MAX_POINT_BYTES, canonicalKey, naiveLogHeight, verify } from '../src/verify.ts'
import { loadGp } from '../scripts/load-pari.mjs'

// Build a gp() callable from the PARI WASM module (same module, same stack
// size as the Worker uses).
const gp = await loadGp()

const RK12 = {
  ainvs: ['0', '0', '1', '-6349808647', '193146346911036'],
  points: [
    ['49421', '200114'], ['49493', '333458'], ['49513', '362258'],
    ['49632', '502899'], ['49667', '538049'], ['49797', '654674'],
    ['49899', '735713'], ['50012', '818375'], ['50165', '921837'],
    ['50215', '954017'], ['51108', '1454591'], ['-3659', '14708205'],
  ],
}
const RK28 = {
  ainvs: ['1', '-1', '1',
    '-20067762415575526585033208209338542750930230312178956502',
    '34481611795030556467032985690390720374855944359319180361266008296291939448732243429'],
  points: [
    ['-2124150091254381073292137463','259854492051899599030515511070780628911531'],
    ['2334509866034701756884754537','18872004195494469180868316552803627931531'],
    ['-1671736054062369063879038663','251709377261144287808506947241319126049131'],
    ['2139130260139156666492982137','36639509171439729202421459692941297527531'],
    ['1534706764467120723885477337','85429585346017694289021032862781072799531'],
    ['-2731079487875677033341575063','262521815484332191641284072623902143387531'],
    ['2775726266844571649705458537','12845755474014060248869487699082640369931'],
    ['1494385729327188957541833817','88486605527733405986116494514049233411451'],
    ['1868438228620887358509065257','59237403214437708712725140393059358589131'],
    ['2008945108825743774866542537','47690677880125552882151750781541424711531'],
    ['2348360540918025169651632937','17492930006200557857340332476448804363531'],
    ['-1472084007090481174470008663','246643450653503714199947441549759798469131'],
    ['2924128607708061213363288937','28350264431488878501488356474767375899531'],
    ['5374993891066061893293934537','286188908427263386451175031916479893731531'],
    ['1709690768233354523334008557','71898834974686089466159700529215980921631'],
    ['2450954011353593144072595187','4445228173532634357049262550610714736531'],
    ['2969254709273559167464674937','32766893075366270801333682543160469687531'],
    ['2711914934941692601332882937','2068436612778381698650413981506590613531'],
    ['20078586077996854528778328937','2779608541137806604656051725624624030091531'],
    ['2158082450240734774317810697','34994373401964026809969662241800901254731'],
    ['2004645458247059022403224937','48049329780704645522439866999888475467531'],
    ['2975749450947996264947091337','33398989826075322320208934410104857869131'],
    ['-2102490467686285150147347863','259576391459875789571677393171687203227531'],
    ['311583179915063034902194537','168104385229980603540109472915660153473931'],
    ['2773931008341865231443771817','12632162834649921002414116273769275813451'],
    ['2156581188143768409363461387','35125092964022908897004150516375178087331'],
    ['3866330499872412508815659137','121197755655944226293036926715025847322531'],
    ['2230868289773576023778678737','28558760030597485663387020600768640028531'],
  ],
}

function show(name, input) {
  const t = Date.now()
  const r = verify(gp, input)
  const ms = Date.now() - t
  const ind = r.independence
  console.log(
    `${name.padEnd(26)} ok=${String(r.ok).padEnd(5)} ` +
    `rank>=${ind?.rankLowerBound ?? '-'} onCurve=${r.allPointsOnCurve} ` +
    `reg>0=${ind ? ind.independent : '-'} naiveH=${r.height?.naiveLogHeight?.slice(0, 7) ?? '-'} ` +
    `(${ms}ms)` + (r.errors.length ? `  errors=${JSON.stringify(r.errors)}` : ''),
  )
}

show('rank-12 (valid)', RK12)
show('rank-28 record (valid)', RK28)

// Regression for the p=2 minimal-model height fix: the same curve (Elkies' 2009
// rank-13 Mordell curve) in its original non-minimal model y^2 = x^3 + 16m and
// in its minimal model y^2 + y = x^3 + (m-1)/4, with one witness point mapped
// through (X,Y) -> (X/4, (Y-4)/8). Same canonical key and naive height
// (95.847...).
const ELKIES_NONMIN = {
  ainvs: ['0', '0', '0', '0', '48163745551486811536'],
  points: [['-3427960', '-2807507244']],
}
const ELKIES_MIN = {
  ainvs: ['0', '0', '1', '0', '752558524241981430'],
  points: [['-856990', '-350938406']],
}
const rNonMin = verify(gp, ELKIES_NONMIN)
const rMin = verify(gp, ELKIES_MIN)
show('elkies-13 non-minimal', ELKIES_NONMIN)
show('elkies-13 minimal', ELKIES_MIN)
// Compare heights numerically: gp precision (\p) persists across verify calls,
// so the strings can carry different digit counts for the same value.
const h = (r) => Number(r.height.naiveLogHeight.replace(/\s+/g, '').replace(/E/i, 'e'))
if (
  !rNonMin.ok || !rMin.ok ||
  rNonMin.canonical.key !== rMin.canonical.key ||
  Math.abs(h(rNonMin) - h(rMin)) > 1e-9
) {
  console.error('FAIL: naive height / key differ between models of the same curve')
  process.exitCode = 1
} else if (
  JSON.stringify(rNonMin.curve.ainvs) !== JSON.stringify(ELKIES_MIN.ainvs) ||
  JSON.stringify(rNonMin.points.map((p) => p.point)) !== JSON.stringify(ELKIES_MIN.points) ||
  rNonMin.curve.discriminant !== rMin.curve.discriminant
) {
  console.error('FAIL: non-minimal model was not returned in global minimal storage form')
  process.exitCode = 1
} else {
  console.log(`elkies model check OK: key=${rMin.canonical.key.slice(0, 30)}… naiveH=${rMin.height.naiveLogHeight.slice(0, 10)}`)
}

// Faltings height is computed from the minimal model's period lattice, so it is
// present for every verified curve regardless of whether primes were supplied.
if (!rMin.faltingsHeight || !Number.isFinite(Number(rMin.faltingsHeight.replace(/\s+/g, '').replace(/E/i, 'e')))) {
  console.error('FAIL: Faltings height should be recorded without primes')
  process.exitCode = 1
} else {
  console.log(`faltings without primes OK: ${rMin.faltingsHeight.slice(0, 12)}`)
}

// Regression for exact minimal-model key/height with a non-minimal model scaled
// by a prime above the old bounded trial-division range.
const SCALE_PRIME = 1000003n
const scalePow = (n) => SCALE_PRIME ** BigInt(n)
const baseKey = canonicalKey(gp, ['-1', '1'])
const scaledKey = canonicalKey(gp, [
  String(-scalePow(4)),
  String(scalePow(6)),
])
const baseHeight = naiveLogHeight(gp, ['-1', '1'])
const scaledHeight = naiveLogHeight(gp, [
  String(-scalePow(4)),
  String(scalePow(6)),
])
if (baseKey.key !== scaledKey.key || Math.abs(Number(baseHeight) - Number(scaledHeight)) > 1e-9) {
  console.error('FAIL: large-prime scaled model changed canonical key or naive height')
  process.exitCode = 1
} else {
  console.log(`large-prime scaled key/height OK: key=${scaledKey.key}, naiveH=${scaledHeight.slice(0, 10)}`)
}
const unicodeMinus = verify(gp, { ainvs: RK12.ainvs, points: [['\u22123659', '14708205']] })
if (!unicodeMinus.ok || unicodeMinus.points[0]?.point[0] !== '-3659') {
  console.error('FAIL: unicode minus sign was not accepted as a numeric sign')
  process.exitCode = 1
} else {
  console.log('unicode minus sign accepted OK')
}
// Regression: duplicated primes of bad reduction must not inflate the
// conductor (conductorFromPrimes multiplies p^f_p over the list, so each bad
// prime must appear exactly once). 5077a1: y^2 + y = x^3 - 7x + 6, rank 3,
// prime discriminant = conductor = 5077. Duplicates and leading zeros both
// normalize away.
const dupPrimes = verify(gp, {
  ainvs: ['0', '0', '1', '-7', '6'],
  points: [['-2', '3'], ['-1', '3'], ['0', '2']],
  primes: ['5077', '5077', '0005077'],
})
if (!dupPrimes.ok || dupPrimes.conductor !== '5077' || JSON.stringify(dupPrimes.badPrimes) !== '["5077"]') {
  console.error(`FAIL: duplicated primes changed the conductor or bad primes: got ${dupPrimes.conductor}, ${JSON.stringify(dupPrimes.badPrimes)}`)
  process.exitCode = 1
} else {
  console.log('duplicated primes conductor OK: 5077')
}

// Bad primes are recorded canonically: deduplicated, sorted ascending, and
// with extraneous good primes (here 7) dropped rather than stored. The
// congruent-number-5 curve y^2 = x^3 - 25x: disc 10^6, conductor 800 = 2^5*5^2,
// generator (-4, 6).
const unsortedPrimes = verify(gp, {
  ainvs: ['0', '0', '0', '-25', '0'],
  points: [['-4', '6']],
  primes: ['5', '02', '5', '2', '7'],
})
if (
  !unsortedPrimes.ok ||
  unsortedPrimes.conductor !== '800' ||
  JSON.stringify(unsortedPrimes.badPrimes) !== '["2","5"]'
) {
  console.error(
    `FAIL: bad primes not canonicalized: conductor ${unsortedPrimes.conductor}, badPrimes ${JSON.stringify(unsortedPrimes.badPrimes)}`,
  )
  process.exitCode = 1
} else {
  console.log('bad primes canonicalized OK: [2, 5], conductor 800')
}

// Supplied primes that fail validation fall back to bounded trial division
// rather than leaving the conductor unrecorded (issue #13). Curve 5180,
// y^2 + y = x^3 - 12102217: minimal disc -3^9*13^4*103^4, conductor 16136289;
// the supplied [3, 13] omits 103. The note about the rejected list is kept so
// the submitter is told.
const incompletePrimes = verify(gp, {
  ainvs: ['0', '0', '1', '0', '-12102217'],
  points: [['309', '4171'], ['4017/4', '253067/8'], ['25441/64', '3645841/512']],
  primes: ['3', '13'],
})
if (
  !incompletePrimes.ok ||
  incompletePrimes.conductor !== '16136289' ||
  JSON.stringify(incompletePrimes.badPrimes) !== '["3","13","103"]' ||
  !incompletePrimes.conductorNote?.includes('incomplete')
) {
  console.error(
    `FAIL: incomplete primes did not fall back to trial division: conductor ${incompletePrimes.conductor}, badPrimes ${JSON.stringify(incompletePrimes.badPrimes)}, note ${incompletePrimes.conductorNote}`,
  )
  process.exitCode = 1
} else {
  console.log('incomplete primes fall back to trial division OK: conductor 16136289')
}

// --- Exact independence certificate cases ---

// Accepted submissions carry an exact certificate.
const rk12res = verify(gp, RK12)
if (
  !rk12res.independence?.certificate ||
  rk12res.independence.certificate.matrixRank !== 12 ||
  rk12res.independence.certificate.torsionRank !== 0 ||
  rk12res.independence.certificate.primes.length === 0 ||
  rk12res.torsion !== '[]'
) {
  console.error('FAIL: accepted submission missing exact certificate data')
  process.exitCode = 1
} else {
  console.log(
    `rank-12 certificate OK: ${rk12res.independence.certificate.primes.length} primes, ` +
    `rank ${rk12res.independence.certificate.matrixRank}`,
  )
}

// A doubled generator 2G (and 4G) is independent but lies in 2E(Q): the mod-2
// images vanish, so certification must go through the halving fallback.
const G5077 = { ainvs: ['0', '0', '1', '-7', '6'] }
const twoG = verify(gp, { ...G5077, points: [['221/49', '-2967/343']] })
const fourG = verify(gp, {
  ...G5077,
  points: [['3009638454/1531704769', '-47120764371948/59946329544353']],
})
if (!twoG.ok || twoG.independence.certificate.halvings < 1) {
  console.error('FAIL: single point 2G should certify rank >= 1 via halving')
  process.exitCode = 1
} else if (!fourG.ok || fourG.independence.certificate.halvings < 2) {
  console.error('FAIL: single point 4G should certify rank >= 1 via two halvings')
  process.exitCode = 1
} else {
  console.log(
    `halving fallback OK: 2G after ${twoG.independence.certificate.halvings}, ` +
    `4G after ${fourG.independence.certificate.halvings} halvings`,
  )
}

// Full rational 2-torsion, genuinely independent pair: y^2 = x^3 - 34^2 x
// (congruent number 34, rank 2, torsion Z/2 x Z/2). The certificate must
// reach rank n + 2 jointly with the two torsion generator rows.
const e34 = verify(gp, {
  ainvs: ['0', '0', '0', '-1156', '0'],
  points: [['-16', '120'], ['-2', '48']],
})
if (
  !e34.ok ||
  e34.independence.rankLowerBound !== 2 ||
  e34.independence.certificate.torsionRank !== 2 ||
  e34.independence.certificate.torsion !== '[2, 2]' ||
  e34.torsion !== '[2,2]'
) {
  console.error(`FAIL: 2-torsion curve independent pair: ${JSON.stringify(e34.independence)}`)
  process.exitCode = 1
} else {
  console.log('independent pair on full 2-torsion curve OK: rank >= 2, torsion rows rank 2')
}

// The torsion loophole: P and P+T (T rational 2-torsion) satisfy
// 2P - 2(P+T) = 0, so rank 2 must NOT be certified — this is exactly the case
// where mod-2 images of the points alone can look independent. y^2 = x^3 - 25x,
// P = (-4,6), T = (0,0), P+T = (25/4, 75/8).
const loophole = verify(gp, {
  ainvs: ['0', '0', '0', '-25', '0'],
  points: [['-4', '6'], ['25/4', '75/8']],
})
if (loophole.ok || !loophole.errors.some((e) => e.includes('provably dependent'))) {
  console.error(`FAIL: P, P+T must be proven dependent: ${JSON.stringify(loophole.errors)}`)
  process.exitCode = 1
} else if (loophole.independence.rankLowerBound !== 1) {
  console.error('FAIL: P, P+T should still certify a partial bound of 1')
  process.exitCode = 1
} else {
  console.log('2-torsion loophole OK: P, P+T proven dependent (partial bound 1)')
}

// A torsion point contributes nothing to rank: must be rejected with proof.
const torOnly = verify(gp, { ainvs: ['0', '0', '0', '-25', '0'], points: [['0', '0']] })
if (torOnly.ok || !torOnly.errors.some((e) => e.includes('provably dependent'))) {
  console.error('FAIL: a torsion-only point must be proven dependent')
  process.exitCode = 1
} else {
  console.log('torsion point rejected with proof OK')
}

// 2G + T (T 2-torsion): in 2E(Q) only after a torsion translate — exercises
// the translate loop in the halving fallback.
const twoGT = verify(gp, {
  ainvs: ['0', '0', '0', '-25', '0'],
  points: [['-3600/1681', '-455700/68921']],
})
if (!twoGT.ok || twoGT.independence.rankLowerBound !== 1) {
  console.error('FAIL: 2G + T should certify rank >= 1 via a torsion translate halving')
  process.exitCode = 1
} else {
  console.log(`2G+T torsion-translate halving OK (${twoGT.independence.certificate.halvings} halving)`)
}

// Regression for the spurious-relation halving probe (site curve #159, Edgar
// Costa's rank-17 prime-conductor curve): the certificate hits a kernel
// relation whose 9-point sum has ~430-digit coordinates and is NOT 2-divisible
// — such character-kernel points look locally 2-divisible at most primes, the
// worst case for PARI 2.15+'s ellisdivisible (its CRT reconstruction stalled
// for minutes / overflowed a 16MB stack). erk_half2 must answer "no" exactly
// and quickly, after which more characters kill the relation (0 halvings).
const RK17 = {
  ainvs: ['1', '-1', '0', '-1321749187079172070', '247663242328119893241310696'],
  points: [
    ['17949979918713078398541/6617884875625', '-2194610111437610055414042537451414/17024674289667203125'],
    ['1069553418', '7581789774136'],
    ['1914845121457/37249', '-96411962079340334623/7189057'],
    ['212468732619099/113569', '2516334388237502223941/38272753'],
    ['2552123861358/1681', '-2875329490394494594/68921'],
    ['209259772307129/135424', '2169286183762609158459/49836032'],
    ['4700687044159/1225', '9746723920117144932/42875'],
    ['-4095591542092/3481', '-2709694728931345656/205379'],
    ['4122774202837/3721', '-2717812918567624915/226981'],
    ['-1855427204865/2401', '-3343323765033902131/117649'],
    ['-10901289782/9', '-228387183419464/27'],
    ['61860660194/25', '13765447649461718/125'],
    ['60291876902082/16129', '446623168719117198098/2048383'],
    ['13915417197647147/4583881', '1527058322512021184486745/9814089221'],
    ['2959589615', '149194293187741'],
    ['1298436411595/484', '1347253441578324783/10648'],
    ['168529858382/49', '65428320462144828/343'],
  ],
}
const t159 = Date.now()
const rk17res = verify(gp, RK17)
if (!rk17res.ok || rk17res.independence.rankLowerBound !== 17 ||
    rk17res.independence.certificate.halvings !== 0) {
  console.error(`FAIL: rank-17 spurious-relation curve should certify with 0 halvings: ${JSON.stringify(rk17res.independence)}`)
  process.exitCode = 1
} else if (Date.now() - t159 > 30000) {
  console.error(`FAIL: rank-17 spurious-relation curve took ${Date.now() - t159}ms (halving probe stalled?)`)
  process.exitCode = 1
} else {
  console.log(`spurious-relation halving probe OK: rank 17, 0 halvings (${Date.now() - t159}ms)`)
}

// failure cases
show('singular curve', { ainvs: ['0', '0'], points: [['0', '0']] })
const offCurve = verify(gp, { ainvs: ['0', '0', '1', '-6349808647', '193146346911036'], points: [['1', '1']] })
show('point off curve', { ainvs: ['0', '0', '1', '-6349808647', '193146346911036'], points: [['1', '1']] })
if (!offCurve.errors.some((e) => e.includes('point[0] = [1, 1] does not lie on the curve'))) {
  console.error('FAIL: off-curve point error did not identify the point')
  process.exitCode = 1
}
show('dependent (P,P)', { ainvs: RK12.ainvs, points: [RK12.points[0], RK12.points[0]] })
show('injection attempt', { ainvs: ['0', '0', '1', '0', 'ellinit([0,1])'], points: [['0', '0']] })

const tooLargeToken = verify(gp, {
  ainvs: ['1' + '0'.repeat(8192), '0'],
  points: [['0', '0']],
})
if (!tooLargeToken.errors.some((e) => e.includes('too many digits'))) {
  console.error('FAIL: oversized numeric token was not rejected before PARI')
  process.exitCode = 1
} else {
  console.log('oversized numeric token rejected OK')
}

// A JSON number beyond 2^53 was already rounded by JSON.parse, so accepting it
// would silently verify different digits than the client wrote. Safe-integer
// numbers remain accepted.
const unsafeNumber = verify(gp, {
  ainvs: RK12.ainvs,
  points: [[12345678901234567890, '1']],
})
const safeNumber = verify(gp, { ainvs: RK12.ainvs, points: [[-3659, 14708205]] })
if (!unsafeNumber.errors.some((e) => e.includes('not a safe integer'))) {
  console.error('FAIL: unsafe (rounded) JSON number was not rejected')
  process.exitCode = 1
} else if (!safeNumber.ok) {
  console.error(`FAIL: safe-integer JSON number should still verify: ${JSON.stringify(safeNumber.errors)}`)
  process.exitCode = 1
} else {
  console.log('unsafe JSON number rejected OK (safe integers still accepted)')
}

const manyPrimes = verify(gp, {
  ainvs: ['0', '0'],
  points: [['0', '0']],
  primes: Array.from({ length: 257 }, () => '2'),
})
if (!manyPrimes.errors.some((e) => e.includes('too many primes'))) {
  console.error('FAIL: oversized prime list was not rejected before PARI')
  process.exitCode = 1
} else {
  console.log('oversized prime list rejected OK')
}

// Zero points: a rank >= 0 submission. Nothing to certify, but every invariant
// is still computed. 11a3 is the curve migrations/0013 seeds as #0, so these
// are the values that migration hard-codes.
const r11a3 = verify(gp, { ainvs: ['0', '-1', '1', '0', '0'], points: [] })
const r11a3Expected = {
  ok: true,
  rank: 0,
  key: '16:-152',
  disc: '-11',
  conductor: '11',
  torsion: '[5]',
  regulator: '1',
  naive: 10.047761041692553,
  faltings: -1.1127287973354532,
}
const r11a3Got = {
  ok: r11a3.ok,
  rank: r11a3.independence?.rankLowerBound,
  key: r11a3.canonical?.key,
  disc: r11a3.curve?.discriminant,
  conductor: r11a3.conductor,
  torsion: r11a3.torsion,
  regulator: r11a3.independence?.regulator,
  naive: Number(r11a3.height?.naiveLogHeight),
  faltings: Number(r11a3.faltingsHeight),
}
if (JSON.stringify(r11a3Got) !== JSON.stringify(r11a3Expected)) {
  console.error(`FAIL: zero-point 11a3: got ${JSON.stringify(r11a3Got)}`)
  process.exitCode = 1
} else {
  console.log('zero-point submission OK: 11a3 at rank >= 0, torsion [5]')
}

const noPointsKey = verify(gp, { ainvs: ['0', '-1', '1', '0', '0'] })
if (!noPointsKey.errors.some((e) => e.includes('points must be a list'))) {
  console.error('FAIL: a body without a points list should be rejected')
  process.exitCode = 1
} else {
  console.log('missing points list rejected OK')
}

// The regulator of the witness points is a display-only diagnostic, computed
// on the global minimal model, so two models of one curve give the same value.
const num = (s) => Number(s.replace(/\s+/g, '').replace(/E/i, 'e'))
const rRk12 = verify(gp, RK12)
const regNonMin = rNonMin.independence?.regulator
const regMin = rMin.independence?.regulator
if (
  !rRk12.ok || rRk12.independence.regulator == null || !(num(rRk12.independence.regulator) > 0) ||
  regNonMin == null || regMin == null || Math.abs(num(regNonMin) / num(regMin) - 1) > 1e-20
) {
  console.error(
    `FAIL: regulator of witness points: rank-12 ${rRk12.independence?.regulator}, ` +
      `elkies non-minimal ${regNonMin} vs minimal ${regMin}`,
  )
  process.exitCode = 1
} else {
  console.log('regulator of witness points OK: present, and the same on both elkies models')
}

// Witness points over REGULATOR_MAX_POINT_BYTES are certified as usual but get
// no regulator: its cost grows with the points' size and is unbounded within
// the input limits. Odd multiples of the rank-12 points keep their classes
// modulo 2E(Q), so the same certificate applies to them.
gp(`Ebig = ellinit([${RK12.ainvs.join(',')}]);`)
const bigPoints = RK12.points.map((p) =>
  gp(`my(R = ellmul(Ebig, [${p[0]},${p[1]}], 13)); print(R[1]); print(R[2])`).split('\n'),
)
const bigBytes = JSON.stringify(bigPoints).length
const bigStart = Date.now()
const rBig = verify(gp, { ainvs: RK12.ainvs, points: bigPoints })
const bigMs = Date.now() - bigStart
if (bigBytes <= REGULATOR_MAX_POINT_BYTES) {
  console.error(`FAIL: test points take ${bigBytes} bytes, not over the regulator cutoff`)
  process.exitCode = 1
} else if (
  !rBig.ok || rBig.independence.rankLowerBound !== 12 || rBig.independence.regulator !== null ||
  !rBig.independence.method.includes('regulator of the witness points not computed')
) {
  console.error(
    `FAIL: large witness: ok=${rBig.ok} rank=${rBig.independence?.rankLowerBound} ` +
      `regulator=${rBig.independence?.regulator} errors=${JSON.stringify(rBig.errors)}`,
  )
  process.exitCode = 1
} else {
  console.log(`large witness OK: ${bigBytes} bytes certified at rank >= 12 with no regulator (${bigMs}ms)`)
}

// Automatic bad-prime recovery is not attempted on a huge discriminant (here
// about 2100 digits): the trial division and the cofactor's pseudoprimality
// test would take seconds, and minutes at the coefficient size limit. The
// curve is still verified, just without a conductor.
const hugeStart = Date.now()
const rHuge = verify(gp, { ainvs: ['0', '0', '0', '1' + '0'.repeat(699) + '1', '1' + '0'.repeat(699) + '3'], points: [] })
const hugeMs = Date.now() - hugeStart
if (!rHuge.ok || rHuge.conductor !== null || rHuge.badPrimes !== null || rHuge.curve.discriminant.length < 2000) {
  console.error(
    `FAIL: huge discriminant: ok=${rHuge.ok} conductor=${rHuge.conductor} ` +
      `digits=${rHuge.curve?.discriminant.length} errors=${JSON.stringify(rHuge.errors)}`,
  )
  process.exitCode = 1
} else {
  console.log(`huge discriminant OK: ${rHuge.curve.discriminant.length} digits, no automatic bad primes (${hugeMs}ms)`)
}

// ellminimalmodel factors gcd(c4, c6) with no bound on the effort, so a hard
// composite there is refused up front, with the number named, unless the
// submission's primes supply its factors. 37a1 scaled by a 78-digit product of
// two primes would otherwise take minutes.
const hardP = gp('print(nextprime(10^38))')
const hardQ = gp('print(nextprime(10^39))')
const hardN = BigInt(hardP) * BigInt(hardQ)
const hardCurve = { ainvs: ['0', '0', String(hardN ** 3n), String(-(hardN ** 4n)), '0'], points: [['0', '0']] }
const rHard = verify(gp, hardCurve)
const rHardBoth = verify(gp, { ...hardCurve, primes: [hardP, hardQ] })
const rHardOne = verify(gp, { ...hardCurve, primes: [hardQ] })
const rHardWrong = verify(gp, { ...hardCurve, primes: [String(hardN)] })
const refused = (r) =>
  !r.ok && r.errors.some((e) => e.includes('cannot determine the minimal model') && e.includes(String(hardN)))
const minimized = (r) =>
  r.ok && r.canonical.key === '48:-216' && r.independence.rankLowerBound === 1 &&
  JSON.stringify(r.curve.ainvs) === '["0","0","1","-1","0"]' && r.conductor === '37'
if (!refused(rHard) || !refused(rHardWrong)) {
  console.error(`FAIL: hard gcd(c4,c6) should be refused by name: ${JSON.stringify([rHard.errors, rHardWrong.errors]).slice(0, 300)}`)
  process.exitCode = 1
} else if (!minimized(rHardBoth) || !minimized(rHardOne)) {
  console.error(`FAIL: hard gcd(c4,c6) with its prime factors supplied: ${JSON.stringify([rHardBoth.errors, rHardOne.errors])}`)
  process.exitCode = 1
} else if (gp('print(#addprimes())') !== '0') {
  console.error('FAIL: primes were left in the gp prime table')
  process.exitCode = 1
} else {
  console.log('hard gcd(c4,c6) OK: refused by name without its factors, minimized with one or both')
}

// A composite over the limit with a mid-sized prime factor is split by the
// bounded rho attempt, so it needs no help: k = (10-digit prime)(61-digit prime).
const rMixed = verify(gp, { ainvs: ['0', String(BigInt(gp('print(nextprime(10^9))')) * BigInt(gp('print(nextprime(10^60))')))], points: [] })
if (!rMixed.ok) {
  console.error(`FAIL: Mordell curve with a 10-digit x 61-digit k: ${JSON.stringify(rMixed.errors).slice(0, 200)}`)
  process.exitCode = 1
} else {
  console.log('mixed-size gcd(c4,c6) OK: minimized without supplied primes')
}

// A proven dependence is reported as a relation among the SUBMITTED points. It
// is found among the certificate's working points, which a halving replaces
// (the first ten rank-12 points need some), so their positions alone would
// misreport it: a copy of point 0 appended as point 10 once came back as
// "points 0 and 3". Each reported relation is re-checked here exactly.
gp(`Edep = ellinit([${RK12.ainvs.join(',')}]);`)
const gpPt = (p) => `[${p[0]},${p[1]}]`
const onCurve = (expr) => gp(`my(R = ${expr}); print(R[1]); print(R[2])`).split('\n')
const ten = RK12.points.slice(0, 10)
const depCases = [
  ['a copy of point 0', ten[0], [0, 10]],
  ['the negative of point 3', onCurve(`ellneg(Edep, ${gpPt(ten[3])})`), [3, 10]],
  ['P0 + P1 + P2', onCurve(`elladd(Edep, elladd(Edep, ${gpPt(ten[0])}, ${gpPt(ten[1])}), ${gpPt(ten[2])})`), [0, 1, 2, 10]],
  ['3*P2 - 2*P9', onCurve(`ellsub(Edep, ellmul(Edep, ${gpPt(ten[2])}, 3), ellmul(Edep, ${gpPt(ten[9])}, 2))`), [2, 9, 10]],
]
let depOk = true
for (const [label, extra, want] of depCases) {
  const pts = [...ten, extra]
  const r = verify(gp, { ainvs: RK12.ainvs, points: pts })
  const dep = r.independence?.dependence
  const holds =
    dep != null &&
    gp(
      `my(Q = [0]); ${dep.indices.map((i, k) => `Q = elladd(Edep, Q, ellmul(Edep, ${gpPt(pts[i])}, ${dep.coefficients[k]}));`).join(' ')} ` +
        'print(#Q == 1 || ellorder(Edep, Q) > 0)',
    ) === '1'
  if (r.ok || !holds || JSON.stringify(dep.indices) !== JSON.stringify(want) ||
      !r.errors.some((e) => e.includes(`point indices [${want.join(', ')}]`))) {
    console.error(`FAIL: dependence on ten points + ${label}: ${JSON.stringify(dep)} ${JSON.stringify(r.errors)}`)
    process.exitCode = 1
    depOk = false
  }
}
if (verify(gp, RK12).independence.dependence !== null) {
  console.error('FAIL: an independent set should report no dependence')
  process.exitCode = 1
  depOk = false
}
if (depOk) console.log(`dependence relations OK: ${depCases.length} reported among the submitted points and re-checked exactly`)
