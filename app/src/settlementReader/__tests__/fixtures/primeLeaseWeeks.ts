// A second Prime owner-operator on Prime's LEASE program (stage 5a, owner
// 2026-12-06): TRUCK PAYMENT (NP), tire fund, excess mileage accrual, and
// one week with a paid driver (WAGE EXPENSE). Five real weeks, printed
// back into the reader's shape (ContentReading), the same way as
// printedReading.ts. No name, address, unit number or bank data: the unit
// and driver are blank on purpose. Not a test file.
//
// WHAT IS REAL (owner's transcription of the printed PDFs, every identity
// ties to the cent):
//   - 26/06/26, 26/07/17, 26/10/23: TOTAL REV, TOTAL REIMBURSED, TOTAL
//     DEDUCTIONS FROM TRUCK, TOTAL WAGE EXPENSE and SUBTOTAL PRIOR WAGE D
//     (06/26), GROSS AMOUNT DUE UNIT, EXCESS MILE/TIRE AMOUNT, NET AMOUNT
//     DUE UNIT, interest, the deposit; 06/26 recap deductions 6,621.73-
//     and net charges 6,363.20-.
//   - 26/01/30, 26/02/13: GROSS AMOUNT DUE UNIT, EXCESS MILE/TIRE AMOUNT,
//     NET AMOUNT DUE UNIT (all real) and the deposit (read by OCR; verify
//     in the app). The interest is the OCR deposit minus the net due.
//
// WHAT IS SYNTHETIC (never asserted as a real figure):
//   - 01/30 and 02/13: the split of GROSS AMOUNT DUE into TOTAL REV and
//     TOTAL DEDUCTIONS FROM TRUCK (REV = gross due + 1,000.00, deductions
//     1,000.00, no reimbursement). Only their sum is real.
//   - every week: one settlement line per section, equal to its printed
//     section total (the line lists were not transcribed).
//   - the Statement of Income and Expense: only 10/23 is built in full, from
//     its real totals (TOTAL REVENUE 4,766.27, TOTAL OPERATING EXPENSES
//     3,828.87-, TOTAL STATEMENT = TOTAL CASH FLOW 937.40) and its real
//     lines ACCRUAL & REIMB FOR TIRE EXP 90.37-, ACCRUAL EXCESS MILEAGE
//     16.35, ACCRUAL PERFORMANCE BOND 35.00-, INTEREST INCOME FROM DEPOSIT
//     4.78. The rest of its expenses is ONE synthetic TRACTOR FUEL line
//     (3,724.63-) and its revenue ONE REVENUE FROM PRIME INC. line. The
//     block of ACCRUAL EXCESS MILEAGE (OTHER INCOME AND EXPENSE) is assumed.
//     The other four weeks carry only the interest row the deposit chain
//     reads (their statement was not transcribed).
import type { ContentReading, ReadSettlementLine, ReadSummaryRow } from '../../schema';
import { printed, printDateOf, statementRows, yymmdd, type PrintedLine } from './printedReading';

const r2 = (n: number) => Math.round(n * 100) / 100;

export type LeaseWeek = {
  weekEnding: string;
  revenue: number;
  reimbursed: number;
  deductions: number;
  wages: number;
  grossDue: number;
  // EXCESS MILE/TIRE AMOUNT, signed as printed (74.02- = −74.02).
  excessMileTire: number;
  netDue: number;
  interest: number;
  deposit: number;
  // True when TOTAL REV / TOTAL DEDUCTIONS are a synthetic split.
  syntheticSplit: boolean;
};

