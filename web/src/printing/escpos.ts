import type { Line } from './receipt';

/** Minimal ESC/POS encoder (init, align, bold, character size, feed, cut). */
export class EscPos {
  private bytes: number[] = [];
  private push(...b: number[]) { this.bytes.push(...b); return this; }
  init() { return this.push(0x1b, 0x40); }
  align(a: 'left' | 'center' | 'right') { return this.push(0x1b, 0x61, a === 'left' ? 0 : a === 'center' ? 1 : 2); }
  bold(on: boolean) { return this.push(0x1b, 0x45, on ? 1 : 0); }
  /** GS ! n — 0x00 normal, 0x01 double height, 0x11 double width + height. */
  size(mode: 'normal' | 'tall' | 'big') { return this.push(0x1d, 0x21, mode === 'big' ? 0x11 : mode === 'tall' ? 0x01 : 0x00); }
  text(s: string) { for (const ch of s) this.bytes.push(ch.charCodeAt(0) & 0x7f); return this; }
  line(s = '') { return this.text(s).push(0x0a); }
  feed(n: number) { return this.push(0x1b, 0x64, n); }
  cut() { return this.push(0x1d, 0x56, 0x42, 0x00); }
  encode() { return new Uint8Array(this.bytes); }
}

/** Throws instead of producing a slip with nothing on it (a blank print wastes paper and confuses staff). */
export function buildReceipt(lines: Line[]) {
  if (!lines.some((l) => l.text.trim())) throw new Error('Nothing to print');
  const p = new EscPos().init();
  for (const l of lines) {
    p.align(l.align === 'center' ? 'center' : 'left').bold(!!l.bold).size(l.big ? 'big' : l.tall ? 'tall' : 'normal').line(l.text);
  }
  return p.bold(false).size('normal').align('left').feed(3).cut().encode();
}

export const toBase64 = (u8: Uint8Array) => btoa(String.fromCharCode(...u8));
