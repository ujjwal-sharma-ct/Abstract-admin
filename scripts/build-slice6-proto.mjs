// Build each portal's slice6-proto.js (run from the abstract admin folder: `node scripts/build-slice6-proto.mjs`).
//
// 1. The money world is worked out here, once, from the priced weeks slices 4 and 5 already hold: this folder's
//    slice3-proto.js, slice5-proto.js and slice4-proto.js run in a sandbox and every invoice line, backing-report row and
//    self-bill line is summed from their days' cost lines (slice 6 TSD §3.3.1 rule 2, §3.3.2 rule 4, §3.3.3 rule 1), so a
//    figure on a money page is the figure the timesheet pages show.
// 2. The world is projected per party (the party column sets of TSD §3.3.1–§3.3.8): the client's copy holds no pay figure,
//    margin, source, run, warning or exclusion reason; the agency's copy holds TechForce's self-bills alone, no charge figure,
//    no margin, no invoice number. What a party may not read is not in its file (slice 4's rule).
// 3. scripts/slice6-proto.src.js is filtered by its `//#if <portal>` fences (as build-slice5-proto.mjs does) and the
//    projected seed is written in at its `//#seed` line. Every copy is syntax-checked.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const PORTALS = { abstract: root, client: resolve(root, '../client'), agency: resolve(root, '../agency login') };

// ---------- 1. run slices 3–5 in a sandbox (slice 5 mode, the seed) ----------
const store = { 's1-mode': 's5' };
const noop = () => {};
const doc = { addEventListener: noop, querySelectorAll: () => [], querySelector: () => null, getElementById: () => null, readyState: 'complete',
  createElement: () => ({ style: {}, setAttribute: noop, appendChild: noop }), head: { appendChild: noop },
  body: { appendChild: noop, hasAttribute: () => false, getAttribute: () => '', setAttribute: noop }, dispatchEvent: noop, documentElement: { setAttribute: noop } };
const ctx = { console, document: doc, location: { search: '', href: '' }, URLSearchParams, CustomEvent: function () {}, setTimeout, Date,
  localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } } };
ctx.window = ctx;
vm.createContext(ctx);
for (const f of ['slice3-proto.js', 'slice5-proto.js', 'slice4-proto.js']) vm.runInContext(readFileSync(join(root, f), 'utf8'), ctx, { filename: f });
const { S4 } = ctx;

// ---------- money in pence ----------
const P = s => (s == null ? null : Math.round(parseFloat(s) * 100));
const M = p => (p == null ? null : (p < 0 ? '-' : '') + (Math.abs(p) / 100).toFixed(2));
const sum = (a, f) => a.reduce((t, x) => t + (f ? f(x) : x), 0);
const vat = p => Math.round(p * 0.2);   // vat.standard_rate_pct 20.00 on the issue date; rounding.money_mode half-up

// ---------- reference data ----------
const TOP = { 'Midlands': 'CC-MID', 'Northern': 'CC-NTH', 'London Gateway': 'CC-LGW-03' };   // CM-006 cost centres, as slice 2's structure names them
const TOP_ID = { 'Midlands': 'mid', 'Northern': 'nth', 'London Gateway': 'lgw' };
const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const we = ws => { const d = new Date(addDays(ws, 6) + 'T12:00:00Z'); return 'w/e ' + d.getUTCDate() + ' ' + MN[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); };

// ---------- the source lines of a week (InvoiceSourceLine, TSD §3.3.7) ----------
const DAY_COST = {};   // a day's DayCostFact, for the build's checks of the backing rows
function sourceLines(tsId) {
  const t = S4.timesheet(tsId), out = [];
  t.days.forEach(d => {
    if (!d.lines || !d.lines.length) return;
    DAY_COST[tsId + '|' + d.date] = d.cost;
    const dayHours = sum(d.lines, l => P(l.hours));
    // only the statutory elements are the day's to share out by hours (TSD §3.3.3 rule 1, R4-B-1): a line's client cost,
    // agency cost and gross pay are its own, so its margins are worked out from them (below), never apportioned
    let left = { employerNi: P(d.cost.employerNi), wtrAccrual: P(d.cost.wtrAccrual), pension: P(d.cost.pension), apprenticeshipLevy: P(d.cost.apprenticeshipLevy) };
    d.lines.forEach((l, i) => {
      const last = i === d.lines.length - 1, share = {};
      for (const k of Object.keys(left)) {
        if (left[k] == null) { share[k] = null; continue; }
        const whole = P(d.cost[k]), v = last ? left[k] : Math.round(whole * P(l.hours) / dayHours);
        share[k] = v; left[k] -= v;
      }
      const path = t.orgNodePath || [];
      out.push({
        lineId: tsId + '-' + d.date + '-' + i, timesheetId: tsId, bookingId: t.bookingId, bookingReference: t.bookingReference,
        candidateName: t.candidateName, orgNodeId: t.orgNodeId, orgNodeName: t.orgNodeName, top: path[0] || t.orgNodeName,
        source: t.source, agencyId: t.agencyId || null, supplyingParty: t.source === 'Agency-sourced' ? t.agencyName : 'Abstract',
        agencyOrgNodeName: t.agencyId ? 'Leeds branch' : null,
        date: d.date, weekStart: t.weekStart, lineKind: l.kind === 'absence' ? 'absence' : 'worked', costBearer: l.kind === 'absence' ? (d.costBearer || 'Client') : null,
        role: d.effectiveJobRoleTitle, shift: d.shiftName, hourType: l.kind === 'absence' ? 'absence' : l.hourType, hours: P(l.hours),
        chargeRate: P(l.chargeRate), clientCost: P(l.clientCost), agencyPayRate: P(l.agencyPayRate), agencyCost: P(l.agencyCost),
        workerPayRate: P(l.workerPayRate), workerGrossPay: P(l.workerGrossPay), share
      });
    });
  });
  return out;
}