export const LEASE_WEEKS: LeaseWeek[] = [
  { weekEnding: '2026-01-30', revenue: 2139.53, reimbursed: 0, deductions: 1000, wages: 0, grossDue: 1139.53, excessMileTire: -74.58, netDue: 1064.95, interest: 0.11, deposit: 1065.06, syntheticSplit: true },
  { weekEnding: '2026-02-13', revenue: 2559.23, reimbursed: 0, deductions: 1000, wages: 0, grossDue: 1559.23, excessMileTire: -55.96, netDue: 1503.27, interest: 0.29, deposit: 1503.56, syntheticSplit: true },
  { weekEnding: '2026-06-26', revenue: 17442.57, reimbursed: 258.53, deductions: 5347.56, wages: 1274.17, grossDue: 11079.37, excessMileTire: -193.86, netDue: 10885.51, interest: 2.17, deposit: 10887.68, syntheticSplit: false },
  { weekEnding: '2026-07-17', revenue: 1793.38, reimbursed: 266.03, deductions: 1994.11, wages: 0, grossDue: 65.3, excessMileTire: -30.76, netDue: 34.54, interest: 2.53, deposit: 37.07, syntheticSplit: false },
  { weekEnding: '2026-10-23', revenue: 4766.27, reimbursed: 264.41, deductions: 4024.04, wages: 0, grossDue: 1006.64, excessMileTire: -74.02, netDue: 932.62, interest: 4.78, deposit: 937.4, syntheticSplit: false },
];
export const leaseWeek = (iso: string) => LEASE_WEEKS.find((w) => w.weekEnding === iso)!;

// 10/23's statement lines (see the header: real lines + one synthetic fuel
// line and one revenue line).
export const LINES_1023: PrintedLine[] = [
  { section: 'revenue', label: 'REVENUE FROM PRIME INC.', amount: 4766.27 },
  { section: 'fuel_oil_tax', label: 'TRACTOR FUEL', amount: -3724.63 },
  { section: 'tires', label: 'ACCRUAL & REIMB FOR TIRE EXP', amount: -90.37 },
  { section: 'other', label: 'ACCRUAL PERFORMANCE BOND', amount: -35.0 },
  { section: 'other', label: 'ACCRUAL EXCESS MILEAGE', amount: 16.35 },
  { section: 'other', label: 'INTEREST INCOME FROM DEPOSIT', amount: 4.78 },
];

export type LeaseOptions = {
  // The two printed places of EXCESS MILE/TIRE AMOUNT, as read (text as
  // printed); undefined = the real figure, null = not read.
  accounts?: string | null;
  recap?: string | null;
  // The accounts-page label as read (a label our rule does not know).
  accountsLabel?: string;
  carrier?: string;
};

