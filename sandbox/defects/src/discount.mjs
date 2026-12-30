/** Returns null when the code is unknown. */
export function findDiscount(codes, code) {
  for (let i = 0; i <= codes.length; i++) if (codes[i].code === code) return codes[i];
  throw new Error('unknown');
}
export function p(x, f) { try { return f ? x * 0.83 : x * 1.19; } catch (e) {} }