// ---------- invoices (ClientInvoice, TSD §3.3.1) ----------
function groupLines(src, prior) {
  const by = new Map();
  src.forEach(s => {
    const k = [s.bookingId, s.weekStart, s.role, s.shift, s.hourType, s.chargeRate].join('|');
    if (!by.has(k)) by.set(k, { id: 'il-' + s.lineId, bookingId: s.bookingId, bookingReference: s.bookingReference, candidateName: s.candidateName, weekStart: s.weekStart,
      priorPeriod: !!prior, weekWorkedLabel: prior ? we(s.weekStart) : null, jobRoleWorkedTitle: s.role, shiftName: s.shift, hourType: s.hourType,
      hours: 0, chargeRate: s.chargeRate, lineTotal: 0, source: s.source, agencyId: s.agencyId, supplyingParty: s.supplyingParty, sourceLineIds: [], top: s.top });
    const L = by.get(k); L.hours += s.hours; L.lineTotal += s.clientCost; L.sourceLineIds.push(s.lineId);
  });
  return [...by.values()];
}
function sections(lines) {
  const by = new Map();
  lines.forEach(l => { if (!by.has(l.top)) by.set(l.top, []); by.get(l.top).push(l); });
  return [...by.entries()].map(([top, ls]) => ({ orgNodeId: TOP_ID[top], orgNodeName: top, orgNodePath: ['Acme Logistics', top], costCentreReference: TOP[top] || null,
    lines: ls.map(({ top, ...x }) => x), netTotal: sum(ls, l => l.lineTotal) }));
}
const ROWS = {};   // backing-report rows per invoice
function invoice(o) {
  const cur = o.weeks.flatMap(sourceLines).filter(s => s.clientCost != null), pri = (o.prior || []).flatMap(sourceLines);
  const onInv = s => s.lineKind === 'worked' || s.costBearer === 'Client';
  const secs = sections(groupLines(cur.filter(onInv), false)), prs = sections(groupLines(pri.filter(onInv), true));
  const net = sum(secs, s => s.netTotal) + sum(prs, s => s.netTotal);
  ROWS[o.id] = cur.concat(pri).map(s => {
    const abs = s.source === 'Abstract-sourced', stat = (s.share.employerNi || 0) + (s.share.wtrAccrual || 0) + (s.share.pension || 0) + (s.share.apprenticeshipLevy || 0);
    return { id: 'br-' + s.lineId, clientInvoiceId: o.id, periodEnd: o.periodEnd, agencySelfBillId: s.agencyId ? o.agencySelfBillId || null : null,
      bookingId: s.bookingId, bookingReference: s.bookingReference, candidateName: s.candidateName, source: s.source, supplyingParty: s.supplyingParty,
      agencyId: s.agencyId, agencyOrgNodeName: s.agencyOrgNodeName, orgNodeName: s.orgNodeName, costCentreReference: TOP[s.top] || null,
      date: s.date, weekStart: s.weekStart, priorPeriod: pri.indexOf(s) >= 0, jobRoleWorkedTitle: s.role, shiftName: s.shift, hourType: s.hourType,
      lineKind: s.lineKind, costBearer: s.costBearer, hours: s.hours, chargeRate: s.chargeRate, clientCost: s.clientCost,
      agencyPayRate: s.agencyPayRate, agencyCost: s.agencyCost, workerPayRate: s.workerPayRate, workerGrossPay: s.workerGrossPay,
      employerNi: s.share.employerNi, wtrAccrual: s.share.wtrAccrual, pension: s.share.pension, apprenticeshipLevy: s.share.apprenticeshipLevy,
      // margin = clientCost − cost: TS-098 on an Abstract-sourced row (client cost − gross pay − its statutory share), TS-097 on an
      // Agency-sourced one (client cost − agency cost); agencyNetMargin = agency cost − gross pay − its statutory share (R4-B-1)
      cost: abs ? s.workerGrossPay + stat : s.agencyCost,
      margin: abs ? s.clientCost - (s.workerGrossPay + stat) : s.clientCost - s.agencyCost,
      agencyNetMargin: abs || s.workerGrossPay == null ? null : s.agencyCost - s.workerGrossPay - stat, onInvoice: onInv(s), sourceLineId: s.lineId };
  });
  const v = vat(net);
  return Object.assign({ id: o.id, invoiceNumber: o.number, clientId: 'acme', clientName: 'Acme Logistics', orgNodeId: 'acme-root', orgNodeName: 'Acme Logistics',
    cadence: 'weekly', periodStart: o.periodStart, periodEnd: o.periodEnd, issueDate: o.issueDate, dueDate: addDays(o.issueDate, 7),
    netTotal: net, vatTreatment: 'standard', vatRate: '20.00', vatTotal: v, grossTotal: net + v, poReference: o.po || null, warnings: o.po ? [] : ['po_reference_missing'],
    lineCount: sum(secs, s => s.lines.length) + sum(prs, s => s.lines.length), exclusionCount: (o.exclusions || []).length, priorPeriodLineCount: sum(prs, s => s.lines.length),
    documentId: 'doc-' + o.id, documentState: 'ready', runId: o.runId, sentAt: null, paidAt: null, paidOn: null, paymentReference: null, dispute: null, creditedAt: null,
    eventVersion: 1, createdAt: o.issueDate + 'T14:00:30', updatedAt: o.issueDate + 'T14:00:30',
    sections: secs, priorPeriods: prs, exclusions: o.exclusions || [], notes: [], selfBillIds: o.agencySelfBillId ? [o.agencySelfBillId] : [] }, o.extra || {});
}
const ex = (tsId, reasonClass, reasonDetail, billedOn) => { const t = S4.timesheet(tsId); return { bookingId: t.bookingId, bookingReference: t.bookingReference, candidateName: t.candidateName, weekStart: t.weekStart, note: 'Held — under dispute', reasonClass, reasonDetail, billedOn: billedOn || null }; };

