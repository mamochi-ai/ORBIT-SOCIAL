/** 金額は decimal 文字列で保持し、計算は小数4桁の固定小数点（BigInt）で行う。 */
const SCALE = 10000n;
export function toFixed4(s: string | number): bigint {
  const str = typeof s === "number" ? s.toString() : s.trim();
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(str);
  if (!m) throw new Error(`invalid decimal: ${str}`);
  const frac = ((m[3] ?? "") + "0000").slice(0, 4);
  const v = BigInt(m[2]!) * SCALE + BigInt(frac);
  return m[1] ? -v : v;
}
export function fromFixed4(v: bigint, digits = 0): string {
  const neg = v < 0n;
  let a = neg ? -v : v;
  const div = 10n ** BigInt(4 - digits);
  a = (a + div / 2n) / div; // 四捨五入
  const s = a.toString().padStart(digits + 1, "0");
  const out = digits ? s.slice(0, -digits) + "." + s.slice(-digits) : s;
  return (neg && a !== 0n ? "-" : "") + out;
}
export const isDecimal = (s: string) => /^-?\d+(\.\d+)?$/.test(s.trim());
/** amount × rate → 円（整数に丸め） */
export function toYen(amount: string, rate: string): string {
  return fromFixed4((toFixed4(amount) * toFixed4(rate)) / SCALE, 0);
}
export const addDec = (a: string, b: string) => fromFixed4(toFixed4(a) + toFixed4(b), 0);
export const subDec = (a: string, b: string) => fromFixed4(toFixed4(a) - toFixed4(b), 0);
