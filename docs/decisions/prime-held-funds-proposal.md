# Prime held funds: tire fund, emergency fund, excess mileage (stage 5c proposal, 2026-12-06)

DESIGN ONLY. No code, no SQL. No existing number changes from this
document. Nothing here is decided until the owner approves a D below.

Update 2026-12-06 (stage 5c-1, after the owner's page check): D3 and D4
are implemented (commit 1987266, same numbers). Section 3 is corrected by
section 9 (the accounts page does not prove a pure deposit). Section 10
reports the Certify card's "A few quick questions". D1, D5, D6 and D7 stay
open.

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
- CORRECTED 2026-12-06 (section 9): the first proof below is WRONG. The
  accounts page prints the tire fund's SETTLEMENT figure equal to the line
  in every week, so it cannot tell a pure deposit from a deposit net of a
  tire paid from the fund. Use section 9's proof instead.
- Safe rule (as first written, superseded): the line is a pure fund
  deposit ONLY when a PRINTED figure proves it:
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
- If O3's proof needs a figure that is not stored, weeks saved before the
  change show "not calculated" until "Read again". A re-read always makes
  a new AI read.
- Since stage 5c-1 (D4, 1987266) `settlements.statement.funds` stores the
  balance-sheet fund rows (PERF BD/EMGCY FD, CASH FUND FOR EXCESS MILE,
  CASH FUND FOR TIRES, TOTAL ASSETS NP, WEEKS/YTD/LTD) and every
  accounts-page row in the reader's shape. NOT stored: the accounts page's
  per-fund COLUMNS, its MILES row and its EXCESS MILEAGE COMPUTATION row
  (the reader has no place for them; adding one is a prompt change, not
  done). Weeks saved before 5c-1 have no `funds`.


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
  flag, same numbers). **DONE 2026-12-06 (1987266)**: exact labels only,
  Misc as before, profit unchanged.
- D4. Store the accounts-page fund rows and the balance-sheet fund rows in
  `settlements.statement`, so a later rule never needs a re-read.
  **DONE in part 2026-12-06 (1987266)**: balance-sheet fund rows and the
  accounts rows the reader returns. The per-fund columns, MILES and the
  EXCESS MILEAGE COMPUTATION row are not read (section 9).
- D5. The escrow card also shows the tire fund ("held by Prime", never
  "refundable"). **Recommend: yes**, with D1.
- D6. Truck program in the profile (Own / Lease / Lease-purchase), labels
  and a CPA note only, PENDING_SQL. **Recommend: later**, its own task.
  Note (section 10): `trucks.ownership` (§84, per truck: leased /
  financed / paid for) already exists and is asked on the Certify card. It
  covers part of D6, without lease-purchase.
- D7. SETUP PRIOR TIRE FUND (first week, 1,002.67 in and out): an opening
  fund transfer, never profit. **Recommend: confirm with D1.**
  **Owner decision 2026-12-07:** the prior tire fund is NOT the lease
  owner's money. It is the prior period's tire cost, charged to him and
  refunded in the same settlement (REIMBURSEMENT +1,002.67, DEDUCTION NU
  -1,002.67, net 0) because it was before his lease. The balance sheet
  lists it under PRIOR OPERATOR FUNDS (ASSETS TRANSFERRED 1,002.67); the
  ACCOUNTS page PRIOR TIRE ADJUSTMENTS 1,002.67 never changes later.
  Home no longer shows it (the "carried over with the truck" line is
  removed); the stored rows are kept. Contract pages still pending.


## 9. Accounts page per fund column (owner's page check, 2026-12-06)

The ACCOUNTS page prints one column per fund: EXCESS MILE, CURRENT TIRE,
PRIOR TIRE. Rows include BALANCE, SETTLEMENT, MILES and the EXCESS MILEAGE
COMPUTATION.