const INVOICES = [
  invoice({ id: 'inv-39', number: 'ACM-00039', periodStart: '2026-09-14', periodEnd: '2026-09-20', issueDate: '2026-09-23', runId: 'run-0923', weeks: ['ts-101', 'ts-102', 'ts-103'], po: null,
    extra: { status: 'Paid', sentAt: '2026-09-24T09:15:00', paidAt: '2026-10-06T10:20:00', paidOn: '2026-10-05', paymentReference: 'BACS ACME 0510', eventVersion: 3, updatedAt: '2026-10-06T10:20:00' } }),
  invoice({ id: 'inv-40', number: 'ACM-00040', periodStart: '2026-09-21', periodEnd: '2026-09-27', issueDate: '2026-09-30', runId: 'run-0930', weeks: ['ts-111', 'ts-112'], po: 'PO-4471',
    exclusions: [ex('ts-113', 'awaiting_approval', 'Submitted 30 Sep at 08:15, after its deadline, and not yet approved when the run started at 14:00', 'inv-41')],
    extra: { status: 'Disputed', sentAt: '2026-10-01T09:00:00', dispute: { reason: 'Nadia Hussain’s 1.50 hours of overtime on Wednesday 23 September were not authorised by our shift manager.', by: 'u-rachel', byName: 'Rachel Green', at: '2026-10-08T16:20:00', party: 'client' }, eventVersion: 3, updatedAt: '2026-10-08T16:20:00' } }),
  invoice({ id: 'inv-41', number: 'ACM-00041', periodStart: '2026-09-28', periodEnd: '2026-10-04', issueDate: '2026-10-07', runId: 'run-1007', weeks: ['ts-121', 'ts-123', 'ts-s5-1'], prior: ['ts-113'], po: 'PO-4471', agencySelfBillId: 'sb-7',
    exclusions: [ex('ts-122', 'awaiting_approval', 'Draft: not submitted by its deadline (Tue 6 Oct, 12:00)'), ex('ts-124', 'awaiting_approval', 'Submitted 5 Oct at 16:20; waiting for Acme’s approval'), ex('ts-125', 'awaiting_approval', 'Submitted 5 Oct at 16:24; waiting for Acme’s approval')],
    extra: { status: 'Generated' } })
];
const INV = Object.fromEntries(INVOICES.map(i => [i.id, i]));

