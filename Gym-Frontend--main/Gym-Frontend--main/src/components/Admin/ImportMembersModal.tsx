import React, { useId, useRef, useState } from 'react';
import { Download, Loader2, Upload } from 'lucide-react';
import { apiClient } from '../../utils/apiClient';
import { getPlanLabel } from '../../utils/helpers';
import { uiConfirm } from '../../store/useDialogStore';
import SheetDialog from './SheetDialog';

/**
 * Bring a gym's existing members over from a spreadsheet.
 * 1. Pick a CSV or Excel file (read in the browser).
 * 2. Say which column is which (guessed from the headings; one field per column).
 * 3. Check: the server validates every row without saving and returns the amount each member
 *    will be recorded as having paid, so the owner sees what will count in revenue.
 * 4. Import the ready rows. Nobody is messaged.
 */

const FIELDS: { key: string; label: string; aliases: string[] }[] = [
  { key: 'name', label: 'Name', aliases: ['name', 'full name', 'member name', 'member'] },
  { key: 'phone', label: 'Phone', aliases: ['phone', 'mobile', 'phone number', 'mobile number', 'contact', 'whatsapp'] },
  { key: 'email', label: 'Email', aliases: ['email', 'e-mail', 'email address', 'mail'] },
  { key: 'plan', label: 'Plan', aliases: ['plan', 'membership', 'package', 'duration'] },
  { key: 'startDate', label: 'Start date', aliases: ['start date', 'start', 'from', 'plan start', 'renewal date'] },
  { key: 'endDate', label: 'End date', aliases: ['end date', 'end', 'expiry', 'expiry date', 'valid till', 'to'] },
  { key: 'joinDate', label: 'Join date', aliases: ['join date', 'joining date', 'joined', 'date of joining', 'doj'] },
  { key: 'amount', label: 'Amount paid', aliases: ['amount', 'fee', 'fees', 'paid', 'price', 'amount paid'] },
  { key: 'paymentMethod', label: 'Paid by', aliases: ['payment method', 'payment mode', 'mode', 'method'] },
  { key: 'paymentStatus', label: 'Paid or not', aliases: ['payment status', 'paid status', 'payment'] },
  { key: 'gender', label: 'Gender', aliases: ['gender', 'sex'] },
  { key: 'address', label: 'Address', aliases: ['address', 'city', 'area'] },
];

const TEMPLATE =
  'name,phone,email,plan,startDate,endDate,joinDate,amount,paymentMethod,paymentStatus,gender,address\n' +
  'Sample Member,9876543210,,3month,15/03/2026,,01/01/2025,2100,cash,confirmed,Male,\n';

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 2000;

/** RFC-4180-ish CSV parser: quotes, escaped quotes, commas/newlines inside quotes, BOM. */
type Line = { cells: string[]; line: number };
const parseCsv = (text: string): Line[] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.map((cells, i) => ({ cells, line: i + 1 })).filter((r) => r.cells.some((v) => v.trim() !== ''));
};

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Read the first sheet cell by cell. Dates become DD/MM/YYYY (what the server reads) from the
 * cell's own number, never from Excel's display text, which is often US order like 3/5/26.
 * Plain numbers are written in full, so a 12-digit phone isn't 9.19877E+11.
 */
const readSheet = async (buffer: ArrayBuffer): Promise<Line[]> => {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(buffer, { type: 'array', cellNF: true, cellDates: false });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  if (!sheet || !sheet['!ref']) return [];
  const range = XLSX.utils.decode_range(sheet['!ref']);
  const out: Line[] = [];
  for (let r = range.s.r; r <= range.e.r; r++) {
    const cells: string[] = [];
    for (let c = range.s.c; c <= range.e.c; c++) {
      const cell = sheet[XLSX.utils.encode_cell({ r, c })];
      let v = '';
      if (cell) {
        if (cell.t === 'n' && cell.z && XLSX.SSF.is_date(String(cell.z))) {
          const d = XLSX.SSF.parse_date_code(Number(cell.v));
          v = d ? `${pad(d.d)}/${pad(d.m)}/${d.y}` : '';
        } else if (cell.t === 'd' && cell.v instanceof Date) {
          v = `${pad(cell.v.getDate())}/${pad(cell.v.getMonth() + 1)}/${cell.v.getFullYear()}`;
        } else if (cell.t === 'n') {
          v = Number.isInteger(cell.v) ? BigInt(cell.v as number).toString() : String(cell.v);
        } else {
          v = String(cell.v ?? cell.w ?? '');
        }
      }
      cells.push(v.trim());
    }
    if (cells.some((x) => x !== '')) out.push({ cells, line: r + 1 });
  }
  return out;
};