SETTLEMENT row per fund column (the owner's reading of the real pages):
- 10/23: excess mile 16.35-, current tire 90.37;
- 06/26: excess mile .00, current tire 193.86;
- 07/17: excess mile .00, current tire 30.76;
- 01/30: excess mile .00, current tire 74.58;
- 02/13: excess mile .00, current tire 55.96.
- The tire SETTLEMENT figure equals the statement's ACCRUAL & REIMB FOR
  TIRE EXP line every week. The 10/23 excess mile figure equals ACCRUAL
  EXCESS MILEAGE (16.35, opposite sign on the statement).

BALANCE row (10/23): excess mile 494.00, current tire 4,406.53, prior tire
1,002.67.
- 4,406.53 + 90.37 = 4,496.90 = the balance sheet's CASH FUND FOR TIRES.
- The prior tire fund 1,002.67 is the SETUP PRIOR TIRE FUND of 01/16.
  Not the owner's money (owner decision 2026-12-07, D7); never shown on
  Home and never inside the bond or the tire fund.

The tire accrual is 0.035 × the week's miles, TRUNCATED to the cent
(checked here):
- 2,582 × 0.035 = 90.370 -> 90.37;
- 5,539 × 0.035 = 193.865 -> 193.86 (rounding would give 193.87);
- 879 × 0.035 = 30.765 -> 30.76 (rounding: 30.77);
- 2,131 × 0.035 = 74.585 -> 74.58 (rounding: 74.59);
- 1,599 × 0.035 = 55.965 -> 55.96 (rounding: 55.97).
- Four of the five weeks show truncation, not rounding.

Year to date (10/23):
- TOTAL TIRES YTD 4,496.90 = CASH FUND FOR TIRES 4,496.90.
- 128,486 YTD miles × 0.035 = 4,497.01. The 0.11 difference is the weekly
  cent truncation over 41 weeks: an odd mileage loses 0.005 each week, so
  about 22 odd-mile weeks.
- So in 41 weeks no tire was paid from the fund. The owner says the
  brother never paid from the fund.

Correction to section 3:
- An accounts-page SETTLEMENT figure equal to the statement line does NOT
  prove a pure deposit. The accounts page prints the fund's net movement,
  the same number as the line, in case a. and in case b. alike.
- Proposed distinguishing proof (all must hold, for one week):
  - P1. The line equals the week's printed MILES × the account's per-mile
    rate, truncated to the cent. The rate is LEARNED from the account's
    own earlier weeks (the same rate in every proven week), never
    hard-coded (0.035 is this lease, not every lease).
  - P2. Or, cumulatively: TOTAL TIRES YTD (= CASH FUND FOR TIRES growth
    this year) equals YTD MILES × the rate, within the truncation
    tolerance (0.005 × the number of weeks in the year).
  - P3. The TIRES block has no line other than ACCRUAL & REIMB FOR TIRE
    EXP.
  - P4. The settlement prints no tire purchase line (UT TRACTOR TIRE, UL
    UNIT TIRE LABOR, a tire RO) for the week.
- A week where P1 (or P2) and P3 and P4 hold: the line is a pure deposit.
- A week without proof: "not calculated", with Prime's treatment (O1:
  counted as Prime prints it). Never a guessed split.
- What is stored for this proof today: statement lines (TIRES block),
  settlement lines, the statement MILES (weekMiles/ytdMiles) and the
  balance-sheet fund rows (`statement.funds`, 5c-1). The accounts-page
  columns are not read (section 6).

Evidence still needed (no decision taken):
- One real week where a tire WAS paid from the fund: which lines print,
  and whether the accounts page shows a payout row.
- The lease contract: the tire rate, the excess mileage allowance and
  rate, and what happens to each fund at lease end.
- Whether the rate ever changes within a lease (a contract change).
- Whether the accounts-page columns must be read (a prompt change, its own
  owner decision) or the statement + balance sheet suffice (P1 to P4 use
  only what is stored today).

Every owner decision (D1, D5, D6, D7) stays open.


## 10. The Certify card's "A few quick questions" (report only, 2026-12-06)

What the brother saw on the Certify card:
- "What is this line? ND - DEFRD FIX COSTS", with Business expense /
  Personal / Loan or advance repayment / Deposit or fund (refundable) /
  Discount or reimbursement.
- "Is this truck leased from Prime, financed, or paid for?", with Leased
  from carrier / Financed (loan) / Paid for.
- "Asked once. Your answer is remembered for this carrier. You can skip
  it: the line saves as before."

Where it is generated:
- `app/src/import/settlementLineClass.ts:98` `previewLineQuestions()`
  runs the Save rule `classifySettlementLines()` (`:51`) on the
  settlement's deduction lines and collects the questions, one per code.
- `app/src/import/lineClass.ts:87` asks "What is this line?" for a code
  that has no class in Prime's code map and no remembered answer.
  `lineClass.ts:72` asks the truck question for a TRUCK_PAYMENT code
  when the truck's ownership is not set.