// ---------- adjustments (TimesheetAdjustment, TSD §3.3.8) ----------
const ADJUSTMENTS = [
  { adjustmentId: 'adj-1', timesheetId: 'ts-101', bookingId: 'b2207', date: '2026-09-17', dates: ['2026-09-17'], bookingReference: 'BK-2207', candidateName: 'George Hall',
    clientId: 'acme', agencyId: null, bookingSource: 'Abstract-sourced', weekStart: '2026-09-14',
    reason: 'The site’s gate log shows George left at 12:00 on Thursday 17 September.', createdAt: '2026-10-02T10:40:00', createdBy: 'u-sarah', createdByName: 'Sarah Mitchell',
    origin: 'abstract_adjustment', chargeDeltaTotal: -4020, payDeltaTotal: null, workerPayDeltaTotal: -2560, marginDeltaTotal: -677, noteId: 'cn-3', noteNumber: 'ACM-CN-00003', agencySelfBillId: null,
    days: [{ date: '2026-09-17', before: { dayStatus: 'Worked', hours: '8.00', shiftName: 'Morning', absencePay: null, effectiveJobRoleTitle: 'Warehouse Operative' },
      after: { dayStatus: 'Worked', hours: '6.00', shiftName: 'Morning', absencePay: null, effectiveJobRoleTitle: 'Warehouse Operative' }, chargeDelta: -4020, payDelta: null, workerPayDelta: -2560 }] },
  { adjustmentId: 'adj-2', timesheetId: 'ts-s5-1', bookingId: 'b2210', date: '2026-10-02', dates: ['2026-10-02'], bookingReference: 'BK-2210', candidateName: 'Kofi Mensah',
    clientId: 'acme', agencyId: 'techforce', bookingSource: 'Agency-sourced', weekStart: '2026-09-28',
    reason: 'Kofi left an hour early on Friday 2 October; the site’s gate log shows 21:00.', createdAt: '2026-10-08T15:25:00', createdBy: 'u-sarah', createdByName: 'Sarah Mitchell',
    origin: 'abstract_adjustment', chargeDeltaTotal: -2250, payDeltaTotal: -1590, workerPayDeltaTotal: null, marginDeltaTotal: -660, noteId: 'cn-4', noteNumber: 'ACM-CN-00004', agencySelfBillId: 'sb-7',
    days: [{ date: '2026-10-02', before: { dayStatus: 'Worked', hours: '8.00', shiftName: 'Afternoon', absencePay: null, effectiveJobRoleTitle: 'Forklift Driver (Reach)' },
      after: { dayStatus: 'Worked', hours: '7.00', shiftName: 'Afternoon', absencePay: null, effectiveJobRoleTitle: 'Forklift Driver (Reach)' }, chargeDelta: -2250, payDelta: -1590, workerPayDelta: null }] }
];

// ---------- credit/debit notes (CreditDebitNote, TSD §3.3.4) ----------
function note(o) {
  const lines = o.adj.map(id => { const a = ADJUSTMENTS.find(x => x.adjustmentId === id), inv = INVOICES.find(i => i.sections.concat(i.priorPeriods).some(s => s.lines.some(l => l.bookingId === a.bookingId && l.weekStart === a.weekStart)));
    return a.days.map(d => ({ adjustmentId: a.adjustmentId, bookingId: a.bookingId, bookingReference: a.bookingReference, candidateName: a.candidateName, weekStart: a.weekStart, weekWorkedLabel: we(a.weekStart),
      date: d.date, jobRoleWorkedTitle: d.after.effectiveJobRoleTitle, shiftName: d.after.shiftName, delta: d.chargeDelta, reason: a.reason, originalInvoiceId: inv.id, originalInvoiceNumber: inv.invoiceNumber })); }).flat();
  const net = sum(lines, l => l.delta), v = -vat(-net);
  const n = Object.assign({ id: o.id, noteNumber: o.number, kind: net > 0 ? 'debit' : 'credit', clientId: 'acme', clientName: 'Acme Logistics', orgNodeId: 'acme-root', orgNodeName: 'Acme Logistics',
    issueDate: o.issueDate, status: 'Generated', netTotal: net, vatTreatment: 'standard', vatRate: '20.00', vatTotal: v, grossTotal: net + v,
    invoiceIds: [...new Set(lines.map(l => l.originalInvoiceId))], invoiceNumbers: [...new Set(lines.map(l => l.originalInvoiceNumber))], lineCount: lines.length,
    documentId: 'doc-' + o.id, documentState: 'ready', runId: o.runId, sentAt: null, eventVersion: 1, createdAt: o.issueDate + 'T14:00:40', updatedAt: o.issueDate + 'T14:00:40', lines }, o.extra || {});
  // ClientInvoice.notes: the entry carries the issue date and the gross a client's notes table prints (R4-G-7)
  n.invoiceIds.forEach(id => INV[id].notes.push({ id: n.id, noteNumber: n.noteNumber, kind: n.kind, issueDate: n.issueDate, netTotal: n.netTotal, grossTotal: n.grossTotal, status: n.status }));
  return n;
}
const NOTES = [
  note({ id: 'cn-3', number: 'ACM-CN-00003', issueDate: '2026-10-07', runId: 'run-1007', adj: ['adj-1'], extra: { status: 'Sent', sentAt: '2026-10-08T09:10:00', eventVersion: 2, updatedAt: '2026-10-08T09:10:00' } }),
  note({ id: 'cn-4', number: 'ACM-CN-00004', issueDate: '2026-10-09', runId: 'run-1009', adj: ['adj-2'], extra: { documentId: null, documentState: 'failed', documentError: 'The renderer timed out on each of its three attempts (9 Oct 2026, 11:06, 11:08 and 11:12).' } })
];
INV['inv-39'].notes.forEach(n => { n.status = 'Sent'; });