/** file.arrayBuffer() with a FileReader fallback */
const readBuffer = (file: File): Promise<ArrayBuffer> => (typeof file.arrayBuffer === 'function'
  ? file.arrayBuffer()
  : new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result as ArrayBuffer); r.onerror = () => reject(r.error); r.readAsArrayBuffer(file); }));

/** Spreadsheet-safe cell: a leading = + - @ would run as a formula when the file is opened */
const csvCell = (v: string) => {
  const safe = /^[=+\-@\t\r]/.test(v) && !/^[+-]?\d[\d,.\s]*$/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

const IMPORT_PART = 100; // saved in parts so a large file never runs into the server's time limit

const norm = (h: string) => h.toLowerCase().replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim();
const guessField = (header: string) => {
  const h = norm(header);
  const f = FIELDS.find((x) => x.aliases.includes(h) || norm(x.key) === h || norm(x.label) === h);
  return f ? f.key : '';
};
/** Guess every column, keeping only the first column for each field */
const guessAll = (headers: string[]) => {
  const used = new Set<string>();
  return headers.map((h) => { const k = guessField(h); if (!k || used.has(k)) return ''; used.add(k); return k; });
};

const rupees = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const day = (iso?: string) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }).format(d) : '';
};
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** File.text() with a FileReader fallback for older browsers */
const readText = (file: File): Promise<string> => (typeof file.text === 'function'
  ? file.text()
  : new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result || '')); r.onerror = () => reject(r.error); r.readAsText(file); }));