export function leaseReading(w: LeaseWeek, opts: LeaseOptions = {}): ContentReading {
  const xs = printed(w.excessMileTire);
  const accounts = opts.accounts === undefined ? xs : opts.accounts;
  const recap = opts.recap === undefined ? xs : opts.recap;
  const summary: ReadSummaryRow[] = [
    { page: 1, label: 'TOTAL REV', amount: printed(w.revenue) },
    ...(w.reimbursed !== 0 ? [{ page: 1, label: 'TOTAL REIMBURSED', amount: printed(w.reimbursed) }] : []),
    { page: 2, label: 'TOTAL DEDUCTIONS FROM TRUCK', amount: printed(w.deductions) },
  ];
  if (w.wages !== 0) {
    summary.push({ page: 2, label: 'SUBTOTAL PRIOR WAGE D', amount: printed(r2(w.revenue + w.reimbursed - w.deductions)) });
    summary.push({ page: 2, label: 'TOTAL WAGE EXPENSE', amount: printed(w.wages) });
  }
  summary.push({ page: 3, label: 'GROSS AMOUNT DUE UNIT', amount: printed(w.grossDue) });
  if (accounts != null) summary.push({ page: 3, label: opts.accountsLabel ?? 'EXCESS MILE/TIRE AMOUNT', amount: accounts });
  summary.push({ page: 3, label: 'NET AMOUNT DUE UNIT', amount: printed(w.netDue) });
  summary.push({ page: 4, label: 'TOTAL DEDUCTIONS FROM SETTLEMENTS', amount: printed(-r2(w.deductions + w.wages)) });
  summary.push({ page: 4, label: 'NET CHARGES FROM SETTLEMENTS', amount: printed(-r2(w.deductions + w.wages - w.reimbursed)) });
  if (recap != null) summary.push({ page: 4, label: 'NET XS MI/TIRE/MI INC', amount: recap });
  summary.push({ page: 4, label: 'INTEREST ON DEPOSIT', amount: printed(w.interest) });
  summary.push({ page: 4, label: 'DIRECT DEPOSIT', amount: printed(w.deposit) });

  const settlementLines: ReadSettlementLine[] = [
    { page: 1, section: 'revenue', code: 'RV', description: 'TRIP REVENUE', reference: '5000001', amount: printed(w.revenue), direction: 'credit' },
    ...(w.reimbursed !== 0 ? [{ page: 1, section: 'reimbursement' as const, code: 'UF', description: 'FUEL TAX REIMB', reference: '', amount: printed(w.reimbursed), direction: 'credit' as const }] : []),
    { page: 2, section: 'deduction', code: 'NP', description: 'TRUCK PAYMENT', reference: '', amount: printed(w.deductions), direction: 'charge' },
    ...(w.wages !== 0 ? [{ page: 2, section: 'wage' as const, code: 'WD', description: 'WAGES PAID FOR', reference: '', amount: printed(w.wages), direction: 'charge' as const }] : []),
  ];

  const full = w.weekEnding === '2026-10-23';
  const rows = full
    ? statementRows({ lines: LINES_1023, totals: { revenue: 4766.27 }, miles: 2582, cashFlow: true, balanceForward: null, settlementToOperator: w.deposit })
    : [{ page: 5, label: 'INTEREST INCOME FROM DEPOSIT', weeks: printed(w.interest), ytd: '', ltd: '' }];

  const iso = w.weekEnding;
  return {
    docType: 'settlement',
    carrier: opts.carrier ?? 'PRIME INC.',
    unit: '',
    driverName: '',
    settlementDateRaw: yymmdd(iso),
    printDateRaw: printDateOf(iso),
    settlementLines,
    summary,
    loads: [],
    milesLines: [],
    fuelPurchases: [],
    accounts: [],
    statement: { printed: true, weekEndingRaw: yymmdd(iso), rows },
  };
}

// ---- 26/01/16: the first week (stage 5b R1 + R2) -------------------------
// Real (owner, verified from the page images 2026-12-06): every amount
// below, the blank statement revenue labels, no CASH FLOW section, WEEKS IN
// SERVICE 1, the balance-sheet rows. Assumed (not transcribed): the
// settlement line CODES, the recap row LABELS (e.g. "TOTAL REVENUE FROM
// SETTLEMENTS"), the label of the warranty repair credit, and the revenue
// labels' exact names (their values are blank).
export type Options0116 = {
  // The model also copied the blank TOTAL REVENUE row (the reader drops it).
  blankTotalRevenueRow?: boolean;
  recapRevenueLabel?: string;
  // Text overrides, by summary label / statement label.
  summary?: Record<string, string | null>;
  statement?: Record<string, string | null>;
  statementWeekEndingRaw?: string;
  extraRevenueLine?: string;
};

