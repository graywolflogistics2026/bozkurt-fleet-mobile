# Prime held funds: tire fund, emergency fund, excess mileage (stage 5c proposal, 2026-12-06)

DESIGN ONLY. No code, no SQL. No existing number changes from this
document. Nothing here is decided until the owner approves a D below.

The owner's understanding (to confirm against the lease contract; nothing
is hard-coded):
- A Prime LEASE (not lease-purchase). At lease end the truck is returned
  and inspected.
- Deductions are taken from the TIRE FUND and the EMERGENCY FUND, and the
  rest is paid to the operator.
- The tire fund can also pay for an emergency tire.
- Lease-purchase exists too: payments, then a balloon, then a purchase at
  a nominal price ($1 or $100: unknown, not assumed).

Evidence used:
- Five real lease weeks (fixture `app/src/settlementReader/__tests__/fixtures/primeLeaseWeeks.ts`).
- The owner's fund formulas:
  - tire accrual = 0.035 × miles;
  - excess mile balance = max(0, (average weekly miles − 2,900) × weeks ×
    0.05).
- Prime's own code sheet (`docs/CARRIER_CODES.md`):
  - NT CUR TIRE FUND "Per mile charge for current tire fund" (REFUNDABLE_FUND);
  - NU PRI TIRE FUND (REFUNDABLE_FUND);
  - NX EXCESS MILES "Applies to miles over a weekly average as determined
    by contract, lease trucks only" (EXPENSE_VARIABLE);
  - PB "$1000 (Leasors) or $1500 (Owner Operators)";
  - EF EMERGENCY FUND (REFUNDABLE_FUND);
  - IH "Interest on E-Fund, PB & tire fund".


## 1. Today's treatment (file and line)

Statement lines are classified by label in `classifyStatementLine()`
(`app/src/import/primeStatementLines.ts:181`). Profit is built from the
stored lines each time in `statementWeekOf()`
(`app/src/stats/statementRoute.ts:99`).

- ACCRUAL & REIMB FOR TIRE EXP (TIRES block):
  - Not in the label table. Only the bare label TIRES is known (`:87`,
    expense "Tires"). So it is an UNKNOWN line: expense "Misc", counted in
    profit (`:186`), and flagged `unknown_line` the first time
    (`settlementStatement.ts` `statementReviewReasons()`).
  - Shown as a counted line in the audit ledger and the bridge.
  - Proven on 10/23 in `primeExcessMileTire.test.ts`: status counted,
    contribution 90.37, category Misc.
- TOTAL TIRES: a block total, used only for the statement checks and the
  residual line (`statementRoute.ts` residual loop).
- ACCRUAL EXCESS MILEAGE: also unknown. Expense "Misc", its +16.35 is an
  offset (credit) that lowers expenses, flagged `unknown_line`. (Only
  START UP EXCESS MILEAGE COST is known, `:125`, Misc with review on
  first.)
- ACCRUAL PERFORMANCE BOND: `exclude`, reason `escrow` (`:120`). It is out
  of profit and added back in the bridge (`statementRoute.ts:125-128`,
  `addBacks`).
- INTEREST INCOME FROM DEPOSIT: `exclude`, reason `interest_income`
  (`:122`). It has its own bridge line.
- Balance sheet (CASH FUND FOR TIRES, CASH FUND FOR EXCESS MILE, PERF
  BD/EMGCY FD, TOTAL ASSETS NP):
  - These rows come after TOTAL STATEMENT, so the reader makes every one
    an info row (`app/src/settlementReader/toExtraction.ts:128-131`), kept
    in `operating.recapLines`. They are never a dollar line of any block
    and never counted.
  - Only PERF BD/EMGCY FD is read for a purpose: its YTD column becomes
    `perfBondEmergencyFundYtd` (`toExtraction.ts:149`, `:188`).
  - CASH FUND FOR TIRES, CASH FUND FOR EXCESS MILE and TOTAL ASSETS NP are
    read nowhere, stored only as info rows, and shown nowhere.
- Escrow card (Held by carrier): `readPrimeEscrow()`
  (`app/src/import/primeEscrow.ts:52`):
  - held = PERF BD/EMGCY FD YTD, else the accounts-page
    PERFORMANCE BOND/EMER FUND ending balance;
  - the accounts row is picked by `/PERF|BOND|ESCROW|EMERG|EMGCY/`
    (`toExtraction.ts:195`), so a TIRE FUND account is never taken.
  - `heldByCarrier()` (`app/src/stats/heldByCarrier.ts:57`) shows the
    newest printed balance per account.
  - Card text (en.json `heldByCarrier.note`): "Refundable money the
    carrier holds for you (performance bond, emergency fund). Not an
    expense."
  - The tire fund is not on the card today.
- 26/10/23 today (computed by the real code, test above):
  - profit 967.62 = TOTAL REVENUE 4,766.27 − expenses 3,798.65;
  - expenses = 3,724.63 other expense + 90.37 tire accrual − 16.35 excess
    mileage credit;
  - bridge: 967.62 − 35.00 bond + 4.78 interest = 937.40 deposit;
  - deposit 937.40 (read, never computed).
  - So yes, both accruals are counted in expenses today: the tire accrual
    as a cost, the excess mileage as a credit.