// ---------- the self-bill (AgencySelfBill, TSD §3.3.2) ----------
const kofi = ROWS['inv-41'].filter(r => r.agencyId === 'techforce');
const sbLines = kofi.map(r => ({ id: 'sl-' + r.sourceLineId, bookingId: r.bookingId, bookingReference: r.bookingReference, candidateId: 'ac-kofi', candidateName: r.candidateName, clientName: 'Acme Logistics',
  date: r.date, weekStart: r.weekStart, jobRoleWorkedId: 'jr-fd', jobRoleWorkedTitle: r.jobRoleWorkedTitle, shiftId: 'sh-pm', shiftName: r.shiftName, hourType: r.hourType, hours: r.hours,
  payRate: r.agencyPayRate, lineTotal: r.agencyCost, clientInvoiceId: 'inv-41', sourceLineIds: [r.sourceLineId] }));
const sbAdj = [{ adjustmentId: 'adj-2', bookingReference: 'BK-2210', candidateName: 'Kofi Mensah', date: '2026-10-02', weekWorkedLabel: we('2026-09-28'), payDelta: -1590, reason: ADJUSTMENTS[1].reason, settledOn: null }];
const sbNet = sum(sbLines, l => l.lineTotal) + sum(sbAdj, a => a.payDelta);
const SELF_BILLS = [{ id: 'sb-7', selfBillNumber: 'TFR-00007', agencyId: 'techforce', agencyName: 'TechForce Recruitment', periodStart: '2026-09-28', periodEnd: '2026-10-04',
  issueDate: '2026-10-09', dueDate: '2026-11-08', status: 'Sent', netTotal: sbNet, vatTreatment: 'standard', vatRate: '20.00', vatTotal: vat(sbNet), grossTotal: sbNet + vat(sbNet),
  lineCount: sbLines.length, adjustmentLineCount: sbAdj.length, branchCount: 1, documentId: 'doc-sb-7', documentState: 'ready', runId: 'run-1009', clientInvoiceIds: ['inv-41'],
  sentAt: '2026-10-09T15:30:00', acknowledgedAt: null, acknowledgedBy: null, acknowledgedByName: null, paidAt: null, paidOn: null, paymentReference: null,
  eventVersion: 2, createdAt: '2026-10-09T11:05:40', updatedAt: '2026-10-09T15:30:00',
  sections: [{ agencyOrgNodeId: 'tf-leeds', agencyOrgNodeName: 'Leeds branch', lines: sbLines, netTotal: sum(sbLines, l => l.lineTotal) }], adjustments: sbAdj }];

// ---------- backing reports (BackingReport, TSD §3.3.3) ----------
const BACKING = Object.fromEntries(INVOICES.map(i => {
  const rows = ROWS[i.id], ag = rows.filter(r => r.agencyId), ab = rows.filter(r => !r.agencyId), sbs = SELF_BILLS.filter(s => i.selfBillIds.indexOf(s.id) >= 0);
  const on = rows.filter(r => r.onInvoice);
  return [i.id, { clientInvoiceId: i.id, invoiceNumber: i.invoiceNumber, clientName: i.clientName, periodStart: i.periodStart, periodEnd: i.periodEnd, rows,
    totals: { invoiceNet: i.netTotal, agencySourcedClientCost: sum(ag, r => r.clientCost), agencySourcedAgencyCost: sum(ag, r => r.agencyCost), abstractSourcedClientCost: sum(ab, r => r.clientCost),
      abstractSourcedWorkerCost: sum(ab, r => r.cost), abstractMargin: sum(rows, r => r.margin), agencyNetMargin: sum(ag, r => r.agencyNetMargin), selfBillNet: sum(sbs, s => s.netTotal) },
    match: { invoiceLinesEqualRows: sum(on, r => r.clientCost) === i.netTotal, selfBillsCoverAgencyRows: ag.every(r => r.agencySelfBillId), unmatchedRowCount: ag.filter(r => !r.agencySelfBillId).length },
    selfBills: sbs.map(s => ({ id: s.id, selfBillNumber: s.selfBillNumber, agencyName: s.agencyName, status: s.status, netTotal: s.netTotal })), exportDocuments: [] }];
}));

// the backing rows' figures, checked before anything is written (R4-B-1): each row's margin is its client cost less its cost,
// and a day's rows sum to the day's DayCostFact (client cost, gross pay, the statutory elements, both margins)
for (const [id, rows] of Object.entries(ROWS)) {
  const byDay = new Map();
  rows.forEach(r => {
    if (r.clientCost - r.cost !== r.margin) throw new Error(`${id} ${r.id}: client cost − cost ≠ margin`);
    const k = r.sourceLineId.replace(/-\d+$/, '').replace(/-(\d{4}-\d{2}-\d{2})$/, '|$1');
    if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(r);
  });
  for (const [k, rs] of byDay) {
    const c = DAY_COST[k], abs = rs[0].source === 'Abstract-sourced', st = r => r.employerNi + r.wtrAccrual + r.pension + r.apprenticeshipLevy;
    const want = { clientCost: P(c.clientCost), workerGrossPay: P(c.workerGrossPay), stat: P(c.employerNi) + P(c.wtrAccrual) + P(c.pension) + P(c.apprenticeshipLevy), margin: P(c.abstractMargin), agencyNetMargin: abs ? null : P(c.agencyNetMargin) };
    const got = { clientCost: sum(rs, r => r.clientCost), workerGrossPay: sum(rs, r => r.workerGrossPay), stat: sum(rs, st), margin: sum(rs, r => r.margin), agencyNetMargin: abs ? null : sum(rs, r => r.agencyNetMargin) };
    for (const f of Object.keys(want)) if (want[f] !== got[f]) throw new Error(`${id} ${k}: the rows' ${f} ${got[f]} ≠ the day's ${want[f]}`);
  }
}