export function reading0116(opts: Options0116 = {}): ContentReading {
  const sum = (label: string, amount: string, page: number): ReadSummaryRow[] => {
    const v = opts.summary && label in opts.summary ? opts.summary[label] : amount;
    return v == null ? [] : [{ page, label, amount: v }];
  };
  const recapRevenue = opts.recapRevenueLabel ?? 'TOTAL REVENUE FROM SETTLEMENTS';
  const summary: ReadSummaryRow[] = [
    ...sum('TOTAL REV', 'NO ENTRY FOR THIS RUN', 1),
    ...sum('TOTAL REIMBURSED', '2,579.72', 1),
    ...sum('TOTAL DEDUCTIONS FROM TRUCK', '2,987.83', 2),
    ...sum('GROSS AMOUNT DUE UNIT', '408.11-', 3),
    ...sum('EXCESS MILE/TIRE AMOUNT', '.00', 3),
    ...sum('NET AMOUNT DUE UNIT', '408.11-', 3),
    ...sum(recapRevenue, '.00', 3),
    ...sum('TOTAL REIMBURSEMENTS FROM SETTLEMENTS', '2,579.72', 3),
    ...sum('TOTAL DEDUCTIONS FROM SETTLEMENTS', '2,987.83-', 3),
    ...sum('NET CHARGES FROM SETTLEMENTS', '408.11-', 3),
    ...sum('NET XS MI/TIRE/MI INC', '.00', 3),
    ...sum('SETTLEMENT GROSS DUE TO/FROM OWNER', '408.11-', 3),
  ];
  const line = (page: number, section: ReadSettlementLine['section'], code: string, description: string, amount: string, direction: ReadSettlementLine['direction']): ReadSettlementLine => ({ page, section, code, description, reference: '', amount, direction });
  const settlementLines: ReadSettlementLine[] = [
    ...(opts.extraRevenueLine ? [line(1, 'revenue', 'RV', 'TRIP REVENUE', opts.extraRevenueLine, 'credit')] : []),
    line(1, 'reimbursement', 'NU', 'SETUP PRIOR TIRE FUND', '1,002.67', 'credit'),
    line(1, 'reimbursement', 'WR', 'WARRANTY REIMB INVOICE', '372.28', 'credit'),
    line(1, 'reimbursement', 'WA', 'ADVANCE', '1,204.77', 'credit'),
    line(2, 'deduction', 'NU', 'SETUP PRIOR TIRE FUND', '1,002.67', 'charge'),
    line(2, 'deduction', 'CS', 'COMPANY STORE', '21.60', 'charge'),
    line(2, 'deduction', 'CS', 'COMPANY STORE', '1,204.77', 'charge'),
    line(2, 'deduction', 'CS', 'COMPANY STORE', '43.24', 'charge'),
    line(2, 'deduction', 'RO', 'SHOP INVOICE', '372.28', 'charge'),
    line(2, 'deduction', 'RO', 'SHOP INVOICE', '117.59', 'charge'),
    line(2, 'deduction', 'AS', 'ACCOUNTING SERV', '50.00', 'charge'),
    line(2, 'deduction', 'AS', 'ACCOUNTING SERV', '8.50', 'charge'),
    line(2, 'deduction', 'NQ', 'Navigation Charge', '6.50', 'charge'),
    line(2, 'deduction', 'OW', 'OWNER OCCUP ACC', '25.68', 'charge'),
    line(2, 'deduction', 'PB', 'PERFORMNCE BOND', '35.00', 'charge'),
    line(2, 'deduction', 'WA', 'ADVANCE REPAYMENT', '100.00', 'charge'),
  ];
  const row = (page: number, label: string, weeks: string, ytd = '') => {
    const v = opts.statement && label in opts.statement ? opts.statement[label] : weeks;
    return v == null ? [] : [{ page, label, weeks: v, ytd, ltd: '' }];
  };
  const rows = [
    ...row(5, 'REVENUE FROM PRIME INC.', ''),
    ...row(5, 'FUEL SURCG BILL', ''),
    ...row(5, 'MILES', ''),
    ...(opts.blankTotalRevenueRow ? row(5, 'TOTAL REVENUE', '') : []),
    ...row(5, 'WARRANTY REIMBURSEMENT', '372.28'),
    ...row(5, 'RO PARTS/REPAIR', '489.87-'),
    ...row(5, 'TOTAL EQUIPMENT REPAIR AND MAINT.', '117.59-'),
    ...row(5, 'MISCELLANEOUS', '6.50-'),
    ...row(5, 'ADVANCES', '1,104.77'),
    ...row(5, 'COMPANY STORE', '1,269.61-'),
    ...row(5, 'TOTAL MISCELLANEOUS', '171.34-'),
    ...row(5, 'TOTAL VARIABLE COSTS', '288.93-'),
    ...row(6, 'STATEMENT PREPARATION', '58.50-'),
    ...row(6, 'OPERATOR OCCUP ACC', '25.68-'),
    ...row(6, 'TOTAL FIXED COST', '84.18-'),
    ...row(6, 'ACCRUAL PERFORMANCE BOND', '35.00-'),
    ...row(6, 'TOTAL OTHER INCOME AND EXPENSE', '35.00-'),
    ...row(6, 'TOTAL OPERATING EXPENSES', '408.11-'),
    ...row(6, 'TOTAL STATEMENT OF INCOME & EXPENSE', '408.11-'),
    ...row(6, 'WEEKS IN SERVICE', '1'),
    ...row(6, 'PERF BD/EMGCY FD', '', '35.00'),
    ...row(6, 'CASH FUND FOR TIRES', '1,002.67'),
    ...row(6, 'ASSETS TRANSFERRED', '1,002.67-'),
    ...row(6, 'TOTAL ASSETS NP', '1,037.67'),
    ...row(6, 'DUE TO CARRIER', '408.11'),
  ];
  return {
    docType: 'settlement',
    carrier: 'PRIME INC.',
    unit: '',
    driverName: '',
    settlementDateRaw: '26/01/16',
    printDateRaw: '1/15/26',
    settlementLines,
    summary,
    loads: [],
    milesLines: [],
    fuelPurchases: [],
    accounts: [],
    statement: { printed: true, weekEndingRaw: opts.statementWeekEndingRaw ?? '26/01/16', rows },
  };
}