## 2. The 17 existing weeks

- None of the owner's 17 weeks (07-31 .. 11-20,
  `app/src/import/__tests__/fixtures/primeWeeks2026.json`) has a tire line,
  an excess mileage line, a TIRES total (TOTAL TIRES is null in all 17) or
  a fund line.
- The only accrual is ACCRUAL PERFORMANCE BOND (100.00; 50.00 on 11-13;
  none on 11-20), already excluded.
- So no option below changes any of their numbers, PROVIDED the rule is
  written by exact label (ACCRUAL & REIMB FOR TIRE EXP, ACCRUAL EXCESS
  MILEAGE) and never by block. A block-wide rule ("everything in TIRES")
  would also hit a real TIRES purchase line on any future week, so it is
  rejected.
- Goldens 07-17, 08-14, 11/06 and the 18 reader weeks: no such label
  either (checked by `primeExcessMileTire.test.ts` for the term, and by
  label search for the statement lines).


## 3. Can ACCRUAL & REIMB FOR TIRE EXP be split?

- The label says it nets two things: the weekly deposit into the tire fund
  (a charge) and money paid back out of the fund for a tire (a credit).
- On 10/23 and 06/26 the line equals exactly 0.035 × the week's miles
  (90.37 = 2,582 × 0.035; 193.86 = 5,539 × 0.035). In those weeks nothing
  was taken out of the fund.
- What prints on a week with a tire paid from the fund is NOT known: no
  such week has been seen. Two possibilities:
  - a. The tire is billed as its own expense line (UT TRACTOR TIRE / UL
    UNIT TIRE LABOR / RO PARTS/REPAIR on the settlement, TIRES or RO PARTS
    on the statement), and the fund pays it back inside ACCRUAL & REIMB.
    Removing the whole line from profit is then right: the tire stays an
    expense once, and the fund money is not income.
  - b. The fund pays the tire directly, and the only trace is a smaller
    (or positive) ACCRUAL & REIMB line. Removing the line would then HIDE
    a real tire expense.
- The balance sheet's CASH FUND FOR TIRES movement equals the line in both
  cases, so it cannot tell a. from b.
- The rate 0.035 is the owner's evidence, not a printed rule on these
  pages, and other leases differ: never hard-code it.
- Safe rule: the line is a pure fund deposit ONLY when a PRINTED figure
  proves it:
  - the accounts page prints the tire fund's "this week" deposit equal to
    the line; or
  - a printed per-mile tire rate × printed MILES equals the line;
  - and the TIRES block has no other line.
- Otherwise: "not calculated". Keep Prime's treatment for that week, flag
  it for review, and never guess the split.
- Needed: one real week with a tire purchase on this account.


## 4. Why is CASH FUND FOR EXCESS MILE an ASSET?

Likely reading (to confirm with Prime or the contract):
- Prime withholds cash each week into a fund that covers the excess
  mileage charge due at lease end.
- For the operator, cash held by Prime is an asset (his money, held).
- The expected charge is accrued as an expense: ACCRUAL EXCESS MILEAGE on
  the statement, with a weekly true-up as the average changes. On 10/23
  the balance fell from 494.00 to 477.65, so 16.35 was released.
- At lease end the fund is applied against the actual charge, and any
  rest is paid back.
- So the fund (asset) and the accrual (expense against a future liability)
  are two sides of one reserve. It is not a contradiction: the bookkeeper
  shows the cash on the balance sheet and the expected cost on the
  statement.
- Prime's code sheet calls NX EXCESS MILES an expense "for lease trucks
  only", which supports counting the accrual in profit.


## 5. Options (effect on 26/10/23; deposit 937.40 never changes)

