/** `e^x` FROM + - * / ALONE, a port of fdlibm's `__ieee754_exp` (rebuild unit 4.1, #1955).
 *
 *  WHY: `Math.exp` is allowed by the language to differ between engines in the last bit, so the sim's import graph may not call
 *  it (spec D1 §6). This is the routine V8 itself runs for `Math.exp`, so on V8 it returns THE SAME BITS (`exp-fdlibm.test.ts`
 *  holds that against `Math.exp` over a million draws and the edge cases), while on any engine it returns the same bits as on V8:
 *  the one place the sim reaches an exponential is `poissonAtLeast` in gate.ts. Its result is read as a `>= 0.5` verdict AND, through
 *  `gateProbability`'s threshold branch, as a CONTINUOUS weight by `makeGateWeigher` (effect-gate-weight.ts), which reaches frozen report
 *  figures. So bit-identity with `Math.exp` is what keeps the frozen report unchanged, and `exp-fdlibm.test.ts` must not be relaxed.
 *
 *  The bits of a double are read and written through one shared Float64Array / Uint32Array pair (little-endian is assumed by index
 *  and checked at load); no `Math` member beyond floor and ceil is used. */
const f64 = new Float64Array(1);
const u32 = new Uint32Array(f64.buffer);
f64[0] = 1;
const HI = u32[1] === 0x3ff00000 ? 1 : 0; // index of the high word
if (u32[HI] !== 0x3ff00000) throw new Error("exp-fdlibm: unexpected float layout");

const ln2HI = 6.93147180369123816490e-01;
const ln2LO = 1.90821492927058770002e-10;
const invln2 = 1.44269504088896338700e+00;
const P1 = 1.66666666666666019037e-01;
const P2 = -2.77777777770155933842e-03;
const P3 = 6.61375632143793436117e-05;
const P4 = -1.65339022054652515390e-06;
const P5 = 4.13813679705723846039e-08;
const oThreshold = 7.09782712893383973096e+02;
const uThreshold = -7.45133219101941108420e+02;
const twom1000 = 9.33263618503218878990e-302;

/** 2^k for an integer k in [-1022, 1023], exactly. */
function pow2(k: number): number {
  f64[0] = 0;
  u32[HI] = ((k + 1023) << 20) >>> 0;
  return f64[0]!;
}

export function expFdlibm(x: number): number {
  if (x !== x) return x;
  if (x === 1) return 2.718281828459045; // V8 special-cases it to E; the fdlibm routine alone is one ulp off
  f64[0] = x;
  let hx = u32[HI]!;
  const xsb = (hx >>> 31) & 1;
  hx &= 0x7fffffff;
  if (hx >= 0x40862e42) {
    if (hx >= 0x7ff00000) return xsb === 0 ? x : 0; // +-Infinity (NaN is handled above)
    if (x > oThreshold) return Infinity;
    if (x < uThreshold) return 0;
  }
  let hi = 0, lo = 0, k = 0;
  if (hx > 0x3fd62e42) {
    if (hx < 0x3ff0a2b2) {
      hi = x - (xsb === 0 ? ln2HI : -ln2HI);
      lo = xsb === 0 ? ln2LO : -ln2LO;
      k = 1 - xsb - xsb;
    } else {
      const v = invln2 * x + (xsb === 0 ? 0.5 : -0.5);
      k = v < 0 ? Math.ceil(v) : Math.floor(v); // truncation toward zero, as the C cast
      const t = k;
      hi = x - t * ln2HI;
      lo = t * ln2LO;
    }
    x = hi - lo;
  } else if (hx < 0x3e300000) {
    if (1e300 + x > 1) return 1 + x;
  }
  const t = x * x;
  const c = x - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  if (k === 0) return 1 - ((x * c) / (c - 2) - x);
  const y = 1 - ((lo - (x * c) / (2 - c)) - hi);
  if (k >= -1021) {
    if (k === 1024) return y * 2 * pow2(1023);
    return y * pow2(k);
  }
  return y * pow2(k + 1000) * twom1000;
}
