import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { columns, type Line } from '../printing/receipt';

/**
 * On-screen copy of a thermal slip (bill or shift report): exactly the characters the printer gets.
 * The text is scaled so one full line fills the printable width; `tall` lines are stretched 2× in height
 * and `big` lines are 2× in both directions, like the printer does.
 */
export function SlipPreview({ lines, paperWidth, highlight, children, id }: { lines: Line[]; paperWidth: 58 | 80; highlight?: boolean; children?: ReactNode; id?: string }) {
  const cols = columns(paperWidth);
  const preRef = useRef<HTMLPreElement>(null), innerRef = useRef<HTMLDivElement>(null);
  // Drawn at a fixed size, then scaled to the paper. Setting a smaller font instead does not work on Android: the system
  // text size and the minimum font size make the text wider than asked, and the amounts at the line end were cut off.
  useLayoutEffect(() => {
    const pre = preRef.current, inner = innerRef.current;
    if (!pre || !inner) return;
    const fit = () => {
      if (!pre.clientWidth || !inner.offsetWidth) return;
      const k = (pre.clientWidth * 0.995) / inner.offsetWidth;
      inner.style.transform = `scale(${k})`;
      pre.style.height = `${inner.offsetHeight * k}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(pre); ro.observe(inner);
    return () => ro.disconnect();
  }, [cols]);
  return (
    <div id={id} className={`relative mx-auto bg-white shadow-md border py-4 ${highlight ? 'border-success ring-2 ring-success/40' : 'border-line'}`}
      style={{ width: paperWidth === 80 ? '80mm' : '58mm', maxWidth: '100%', paddingInline: paperWidth === 80 ? '4mm' : '5mm' }} lang="en" data-testid="slip-preview">
      {children}
      <pre ref={preRef} className="font-mono whitespace-pre leading-[1.45] overflow-hidden text-black">
        <div ref={innerRef} style={{ width: 'max-content', transformOrigin: 'top left', fontSize: 10 }}>
        <div aria-hidden className="invisible h-0 overflow-hidden">{'0'.repeat(cols)}</div>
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
        </div>
      </pre>
    </div>
  );
}