- O1. Keep Prime's statement treatment and add a label.
  - Profit 967.62.
  - The two accrual lines get known labels (tire accrual "Tire fund
    (held by Prime)" as an expense line; excess mileage "Excess mileage
    accrual"), so the `unknown_line` flag goes away.
  - The bridge is unchanged: 967.62 − 35.00 + 4.78 = 937.40.
- O2. Tire fund and emergency fund = held by Prime; excess mileage stays
  an expense.
  - ACCRUAL & REIMB FOR TIRE EXP becomes `exclude` with a new reason
    `tire_fund`, and the bond stays `exclude` `escrow`.
  - Verified with the real code path: the tire line contributes 90.37 to
    expenses today, so removing it gives profit 967.62 + 90.37 =
    **1,057.99**.
  - Bridge: 1,057.99 − 90.37 (tire fund) − 35.00 (bond) + 4.78 (interest)
    = **937.40** deposit (unchanged).
  - Escrow card: also show the tire fund balance (CASH FUND FOR TIRES) as
    "held by Prime". Never a promised refund (lease-end deductions come
    out of it).
  - Excess mileage: unchanged, as Prime counts it.
- O3. Safer O2 (recommended).
  - O2, but the tire line leaves profit only for a week where section 3's
    printed proof holds. Otherwise that week keeps O1's treatment, with a
    visible "tire fund split not calculated" note (never a guess).
  - On 10/23: 1,057.99 only if the accounts page prints the tire fund
    deposit 90.37 (to be checked on the PDF), else 967.62 with the note.
  - Rule: a wrong number is never saved silently.


## 6. Saved and certified weeks: recomputed or re-saved?

- Recomputed, no re-save. Profit is never stored. Every screen gets it
  from `computeKpis()` / `trueProfit.ts:328`, which calls
  `statementWeekOf()` on the STORED statement lines
  (`settlements.statement.prime.lines`) and classifies each line with the
  CURRENT rules. These lines are stored even when `linesNotSaved` is true:
  that flag only drops the settlement line rows.
- A label rule change therefore moves profit at once for every saved AND
  certified week that has that line, without re-import.
- What changes for certified weeks under O2/O3:
  - profit, expenses, the bridge lines and CPM/net per mile of the weeks
    that hold ACCRUAL & REIMB FOR TIRE EXP;
  - none of the owner's 17 weeks;
  - on the brother's account, only his saved lease weeks.
- What does NOT change: the deposit (read), the certified date, and the
  stored review reasons (`statement.reviewReasons`, written at save). So
  an old `unknown_line` flag stays until a re-save or a Read again.
- If O3's proof needs a figure that is not stored today (the accounts-page
  tire fund row, or the balance sheet fund rows: recapLines are kept in the
  reading but not in `settlements.statement`), weeks saved before the
  change show "not calculated" until "Read again". A re-read always makes
  a new AI read.


## 7. Truck program in the profile (Own / Lease / Lease-purchase)

- Labels and a CPA note only. No number changes.
- Does the statement tell the programs apart?
  - NP TRUCK PAYMENT ("Lease truck payment", Prime's sheet) appears on a
    lease account.
  - NX EXCESS MILES is "lease trucks only".
  - A lease-purchase balloon or purchase line has not been seen on any
    statement here.
  - RENT PAYMENT has not been seen.
  - So the statement can suggest "lease" but cannot tell lease from
    lease-purchase.
- Recommend: an optional profile choice (null = not set, same as today),
  never inferred silently. The import may suggest "This looks like a
  Prime lease (NP TRUCK PAYMENT)" for the owner to confirm.
- The profile needs a new `profiles` column (PENDING_SQL; invariant #24
  bucket: KEPT, it is identity like `role`). Its own task.


## 8. For the CPA (not decided here)

- Lease payments (NP TRUCK PAYMENT): rent expense vs a purchase (a
  lease-purchase may be a financed purchase with depreciation).
- Tire fund: a deposit (not deductible when withheld?) vs deductible when
  spent on tires; the lease-end use for tires or repairs.
- Emergency fund / performance bond: a deposit; the lease-end deductions
  out of it (deductible repair costs?), and the refund.
- Excess mileage accrual: is it deductible when accrued weekly (as Prime's
  statement counts it), or only when fixed at lease end (all-events
  test / economic performance)? Is the weekly release income?
- Lease-end settlement: inspection charges taken from the funds, and the
  refund paid out.
- Lease-purchase: the balloon payment and the nominal-price purchase
  ($1 or $100, unknown). Basis and depreciation from that date.


## Decisions

- D1. O3 (safer O2): tire fund and emergency fund are held by Prime; the
  tire line leaves profit only with printed proof, else "not
  calculated"; excess mileage stays an expense. **Recommend: yes**, after
  D2.
- D2. First get one real lease week with a tire paid from the fund, and
  the accounts page of 10/23 (does it print a TIRE FUND account with this
  week's deposit?). **Recommend: yes, before any code.**
- D3. Until D1 ships, O1's labels only (known labels, no `unknown_line`
  flag, same numbers). **Recommend: yes**, a small commit; profit
  unchanged.
- D4. Store the accounts-page fund rows and the balance-sheet fund rows in
  `settlements.statement`, so a later rule never needs a re-read.
  **Recommend: yes**, together with D1.
- D5. The escrow card also shows the tire fund ("held by Prime", never
  "refundable"). **Recommend: yes**, with D1.
- D6. Truck program in the profile (Own / Lease / Lease-purchase), labels
  and a CPA note only, PENDING_SQL. **Recommend: later**, its own task.
- D7. SETUP PRIOR TIRE FUND (first week, 1,002.67 in and out): an opening
  fund transfer, never profit. **Recommend: confirm with D1.**


## What could not be verified here

- No lease contract yet. Every statement about lease-end deductions,
  refunds, the excess mileage allowance (2,900/week, 0.05/mile) and the
  tire rate (0.035/mile) is the owner's understanding or arithmetic
  evidence, not a contract term.
- The accounts and balance-sheet pages of the lease weeks were not read
  here: whether a TIRE FUND account prints its weekly deposit is unknown.
- How a tire paid from the fund prints (section 3 a. or b.).
- The rest of the 10/23 statement lines: the test uses one synthetic line
  for the other expenses. The profit 967.62 depends only on the printed
  totals and the four real lines.
- Whether the brother has saved or certified lease weeks (which weeks a
  rule change would move).
