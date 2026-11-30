import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { columns, type Line } from '../printing/receipt';

/**
 * On-screen copy of a thermal slip (bill or shift report): exactly the characters the printer gets.
 * The monospace font is sized so one full line fills the printable width; `tall` lines are stretched 2× in height
 * and `big` lines are 2× in both directions, like the printer does.
 */
export function SlipPreview({ lines, paperWidth, highlight, children, id }: { lines: Line[]; paperWidth: 58 | 80; highlight?: boolean; children?: ReactNode; id?: string }) {
  const cols = columns(paperWidth);
  const preRef = useRef<HTMLPreElement>(null);
  useLayoutEffect(() => {
    const pre = preRef.current;
    if (!pre) return;
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.font = `100px ${getComputedStyle(pre).fontFamily}`;
    const charPerPx = ctx.measureText('0'.repeat(cols)).width / 100;
    const fit = () => { if (pre.clientWidth) pre.style.fontSize = `${(pre.clientWidth / charPerPx) * 0.995}px`; };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(pre);
    return () => ro.disconnect();
  }, [cols]);
  return (
    <div id={id} className={`relative mx-auto bg-white shadow-md border py-4 ${highlight ? 'border-success ring-2 ring-success/40' : 'border-line'}`}
      style={{ width: paperWidth === 80 ? '80mm' : '58mm', maxWidth: '100%', paddingInline: paperWidth === 80 ? '4mm' : '5mm' }} lang="en" data-testid="slip-preview">
      {children}
      <pre ref={preRef} className="font-mono whitespace-pre text-[10px] leading-[1.45] overflow-hidden text-black">
        {lines.map((l, i) => {
          const scale = l.big ? 'scale(2)' : l.tall ? 'scaleY(2)' : '';
          return (
            <div key={i} className={l.bold ? 'font-bold' : ''} style={{ textAlign: l.align === 'center' ? 'center' : 'left', height: scale ? '2.9em' : undefined }}>
              {scale
                ? <span className="inline-block" style={{ transform: scale, transformOrigin: l.align === 'center' ? 'top center' : 'top left' }}>{l.big ? l.text.slice(0, Math.floor(cols / 2)) : l.text || ' '}</span>
                : l.text || ' '}
            </div>
          );
        })}
      </pre>
    </div>
  );
}