const saveCsv = (name: string, text: string) => {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

interface Result {
  row: number; name: string; status: 'ok' | 'error'; errors?: string[];
  plan?: string; startDate?: string; endDate?: string; amount?: number; amountFromPlan?: boolean; paymentStatus?: string;
}
interface Summary { total: number; valid: number; failed: number; created: number }
interface Props { open: boolean; onClose: () => void; onImported: () => void }

const LINK = 'font-semibold text-brand-700 underline decoration-brand-500/30 decoration-1 underline-offset-4 hover:decoration-brand-500';

const ImportMembersModal: React.FC<Props> = ({ open, onClose, onImported }) => {
  const uid = useId();
  const [fileName, setFileName] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [data, setData] = useState<string[][]>([]);
  const [lines, setLines] = useState<number[]>([]);
  const [mapping, setMapping] = useState<string[]>([]);
  const [busy, setBusy] = useState<'' | 'read' | 'check' | 'import'>('');
  const [summary, setSummary] = useState<Summary | null>(null);
  const [results, setResults] = useState<Result[]>([]);
  const [done, setDone] = useState(false);
  const [fileError, setFileError] = useState('');
  const [error, setError] = useState('');
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const mapHeading = useRef<HTMLHeadingElement>(null);
  const checkBtn = useRef<HTMLButtonElement>(null);
  const gen = useRef(0); // bumped whenever the file or columns change; replies for an older one are dropped

  if (!open) return null;

  const clearCheck = () => { gen.current++; setSummary(null); setResults([]); setError(''); };
  const reset = () => {
    setFileName(''); setHeaders([]); setData([]); setLines([]); setMapping([]); setDone(false); setFileError(''); clearCheck();
  };

  const requestClose = async () => {
    if (busy === 'import') return; // never leave halfway through saving
    if (fileName && !done) {
      const ok = await uiConfirm({ title: 'Stop importing?', message: 'The file and your column choices will be cleared. Nothing has been imported.', confirmLabel: 'Stop', cancelLabel: 'Keep going' });
      if (!ok) return;
    }
    reset();
    onClose();
  };

  const onFile = async (file?: File) => {
    if (!file) return;
    setFileError('');
    if (!/\.(csv|xlsx|xls)$/i.test(file.name)) { setFileError('Pick a CSV, .xlsx or .xls file.'); if (fileInput.current) fileInput.current.value = ''; return; }
    if (file.size > MAX_BYTES) { setFileError('That file is larger than 5 MB. Split it into smaller files.'); if (fileInput.current) fileInput.current.value = ''; return; }
    setBusy('read');
    const mine = ++gen.current;
    try {
      const rows = /\.xlsx?$/i.test(file.name) ? await readSheet(await readBuffer(file)) : parseCsv(await readText(file));
      if (mine !== gen.current) return; // closed or replaced meanwhile
      if (rows.length < 2) { setFileError('The file needs a heading row and at least one member below it.'); return; }
      if (rows.length - 1 > MAX_ROWS) { setFileError(`At most ${MAX_ROWS} members per import. Split the file and import each part.`); return; }
      reset();
      setFileName(file.name);
      setHeaders(rows[0].cells);
      setMapping(guessAll(rows[0].cells));
      setData(rows.slice(1).map((r) => r.cells));
      setLines(rows.slice(1).map((r) => r.line));
      requestAnimationFrame(() => mapHeading.current?.focus());
    } catch {
      setFileError('That file couldn’t be read. Save it as CSV or .xlsx and try again.');
    } finally {
      setBusy('');
      if (fileInput.current) fileInput.current.value = ''; // the same file can be picked again
    }
  };

  const setColumn = (i: number, key: string) => {
    if (busy === 'import') return;
    clearCheck();
    // One field per column: choosing a field another column had clears that column
    setMapping((m) => m.map((v, j) => (j === i ? key : key && v === key ? '' : v)));
  };

  const missing = [
    !mapping.includes('name') && 'Name',
    !mapping.includes('plan') && 'Plan',
    !mapping.includes('phone') && !mapping.includes('email') && 'Phone or Email',
  ].filter(Boolean) as string[];

  const buildRows = () => data.map((r) => {
    const o: Record<string, string> = {};
    mapping.forEach((key, i) => { if (key) o[key] = (r[i] ?? '').trim(); });
    return o;
  });

  const post = async (rows: Record<string, string>[], dryRun: boolean, rowOffset: number) => {
    const res = await apiClient('/api/users/bulk-import', { method: 'POST', body: JSON.stringify({ rows, dryRun, rowOffset }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.status !== 'success') throw new Error(body.message || 'That didn’t work. Try again.');
    return body as { summary: Summary; results: Result[] };
  };

  const check = async () => {
    if (busy || missing.length) return;
    const mine = ++gen.current;
    setBusy('check'); setError('');
    try {
      const body = await post(buildRows(), true, 0);
      if (mine !== gen.current) return;
      setSummary(body.summary); setResults(body.results || []);
      requestAnimationFrame(() => resultHeading.current?.focus());
    } catch (e) {
      if (mine === gen.current) setError((e as Error).message);
    } finally {
      if (mine === gen.current) setBusy('');
    }
  };

  const runImport = async () => {
    if (busy) return;
    setBusy('import'); setError('');
    const rows = buildRows();
    const all: Result[] = [];
    let created = 0;
    try {
      for (let at = 0; at < rows.length; at += IMPORT_PART) {
        const body = await post(rows.slice(at, at + IMPORT_PART), false, at);
        all.push(...(body.results || []));
        created += body.summary?.created || 0;
      }
      const failed = all.filter((r) => r.status === 'error').length;
      setSummary({ total: rows.length, valid: rows.length - failed, failed, created });
      setResults(all);
      setDone(true);
    } catch (e) {
      // Part of the file may already be saved: say how much, so checking again shows the rest
      const msg = (e as Error).message;
      setError(created ? `Imported ${plural(created, 'member', 'members')}, then this happened: ${msg} Check the rows again to import the rest; members already imported will show as already existing.` : msg);
      clearCheck();
    } finally {
      setBusy('');
      if (created) onImported();
      requestAnimationFrame(() => (resultHeading.current || checkBtn.current)?.focus());
    }
  };

  const ready = results.filter((r) => r.status === 'ok');
  const problems = results.filter((r) => r.status === 'error');
  const received = ready.filter((r) => r.paymentStatus === 'confirmed').reduce((s, r) => s + (r.amount || 0), 0);
  const guessed = ready.filter((r) => r.amountFromPlan && r.paymentStatus === 'confirmed').length;
  const lineOf = (row: number) => lines[row - 1] ?? row + 1;

  const downloadProblems = () => {
    const bad = new Map(problems.map((r) => [r.row, (r.errors || []).join('; ')]));
    const out = [['row', ...headers, 'problem'].map(csvCell).join(',')];
    data.forEach((r, i) => { if (bad.has(i + 1)) out.push([String(lineOf(i + 1)), ...r, bad.get(i + 1) || ''].map(csvCell).join(',')); });
    saveCsv('members-with-problems.csv', `\uFEFF${out.join('\r\n')}`);
  };

  const footer = (
    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      <button type="button" onClick={requestClose} aria-disabled={busy === 'import'} className="btn-outline min-h-11 px-4 aria-disabled:opacity-60">{done ? 'Close' : 'Cancel'}</button>
      {fileName && !done && (summary && summary.valid > 0 ? (
        <button type="button" onClick={runImport} aria-disabled={Boolean(busy)} className="btn-primary inline-flex min-h-11 items-center justify-center gap-2 px-5 aria-disabled:opacity-60">
          {busy === 'import' && <span className="btn-spinner" aria-hidden="true" />}
          Import {plural(summary.valid, 'member', 'members')}
        </button>
      ) : (
        <button ref={checkBtn} type="button" onClick={check} aria-disabled={Boolean(busy) || missing.length > 0} className="btn-primary inline-flex min-h-11 items-center justify-center gap-2 px-5 aria-disabled:opacity-60">
          {busy === 'check' && <span className="btn-spinner" aria-hidden="true" />}
          Check the rows
        </button>
      ))}
    </div>
  );

  return (
    <SheetDialog
      wide
      title="Import members"
      subtitle={fileName ? `${plural(data.length, 'member', 'members')} in ${fileName}` : 'From a CSV or Excel file. Nobody is messaged.'}
      onRequestClose={requestClose}
      footer={footer}
    >
      <div className="space-y-5 text-[14px]">
        {!fileName && (
          <>
            <ol className="grid gap-2 sm:grid-cols-3" aria-label="How it works">
              {['Choose your file', 'Match its columns', 'Check, then import'].map((t, i) => (
                <li key={t} className="flex items-center gap-2.5 rounded-[12px] border border-slate-200 bg-white px-3 py-2.5 text-[13.5px] font-medium text-slate-800">
                  <span aria-hidden="true" className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-slate-100 text-[12px] font-semibold text-slate-600">{i + 1}</span>{t}
                </li>
              ))}
            </ol>
            <p className="max-w-xl text-slate-700">
              Each row is one member. They need a name, a plan, and a phone or email. Dates can be written day first, like 15/03/2026;
              with no start date, today is used, and with no end date it’s worked out from the plan. Nothing is saved until you’ve checked the rows.
            </p>
            <label className="flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-[14px] border-2 border-dashed border-slate-300 bg-slate-50/70 p-6 text-center transition-colors hover:border-brand-500 hover:bg-brand-500/5 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-600">
              <span aria-hidden="true" className="grid h-11 w-11 place-items-center rounded-full bg-white text-brand-700 shadow-sm ring-1 ring-slate-200">{busy === 'read' ? <Loader2 className="h-5 w-5 animate-spin" /> : <Upload className="h-5 w-5" />}</span>
              <span className="font-semibold text-slate-900">{busy === 'read' ? 'Reading the file…' : 'Choose a file'}</span>
              <span className="text-[13px] text-slate-500">CSV, .xlsx or .xls, up to {MAX_ROWS} members</span>
              <input ref={fileInput} type="file" className="sr-only"
                accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                onChange={(e) => onFile(e.target.files?.[0])} />
            </label>
            {fileError && <p role="alert" className="desk-note is-bad text-slate-800">{fileError}</p>}
            <button type="button" onClick={() => saveCsv('members-template.csv', TEMPLATE)} className={`inline-flex min-h-11 items-center gap-1.5 text-[13.5px] ${LINK}`}>
              <Download size={14} aria-hidden="true" /> Download a sample file
            </button>
          </>
        )}

        {fileName && !done && (
          <section className="space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 id={`${uid}-map`} ref={mapHeading} tabIndex={-1} className="text-[16px] font-semibold text-slate-900 outline-none">Match your columns</h3>
              <button type="button" onClick={reset} className={`inline-flex min-h-11 items-center text-[13.5px] ${LINK}`}>Choose another file</button>
            </div>
            <div className="overflow-x-auto rounded-[12px] border border-slate-200">
              <table aria-labelledby={`${uid}-map`} className="desk-table">
                <thead>
                  <tr>
                    <th scope="col">Your column</th>
                    <th scope="col" className="hidden sm:table-cell">First row</th>
                    <th scope="col">Use as</th>
                  </tr>
                </thead>
                <tbody>
                  {headers.map((h, i) => {
                    const head = h.trim() || `Column ${i + 1}`;
                    return (
                      <tr key={i}>
                        <th scope="row" className="max-w-[10rem] truncate px-4 py-2 text-left font-semibold text-slate-900" title={head}>
                          {head}
                          <span className="block truncate text-[12px] font-normal text-slate-500 sm:hidden">{data[0]?.[i] || '—'}</span>
                        </th>
                        <td className="hidden max-w-[12rem] truncate text-[13px] text-slate-600 sm:table-cell">{data[0]?.[i] || '—'}</td>
                        <td className="!py-1.5">
                          <select value={mapping[i] || ''} aria-label={`Use column “${head}” as`} onChange={(e) => setColumn(i, e.target.value)}
                            className="input-field h-11 w-full min-w-[9rem] px-2.5 text-base sm:text-[14px]">
                            <option value="">Don’t import</option>
                            {FIELDS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {missing.length > 0 && <p className="desk-note is-warn text-slate-800">Set a column for: {missing.join(', ')}.</p>}
          </section>
        )}

        {error && <p role="alert" className="desk-note is-bad text-slate-800">{error}</p>}

        {summary && (
          <section className="space-y-3">
            <h3 ref={resultHeading} tabIndex={-1} className={`desk-note ${done ? 'is-ok' : summary.failed ? 'is-warn' : 'is-ok'} text-[15px] font-semibold text-slate-900 outline-none`}>
              {done
                ? `Imported ${plural(summary.created, 'member', 'members')}.${summary.failed ? ` ${plural(summary.failed, 'row was', 'rows were')} skipped.` : ''}`
                : `${plural(summary.valid, 'member is', 'members are')} ready to import.${summary.failed ? ` ${plural(summary.failed, 'row has', 'rows have')} problems and will be skipped.` : ''}`}
            </h3>

            {!done && ready.length > 0 && (
              <>
                <p className="max-w-xl text-slate-700">
                  {rupees(received)} will be counted as received, on each member’s start date.
                  {guessed > 0 && ` ${plural(guessed, 'row has', 'rows have')} no amount in the file, so the plan price is used.`}
                </p>
                <div className="max-h-72 overflow-auto rounded-[12px] border border-slate-200">
                  <table className="desk-table text-[13.5px]">
                    <caption className="sr-only">Members to import</caption>
                    <thead>
                      <tr>
                        <th scope="col">Member</th>
                        <th scope="col" className="hidden sm:table-cell">Plan</th>
                        <th scope="col">Dates</th>
                        <th scope="col" className="num">Paid</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ready.slice(0, 200).map((r) => (
                        <tr key={r.row}>
                          <td className="font-semibold text-slate-900">{r.name}<span className="block text-[12px] text-slate-500 sm:hidden">{r.plan ? getPlanLabel(r.plan) : ''}</span></td>
                          <td className="hidden text-slate-600 sm:table-cell">{r.plan ? getPlanLabel(r.plan) : ''}</td>
                          <td className="tabular-nums text-slate-600">{day(r.startDate)}<span className="block">to {day(r.endDate)}</span></td>
                          <td className="num">
                            {r.paymentStatus === 'confirmed'
                              ? <><span className="font-semibold text-slate-900">{rupees(r.amount || 0)}</span>{r.amountFromPlan && <span className="block text-[12px] text-slate-500">plan price</span>}</>
                              : <span className="chip chip-warn">Not paid</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {ready.length > 200 && <p className="text-[13px] text-slate-500">Showing the first 200 of {ready.length}.</p>}
              </>
            )}

            {problems.length > 0 && (
              <div className="space-y-1">
                <p className="font-semibold text-slate-900">{done ? 'Skipped' : 'Will be skipped'}</p>
                <ul className="max-h-48 divide-y divide-slate-100 overflow-y-auto rounded-[12px] border border-rose-200 bg-rose-50/40 text-slate-700 [&>li]:px-4 [&>li]:py-2">
                  {problems.slice(0, 100).map((r) => (
                    <li key={r.row}>
                      <span className="font-semibold text-slate-900">Row {lineOf(r.row)}</span>{r.name ? ` (${r.name})` : ''}: {(r.errors || []).join(', ')}
                    </li>
                  ))}
                </ul>
                <button type="button" onClick={downloadProblems} className={`inline-flex min-h-11 items-center gap-1.5 text-[13.5px] ${LINK}`}>
                  <Download size={14} aria-hidden="true" /> Download these rows to fix them
                </button>
              </div>
            )}
          </section>
        )}
      </div>
    </SheetDialog>
  );
};

export default ImportMembersModal;