- Shown by `app/src/components/LineClassQuestions.tsx` (answers:
  `REVIEW_CLASS_CHOICES`, `settlementLineClass.ts:170`), wired in
  `app/app/(tabs)/import/index.tsx:1201` and `:1545`. The truck
  question appears only when a truck is chosen on the card.
- Carrier isolation: only for a carrier with a seeded code map (Prime
  today). Other carriers: no class, no question.

Which lines trigger it:
- ND DEFRD FIX COSTS (24.78 on 10/23): NOT in Prime's code map
  (`docs/CARRIER_CODES.md` has no ND row) -> "What is this line?".
- NE ACE 2 DEF PYMT SLCUT 3/23 (30.00): no NE row either -> asked too
  (once per code).
- NP TRUCK PAYMENT: in the map with class TRUCK_PAYMENT (§84) -> the truck
  question while `trucks.ownership` is empty.
- AP APU RENTAL PYMT (75.00): in the map, EXPENSE_FIXED, Lease & Rent ->
  no question.
- Others: any Prime code with no class ("_(null: ASK)_" in
  CARRIER_CODES.md, e.g. AG, BF, BS, BW, CW, CY, FL, HL), or not in the
  map at all, and a credit FN (TRUCK_PAYMENT family) on a truck with no
  ownership.

Where the answer is stored:
- "What is this line?": `category_learning_rules.economic_class` (§84),
  one row per user + carrier + code (`app/src/data/lineClassAnswers.ts:27`
  `rememberLineClass()`). Per USER and per carrier: it applies only to the
  account that answered (RLS), never to the owner's own account, and only
  to Prime lines.
- The truck question: `trucks.ownership` (§84), per truck
  (`lineClassAnswers.ts:22` `saveTruckOwnership()`), of that user's
  account only.
- Both are read at SAVE of a later import. They never change a week that
  is already saved.

What each answer changes:
- The saved settlement LINE row only: its `economic_class` (and for NP its
  category). The line rows of a Prime week whose statement passed are
  "detail only".
- Profit and the bridge: NO change for a Prime statement-backed week.
  `splitSettlementLayers()` (`app/src/stats/trueProfit.ts:328`) drops
  every row linked to such a week from profit, and the bridge reads
  `layers.deductions` (`app/src/stats/kpi.ts:566`, `:580`). Profit comes
  from the statement lines, by label.
  - On a week NOT backed by a statement (another route) the class would
    matter: Repayment, Deposit/fund and Personal leave profit
    (`reducesTrueProfit()`, `trueProfit.ts:84`) and appear as bridge
    "non-expense" lines; Business expense and Discount/reimbursement stay
    counted. Under today's import gate a Prime week saves only with a
    passed statement, so this does not happen for Prime.
- Escrow card (Held by carrier): NO change. It reads printed balances only
  (`primeEscrow.ts`, `heldByCarrier.ts`). "Deposit or fund
  (refundable)" does not add the line to it.