// ---- The five lease weeks with a statement (line-vs-statement cross-check,
// owner 2026-12-06) ----------------------------------------------------------
// REAL: every settlement total above; each week's ACCRUAL & REIMB FOR TIRE
// EXP (= the printed EXCESS MILE/TIRE AMOUNT: 74.58, 55.96, 193.86, 30.76,
// and 90.37 on 10/23) and 10/23's ACCRUAL EXCESS MILEAGE 16.35 (the accounts
// page SETTLEMENT row, prime-held-funds-proposal.md section 9); the interest;
// 10/23's RENT PAYMENT 1,274.78 = NP TRUCK PAYMENT 1,145.00 + AP APU RENTAL
// 75.00 + ND DEFRD FIX COSTS 24.78 + NE ACE 2 DEF PYMT 30.00, and its
// performance bond 35.00; 06/26's bond 35.00 and wage 1,274.17.
// SYNTHETIC (never asserted as a real figure): every other settlement
// deduction is ONE line (10/23: COMPANY STORE 2,714.26 stands in for the
// shop, company-store and fuel lines, which were not transcribed); the
// statement's other expenses are ONE TRACTOR FUEL line; the bond 35.00 on
// 01/30, 02/13 and 07/17; the statement revenue is one line.
// accrualRows false: the statement prints no accrual rows; their net is in
// the one TRACTOR FUEL line instead (every total stays the same).
// claims (10/23 only): the real CP CLAIMS PAYMENTS 100.00 line (an accident
// deductible in installments) and the statement's CLAIMS PAYMENT 100.00-
// (MISCELLANEOUS), both taken out of the synthetic lines (totals unchanged).
export function leaseReadingWithStatement(w: LeaseWeek, opts: { accrualRows?: boolean; claims?: boolean } = {}): ContentReading {
  const base = leaseReading(w);
  const is1023 = w.weekEnding === '2026-10-23';
  const bond = 35;
  const ded = (code: string, description: string, amount: number): ReadSettlementLine => ({ page: 2, section: 'deduction', code, description, reference: '', amount: printed(amount), direction: 'charge' });
  const rent = is1023 ? [ded('NP', 'TRUCK PAYMENT', 1145.0), ded('AP', 'APU RENTAL', 75.0), ded('ND', 'DEFRD FIX COSTS', 24.78), ded('NE', 'ACE 2 DEF PYMT', 30.0)] : [];
  const rentTotal = is1023 ? 1274.78 : 0;
  const claims = is1023 && opts.claims ? 100 : 0;
  const rest = r2(w.deductions - bond - rentTotal - claims);
  const settlementLines: ReadSettlementLine[] = [
    ...base.settlementLines.filter((l) => l.section !== 'deduction'),
    ...rent,
    ded('PB', 'PERFORMNCE BOND', bond),
    ...(claims ? [ded('CP', 'CLAIMS PAYMENTS', claims)] : []),
    is1023 ? ded('CS', 'COMPANY STORE', rest) : ded('NP', 'TRUCK PAYMENT', rest),
  ];
  // The statement's fuel line: what the settlement lines leave after the
  // fuel tax reimbursement (10/23) / the one synthetic line (other weeks).
  const fuel = r2(rest - w.reimbursed);
  const tire = is1023 ? 90.37 : -w.excessMileTire;
  const accrualNet = r2(tire - (is1023 ? 16.35 : 0));
  const lines: PrintedLine[] = [
    { section: 'revenue', label: 'REVENUE FROM PRIME INC.', amount: w.revenue },
    { section: 'fuel_oil_tax', label: 'TRACTOR FUEL', amount: -(opts.accrualRows === false ? r2(fuel + accrualNet) : fuel) },
    ...(w.wages !== 0 ? [{ section: 'misc' as const, label: 'DRIVER WAGE', amount: -w.wages }] : []),
    ...(claims ? [{ section: 'misc' as const, label: 'CLAIMS PAYMENT', amount: -claims }] : []),
    ...(opts.accrualRows === false ? [] : [{ section: 'tires' as const, label: 'ACCRUAL & REIMB FOR TIRE EXP', amount: -tire }]),
    ...(is1023 ? [{ section: 'fixed' as const, label: 'RENT PAYMENT', amount: -rentTotal }] : []),
    { section: 'other', label: 'ACCRUAL PERFORMANCE BOND', amount: -bond },
    ...(is1023 && opts.accrualRows !== false ? [{ section: 'other' as const, label: 'ACCRUAL EXCESS MILEAGE', amount: 16.35 }] : []),
    { section: 'other', label: 'INTEREST INCOME FROM DEPOSIT', amount: w.interest },
  ];
  const totalStatement = r2(lines.reduce((s, l) => s + l.amount, 0));
  const rows = statementRows({ lines, totals: { revenue: w.revenue }, miles: null, cashFlow: true, balanceForward: null, settlementToOperator: totalStatement });
  return { ...base, settlementLines, statement: { ...base.statement!, rows } };
}