// ---------- runs (InvoiceRun, TSD §3.3.6) ----------
// InvoiceRunClient.noteIds: one note per grouping node (TSD §3.3.6 at 13b3f7b; R3-B-4)
const cl = (clientId, clientName, outcome, periodEnd, extra) => Object.assign({ clientId, clientName, outcome, periodEnd, clientInvoiceIds: [], noteIds: [], excludedWeeks: 0, error: null, startedAt: null, completedAt: null }, extra || {});
const sbr = (agencyId, agencyName, outcome, extra) => Object.assign({ agencyId, agencyName, outcome, agencySelfBillId: null, excludedWeeks: 0, error: null }, extra || {});
function run(id, day, o) {
  const at = t => day + 'T' + t;
  o.clients.forEach((c, i) => { c.startedAt = at('14:00:0' + (2 + i)); c.completedAt = c.outcome === 'skipped_not_active' ? c.startedAt : at('14:00:' + (12 + i * 6)); });
  const n = k => o.clients.filter(c => c.outcome === k).length;
  return { id, trigger: o.trigger || 'scheduled', requestedBy: o.by ? 'u-sarah' : null, requestedByName: o.by || null, runDate: day, periodEnd: o.periodEnd || null, clientScope: o.scope || null,
    startedAt: at(o.start || '14:00:01'), completedAt: at(o.end || '14:00:44'), outcome: o.clients.some(c => c.outcome === 'failed') ? 'completed_with_failures' : 'completed',
    counts: { clients: o.clients.length, issued: n('issued'), nothingDue: n('nothing_due'), nothingBillable: n('nothing_billable'), skipped: n('skipped_not_active'), failed: n('failed'),
      excludedWeeks: sum(o.clients, c => c.excludedWeeks), selfBillsIssued: o.selfBills.filter(s => s.outcome === 'issued').length, selfBillsHeld: o.selfBills.filter(s => s.outcome === 'held_agreement').length,
      notes: sum(o.clients, c => c.noteIds.length) },
    deadlineAt: addDays(day, 0) + 'T' + (o.deadline || '15:00:01'), overdueNotifiedAt: null, clients: o.clients, selfBills: o.selfBills };
}
const AG = () => [sbr('techforce', 'TechForce Recruitment', 'nothing_due'), sbr('nexus', 'Nexus Talent', 'nothing_due'), sbr('calder', 'Calder Recruitment', 'nothing_due')];
const RUNS = [
  run('run-1009', '2026-10-09', { trigger: 'manual', by: 'Sarah Mitchell', scope: 'acme', periodEnd: '2026-10-04', start: '11:05:02', end: '11:05:49', deadline: '12:05:02',
    clients: [cl('acme', 'Acme Logistics', 'nothing_due', '2026-10-04', { noteIds: ['cn-4'] })],
    selfBills: [sbr('techforce', 'TechForce Recruitment', 'issued', { agencySelfBillId: 'sb-7' }), sbr('nexus', 'Nexus Talent', 'nothing_due'), sbr('calder', 'Calder Recruitment', 'nothing_due')] }),
  run('run-1007', '2026-10-07', { clients: [cl('acme', 'Acme Logistics', 'issued', '2026-10-04', { clientInvoiceIds: ['inv-41'], excludedWeeks: 3, noteIds: ['cn-3'] }), cl('northgate', 'Northgate Foods', 'nothing_billable', '2026-10-04'), cl('pennine', 'Pennine Distribution', 'skipped_not_active', null)],
    selfBills: [sbr('techforce', 'TechForce Recruitment', 'held_agreement', { error: 'The self-billing agreement ended on 6 Oct 2026; no signed agreement on file for the run date.' }), sbr('nexus', 'Nexus Talent', 'nothing_due'), sbr('calder', 'Calder Recruitment', 'nothing_due')] }),
  run('run-0930', '2026-09-30', { clients: [cl('acme', 'Acme Logistics', 'issued', '2026-09-27', { clientInvoiceIds: ['inv-40'], excludedWeeks: 1 }), cl('northgate', 'Northgate Foods', 'failed', '2026-09-27', { error: 'SERVICE_UNAVAILABLE — the database did not answer within 30 s; Northgate’s work was rolled back and the next run picks it up.' }), cl('pennine', 'Pennine Distribution', 'skipped_not_active', null)],
    selfBills: AG() }),
  run('run-0923', '2026-09-23', { clients: [cl('acme', 'Acme Logistics', 'issued', '2026-09-20', { clientInvoiceIds: ['inv-39'] }), cl('northgate', 'Northgate Foods', 'nothing_billable', '2026-09-20'), cl('pennine', 'Pennine Distribution', 'skipped_not_active', null)],
    selfBills: AG() })
];
const NEXT = { nextRunAt: '2026-10-14T14:00:00', runTime: '14:00', runDay: 'Wednesday', pendingPricingDays: 2,
  clients: [
    { clientId: 'acme', clientName: 'Acme Logistics', cadence: 'weekly', periodEnd: '2026-10-11', weeksDue: 9, heldWeeks: [
      { bookingId: 'b2202', bookingReference: 'BK-2202', candidateName: 'Tasha Williams', weekStart: '2026-10-05', status: 'Draft', reasons: [{ conditionId: 'pending_manual_pricing', label: 'Waiting for manual pricing: Thu 8 Oct, Fri 9 Oct' }] },
      { bookingId: 'b2202', bookingReference: 'BK-2202', candidateName: 'Tasha Williams', weekStart: '2026-09-28', status: 'Draft', reasons: [{ conditionId: 'invoice_excluded', label: 'Excluded from the invoice of 4 Oct: awaiting approval' }] },
      { bookingId: 'b2207', bookingReference: 'BK-2207', candidateName: 'George Hall', weekStart: '2026-09-28', status: 'Submitted', reasons: [{ conditionId: 'invoice_excluded', label: 'Excluded from the invoice of 4 Oct: awaiting approval' }] },
      { bookingId: 'b2208', bookingReference: 'BK-2208', candidateName: 'Nadia Hussain', weekStart: '2026-09-28', status: 'Submitted', reasons: [{ conditionId: 'invoice_excluded', label: 'Excluded from the invoice of 4 Oct: awaiting approval' }] }] },
    { clientId: 'northgate', clientName: 'Northgate Foods', cadence: 'weekly', periodEnd: '2026-10-11', weeksDue: 0, heldWeeks: [] }] };

