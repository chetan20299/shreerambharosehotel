import { HOTEL, type ReportModel } from '../exports';

const TONE_BG = { brand: 'bg-primary', green: 'bg-secondary', red: 'bg-error', gold: 'bg-warning' } as const;

/** On-screen copy of the PDF (same sections and numbers; the PDF is always English). */
export function ReportPreview({ m }: { m: ReportModel }) {
  return (
    <div lang="en" className="text-sm space-y-4" data-testid="report-preview">
      <div><div className="text-lg font-bold">{HOTEL}</div><div>{m.title}: <b>{m.range}</b></div><div className="text-xs text-muted">Generated: {m.generated}</div>
        {m.note && <div className="text-xs text-warning font-semibold">{m.note}</div>}</div>
      {m.sections.map((s) => (
        <section key={s.title}>
          <h3 className="font-bold mb-1">{s.title}</h3>
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full">
              {s.head && <thead><tr className={`${TONE_BG[s.tone]} text-white`}>{s.head.map((h, i) => <th key={i} className={`px-2 py-1 font-semibold ${s.right?.includes(i) ? 'text-right' : 'text-left'}`}>{h}</th>)}</tr></thead>}
              <tbody>{s.body.map((r, ri) => (
                <tr key={ri} className={s.summary && ri === s.body.length - 1 ? `${TONE_BG[s.tone]} text-white font-bold` : ri % 2 ? 'bg-bg' : ''}>
                  {r.map((c, i) => <td key={i} className={`px-2 py-1 ${s.right?.includes(i) ? 'text-right tabular-nums' : ''}`}>{c}</td>)}</tr>))}</tbody>
              {s.foot && <tfoot><tr className="bg-accent-soft font-bold">{s.foot.map((c, i) => <td key={i} className={`px-2 py-1 ${s.right?.includes(i) ? 'text-right tabular-nums' : ''}`}>{c}</td>)}</tr></tfoot>}
            </table>
          </div>
        </section>
      ))}
    </div>
  );
}