- Tax estimate: NO change. Withheld settlement lines never enter
  `outOfPocketDeductions` (`kpi.ts:584`; invariant #1), and the estimate
  uses that figure (`app/src/data/taxEstimate.ts:108`).
- What DOES change: the Accountant Package and the Deductions list.
  Personal moves the line to the Personal section
  (`accountantPackage.ts:302`, `:458`); Repayment / Deposit or fund mark
  it not deductible (`:316`). Also the informational cross-check "line
  details vs statement" (`kpi.ts` crossChecks), which sums the line rows
  the line way.
- Skipping: the line saves with no class and today's category, exactly as
  before the question existed. Every number unchanged.

The truck question and NP / RENT PAYMENT:
- Leased: NP is saved as EXPENSE_FIXED with category Lease & Rent (label
  only; it still counts as an expense). Financed: NP becomes a Repayment
  (not deductible in the Accountant Package; out of profit on a non-
  statement week). Paid for: treated like "not set" for a truck payment,
  so the question comes back on the next import with NP (`lineClass.ts:72`).
- On the statement route nothing changes for any answer: RENT PAYMENT is
  a statement label, classified by label only. It is NOT in the label
  table, so today it is an UNKNOWN line: expense Misc, counted in profit,
  flagged `unknown_line` (`primeStatementLines.ts:186`).
- The truck answer does not touch the statement's RENT PAYMENT.

ND and NE inside RENT PAYMENT (10/23: RENT PAYMENT 1,274.78 = NP 1,145.00
+ AP 75.00 + ND 24.78 + NE 30.00). What the app counts today:
- Statement route (profit): the whole RENT PAYMENT 1,274.78 as one Misc
  expense (unknown label). ND and NE are inside it.
- Line rows (detail): NP Truck/Trailer Payments (or Lease & Rent once the
  truck is "leased"), AP Lease & Rent, ND and NE with today's category
  chain (learned category, else the extracted category) and no class until
  answered.

Does it cover 5c D6?
- In part. `trucks.ownership` is the truck program per truck (leased /
  financed / paid for), asked once, stored, no new column. D6 proposed a
  `profiles` column (Own / Lease / Lease-purchase).
- Not covered: lease-purchase (no value; "Financed" is the closest), the
  CPA note, and any label change on the statement route.
- The question text names Prime ("leased from Prime"), while the code
  runs for any carrier with a seeded code map (only Prime today).

Open owner / CPA questions (nothing decided):
- What ND DEFRD FIX COSTS and NE ACE 2 DEF PYMT SLCUT 3/23 are (deferred
  fixed costs? a deferred payment for an item, "slcut 3/23"?). Prime's code
  sheet has no row for them.
- RENT PAYMENT: one rent expense, or split by its parts (truck lease, APU
  rental, deferred costs)? A known label for it would only drop the
  `unknown_line` flag (as D3 did for the accruals).
- Lease vs lease-purchase for NP: rent expense or a financed purchase
  (CPA, section 8).
- Should "Paid for" stop the question for a truck that prints NP?
- Should D6 extend `trucks.ownership` (add lease-purchase) instead of a
  new `profiles` column?

Owner answers on the card, 2026-12-06 (OWNER ANSWERS, PENDING CPA REVIEW;
nothing in the code changed):
- ND DEFRD FIX COSTS: "Business expense". A deferred repair paid in weekly
  installments; the repair itself was never a separate expense line.
- NE ACE 2 DEF PYMT: "Business expense". A deferred lease payment paid in
  weekly installments.
- Truck question: "Leased from carrier" (`trucks.ownership` = leased, so NP
  is Lease & Rent, counted).
- Effect: only the saved line rows' class/category (section 10 above).
  Profit, the bridge, the escrow card and the tax estimate of a
  statement-backed Prime week do not change.

Open CPA questions added 2026-12-06 (pending CPA review):
- ND and NE installments: deductible when paid (cash basis), or is the
  deferral a loan from the carrier (the repair or lease cost deductible
  when incurred, the installments a repayment)?
- NP: lease (rent expense) vs lease-purchase (a financed asset:
  depreciation and interest, not rent).
- Tire fund (CASH FUND FOR TIRES) and emergency fund (PERF BD/EMGCY FD):
  refundable deposits (not an expense until spent on tires or kept by the
  carrier), or an expense when accrued?

Owner decision 2026-12-06: CP CLAIMS PAYMENTS is a BUSINESS EXPENSE of the
lease owner (PENDING CPA REVIEW).
- What it is: a cargo or liability claim set into weekly payments. On
  26/10/23: CP 100.00, an accident deductible of 1,000 at 100/week over 10
  weeks, 200.00 left after this payment. Prime's statement counts CLAIMS
  PAYMENT 100.00- in MISCELLANEOUS.
- It is the owner's expense also when his driver or trainee caused the
  accident.
- Before: §52 seeded CP with no category and §84 classed it INFORMATIONAL
  ("puts a claim into a payment plan, not itself a new cost"), so the line
  row never counted and the cross-check showed 100.00.
- Change: docs/PENDING_SQL.md §90 (reviewed SQL, not run by Claude): the
  Prime code map row becomes EXPENSE_VARIABLE, category Misc; saved CP rows
  of statement-backed weeks are re-classed the same way. Profit, deposit
  and tax of those weeks do not change (they come from the statement).
- Tire fund: the brother's money; it goes to him at lease end (contract
  pages still to come). The tire accrual stays an expense in profit for
  now: a separate decision.

Open CPA questions added 2026-12-06 (CP):
- Accident deductible installments caused by a driver or a trainee: a
  business expense of the lease owner?
- Deductible when the claim is incurred (the whole deductible) or when each
  installment is paid (cash basis)?
- If the owner recovers the deductible from the driver (a payroll
  deduction or a repayment), is the recovery income, or does it reduce the
  expense?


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