// ---------- the organisations' slice 6 settings (§3.1.6, §3.3.5) ----------
const ORGS = {
  acme: { kind: 'client', prefix: 'ACM', sequences: [{ scheme: 'invoice', prefix: 'ACM', next: 42, updatedAt: '2026-10-07T14:00:30' }, { scheme: 'credit_debit_note', prefix: 'ACM', next: 5, updatedAt: '2026-10-09T11:05:40' }],
    vatTreatment: 'standard', paymentTermsDays: 7, cadence: 'weekly', grouping: 'organisation', poRequired: true, delivery: 'manual',
    poByUnit: [{ orgNodeId: 'acme-root', name: 'Acme Logistics', path: 'Organisation', po: 'PO-4471', inherited: false }, { orgNodeId: 'mid', name: 'Midlands', path: 'Acme Logistics', po: 'PO-4471', inherited: true },
      { orgNodeId: 'nth', name: 'Northern', path: 'Acme Logistics', po: 'PO-4471', inherited: true }, { orgNodeId: 'lgw', name: 'London Gateway', path: 'Acme Logistics', po: 'PO-5120', inherited: false }] },
  techforce: { kind: 'agency', prefix: 'TFR', sequences: [{ scheme: 'self_bill', prefix: 'TFR', next: 8, updatedAt: '2026-10-09T11:05:40' }], vatTreatment: 'standard', paymentTermsDays: 30,
    agreement: { inDate: true, signedOn: '2026-10-08', validFrom: '2026-10-08', validTo: '2027-10-07', previousEndedOn: '2026-10-06' } },
  nexus: { kind: 'agency', prefix: 'NXT', sequences: [{ scheme: 'self_bill', prefix: 'NXT', next: 1, updatedAt: '2026-10-01T09:00:00' }], vatTreatment: 'reverse_charge', paymentTermsDays: 14,
    agreement: { inDate: false, signedOn: '2025-09-01', validFrom: '2025-09-01', validTo: '2026-08-31', previousEndedOn: null } }
};