// 26/10/23's OTHER INCOME AND EXPENSE block exactly as printed (owner,
// 2026-12-06): two sub-blocks, each with a sub-heading (no amount) and its
// own subtotal. `excessMileageRead`: the ACCRUAL EXCESS MILEAGE row as read
// (default the printed 16.35).
export function withRealOtherBlock(reading: ContentReading, opts: { excessMileageRead?: string } = {}): ContentReading {
  const rows = reading.statement!.rows;
  const start = rows.findIndex((r) => r.label === 'ACCRUAL PERFORMANCE BOND');
  const end = rows.findIndex((r) => r.label === 'TOTAL OTHER INCOME AND EXPENSE');
  const page = rows[start].page;
  const row = (label: string, weeks: string, ytd = '') => ({ page, label, weeks, ytd, ltd: '' });
  const block = [
    row('ACCRUAL PERFORMANCE BOND', '35.00-'),
    row('INTEREST INCOME AND EXPENSE', ''),
    row('INTEREST INCOME FROM DEPOST', '4.78'),
    row('TOTAL INTEREST INCOME AND EXPE', '4.78'),
    row('START UP & EXCESS MILEAGE COST', ''),
    row('ACCRUAL EXCESS MILEAGE', opts.excessMileageRead ?? '16.35', '477.65-'),
    row('TOTAL START UP & EXCESS MILEAG', '16.35'),
    row('TOTAL OTHER INCOME AND EXPENSE', '13.87-'),
  ];
  return { ...reading, statement: { ...reading.statement!, rows: [...rows.slice(0, start), ...block, ...rows.slice(end + 1)] } };
}