// ---------- 2. projections ----------
const omit = (o, ks) => { const r = {}; for (const k of Object.keys(o)) if (ks.indexOf(k) < 0) r[k] = o[k]; return r; };
const deep = x => JSON.parse(JSON.stringify(x));
function forAbstract() { return { invoices: INVOICES, notes: NOTES, selfBills: SELF_BILLS, backing: BACKING, runs: RUNS, next: NEXT, adjustments: ADJUSTMENTS, orgs: ORGS }; }
function forClient() {
  // InvoiceLine as a client reads it: supplyingParty (DV-011), never the agency's id or the source (R4-P-14)
  const lineC = l => omit(l, ['source', 'sourceLineIds', 'agencyId']);
  const secC = s => Object.assign(omit(s, ['lines']), { lines: s.lines.map(lineC) });
  const invoices = INVOICES.map(i => Object.assign(omit(i, ['warnings', 'runId', 'selfBillIds', 'sections', 'priorPeriods', 'exclusions']), {
    sections: i.sections.map(secC), priorPeriods: i.priorPeriods.map(secC), exclusions: i.exclusions.map(e => omit(e, ['reasonDetail', 'billedOn'])),
    dispute: i.dispute ? Object.assign({}, i.dispute, { byName: i.dispute.party === 'abstract' ? 'Abstract' : i.dispute.byName }) : null }));
  const notes = NOTES.map(n => Object.assign(omit(n, ['runId', 'lines', 'documentError']), { lines: n.lines.map(l => omit(l, ['adjustmentId'])) }));
  const adjustments = ADJUSTMENTS.map(a => Object.assign(omit(a, ['agencyId', 'bookingSource', 'createdBy', 'createdByName', 'payDeltaTotal', 'workerPayDeltaTotal', 'marginDeltaTotal', 'agencySelfBillId', 'days']),
    { days: a.days.map(d => omit(d, ['payDelta', 'workerPayDelta'])) }));
  const o = ORGS.acme;
  return { invoices, notes, adjustments, org: { prefix: o.prefix, vatTreatment: o.vatTreatment, paymentTermsDays: o.paymentTermsDays } };
}
function forAgency() {
  const selfBills = SELF_BILLS.filter(s => s.agencyId === 'techforce').map(s => Object.assign(omit(s, ['runId', 'clientInvoiceIds', 'sections']),
    { sections: s.sections.map(x => Object.assign(omit(x, ['lines']), { lines: x.lines.map(l => omit(l, ['clientInvoiceId', 'sourceLineIds'])) })) }));
  const adjustments = ADJUSTMENTS.filter(a => a.agencyId === 'techforce').map(a => Object.assign(omit(a, ['clientId', 'bookingSource', 'createdBy', 'createdByName', 'chargeDeltaTotal', 'workerPayDeltaTotal', 'marginDeltaTotal', 'noteId', 'noteNumber', 'days']),
    { days: a.days.map(d => omit(d, ['chargeDelta', 'workerPayDelta'])) }));
  // the self-billed marker on a booking-week and on its pay statement (TSD §3.3.11, 6.7)
  const weeks = [{ bookingId: 'b2210', weekStart: '2026-09-28', agencySelfBillId: 'sb-7', selfBillNumber: 'TFR-00007' }];
  const o = ORGS.techforce;
  return { selfBills, adjustments, weeks, org: { prefix: o.prefix, vatTreatment: o.vatTreatment, paymentTermsDays: o.paymentTermsDays, agreement: o.agreement } };
}
const SEEDS = { abstract: forAbstract(), client: forClient(), agency: forAgency() };

// party isolation, checked before anything is written
const words = { client: ['agencyId', 'agencyCost', 'agencyPayRate', 'payRate', 'payDelta', 'workerPay', 'margin', 'Margin', 'Agency-sourced', 'Abstract-sourced', 'reasonDetail', 'runId', 'warnings', 'TFR-'],
  agency: ['chargeRate', 'clientCost', 'chargeDelta', 'margin', 'Margin', 'ACM-', 'invoiceNumber', 'reasonDetail', 'runId', 'workerPay', 'Agency-sourced', 'Abstract-sourced'] };
for (const [p, ws] of Object.entries(words)) { const j = JSON.stringify(SEEDS[p]); ws.forEach(w => { if (j.indexOf(w) >= 0) throw new Error(`the ${p} seed carries "${w}"`); }); }

// ---------- 3. write the copies ----------
const src = readFileSync(join(here, 'slice6-proto.src.js'), 'utf8').replace(/\r\n/g, '\n');
const FENCE = /^\s*\/\/#if\s+([a-z ]+?)\s*$/, END = /^\s*\/\/#endif\s*$/;
for (const [portal, dir] of Object.entries(PORTALS)) {
  const out = []; let keep = true, open = null, n = 0;
  for (const line of src.split('\n')) {
    n++;
    const m = FENCE.exec(line);
    if (m) {
      if (open) throw new Error(`line ${n}: //#if inside the //#if of line ${open}`);
      const names = m[1].split(/\s+/); names.forEach(p => { if (!PORTALS[p]) throw new Error(`line ${n}: unknown portal "${p}"`); });
      open = n; keep = names.includes(portal); continue;
    }
    if (END.test(line)) { if (!open) throw new Error(`line ${n}: //#endif with no //#if`); open = null; keep = true; continue; }
    if (!keep) continue;
    if (/^\s*\/\/#seed\s*$/.test(line)) { out.push('  var SEED = ' + JSON.stringify(SEEDS[portal]) + ';'); continue; }
    out.push(line);
  }
  if (open) throw new Error(`the //#if of line ${open} is not closed`);
  const text = out.join('\n').replace(/^ \* SOURCE:/m, ` * BUILT for the ${portal} portal — do not edit; edit the source and rebuild.\n * SOURCE:`);
  const file = join(dir, 'slice6-proto.js');
  writeFileSync(file, text.replace(/\n/g, '\r\n'));
  execFileSync(process.execPath, ['--check', file]);
  console.log(`${portal}: ${file} (${out.length} lines)`);
}
console.log('ACM-00041', M(INV['inv-41'].netTotal), M(INV['inv-41'].vatTotal), M(INV['inv-41'].grossTotal), '| TFR-00007', M(SELF_BILLS[0].netTotal), M(SELF_BILLS[0].grossTotal),
  '| rows', ROWS['inv-41'].length, '| margin', M(BACKING['inv-41'].totals.abstractMargin), '| match', JSON.stringify(BACKING['inv-41'].match));
