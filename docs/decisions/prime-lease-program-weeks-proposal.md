# Prime lease-program weeks: first week, deterministic failures (stage 5b proposal, 2026-12-06)

DESIGN ONLY. No code, no SQL, nothing deployed. Stage 5a (EXCESS MILE/TIRE
AMOUNT in the net-due identity) is implemented separately in 0d62cde.

Context: a second Prime owner-operator on Prime's LEASE program. His
tablet runs 2f67810. Three imports failed on 2026-12-05. 26/02/13 and
26/01/30 were rule_gap (fixed by stage 5a). 26/01/16 was
statement_not_read after 3 reads (about $0.36). No name, unit number or
bank data appear in this document.


## 1. Week 26/01/16: what is printed and why it fails

What is printed (owner's transcription):
- It is the owner's first week. TOTAL REV .00, recap revenue .00.
- TOTAL REIMBURSED 2,579.72; TOTAL DEDUCTIONS FROM TRUCK 2,987.83.
- GROSS AMOUNT DUE UNIT 408.11-; EXCESS MILE/TIRE AMOUNT .00; NET AMOUNT
  DUE UNIT 408.11-. No deposit (negative week).
- Both the reimbursements and the deductions contain SETUP PRIOR TIRE FUND
  1,002.67 (net zero).
- Statement: the revenue labels are printed with BLANK values, so TOTAL
  REVENUE has no value. TOTAL OPERATING EXPENSES 408.11-, TOTAL STATEMENT
  408.11-. There is no CASH FLOW section (no PRIOR WEEK BALANCE FORWARD,
  no TOTAL CASH FLOW, no SETTLEMENT TO OPERATOR).

Exactly which required field is missing:
- `primeGateMissing()` (`app/src/import/settlementStatement.ts:497`)
  requires TOTAL REVENUE, TOTAL OPERATING EXPENSES and TOTAL STATEMENT,
  plus a variable and a fixed block and the statement week ending.
- For 01/16 the missing field is **totalRevenue** only. TOTAL OPERATING
  EXPENSES and TOTAL STATEMENT are printed and read.
- Why it is missing, two causes on top of each other:
  1. The reader drops a TOTAL row with a blank WEEKS cell
     (`app/src/settlementReader/toExtraction.ts`, `operatingOf()`: total
     rows need `weeksValue != null`). So a blank TOTAL REVENUE never
     reaches the app.
  2. Even a printed ".00" would not count. `printedTotal()`
     (`app/src/import/amount.ts`) returns null for 0 ("the schema's 0
     default means not printed"), and `labeledStatementTotals()` uses it.
     So TOTAL REVENUE .00 is "not printed" too.
- I simulated both layouts through the real reader code (a scratch test,
  deleted). Blank TOTAL REVENUE and TOTAL REVENUE ".00" both give gate
  `{status: 'fail', reason: 'statement_not_read', failures:
  ['totalRevenue']}`, gateMissing `['totalRevenue']`.
- If a variable or fixed block printed nothing at all, `variableCosts` or
  `fixedCost` would also be missing. The simulation without a fixed block
  failed earlier, as `statement_check_failed` (operatingExpenses). I
  cannot tell which applies to the real 01/16 without its stored reading.
  The owner can check the Diagnostics "Failure:" line.
- The gate stops at the missing field (`settlementGate.ts`, the
  `!check.gatePassed` branch), so no later check runs for this week.
- Settlement side: TOTAL REV .00 is also null for `printedTotal()`, so the
  net-due identity (needs gross) and grossMatches are skipped. They never
  fail this week; they simply do not run.

Why 3 reads:
- `statement_not_read` is in `OUR_FAILURES` (`machine.ts:28`), so its
  reads are not charged against the owner's 2.
- Read 1 fails, and `readsStarted (1) < MAX_CONTENT_READS (2)` gives an
  automatic second read (`decideReading()`).
- Read 2 fails the same way. Because 0 reads are charged, the card still
  offers [Read again] (`canReadAgain()`, hard cap `MAX_READS_HARD = 4`).
- The third read was most likely that button. It could also be the second
  automatic read if read 1 was a model error. Not verified (the job row
  was not exported).
- The layout cannot change between reads, so every read after the first
  was wasted: about $0.24 of the $0.36. Up to 4 reads (about $0.48) are
  possible today.


## 2. Proposed safe rule for a no-revenue first week

Rule R1, a zero revenue week (Prime only, `isPrimeCarrier`):
- TOTAL REVENUE = 0.00 is derived ONLY when ALL of these hold:
  - a. the settlement page prints TOTAL REV as exactly .00 (a printed
    row, not a missing one);
  - b. the recap's revenue row is printed .00 (or not printed at all, if
    the owner confirms the recap omits it in some layouts);
  - c. the statement's revenue block has every printed label with a BLANK
    or .00 WEEKS cell, and no revenue line has a value;
  - d. TOTAL STATEMENT = TOTAL OPERATING EXPENSES to the cent. With revenue
    0 this is the statement's own identity.
- Then gross = 0, the net-due identity runs with gross 0:
  0 + 2,579.72 − 2,987.83 − 0 + 0 = −408.11 = NET AMOUNT DUE UNIT.
  The week is built with revenue 0.
- Any one condition false: unchanged (statement_not_read, named).
- Needed in code: a "printed zero" must be told apart from "not printed".
  Today both are 0/null. The reader keeps the blank-vs-".00" text
  (`cell()`), so a small flag on the reading, e.g. `revenueBlankRows`,
  can carry it without changing the prompt.

Rule R2, a negative week with no CASH FLOW section:
- Already supported in part. With no cash-flow rows, the cash chain uses
  TOTAL STATEMENT + 0 (`buildPrimeStatementCheck`), so negativeWeek =
  true when TOTAL STATEMENT < 0.
- Proposed addition: owed to carrier = −TOTAL STATEMENT only when it
  equals −NET AMOUNT DUE UNIT. The interest is 0 on a first week. Prime
  prints no balance forward on a first week, so 408.11 = 408.11.
- When interest or a balance forward is printed, the existing deposit
  chain applies.
- No payout row is expected. A printed payout on a negative week fails,
  as today.

What must still fail:
- Any revenue value printed anywhere (a line, a TOTAL, the recap) while
  another place says .00.
- TOTAL STATEMENT ≠ TOTAL OPERATING EXPENSES on a derived-zero week.
- The settlement identity (with the SETUP PRIOR TIRE FUND lines in both
  sections) not tying within $1.00.
- TOTAL OPERATING EXPENSES or TOTAL STATEMENT not read.
- Statement week ending ≠ settlement date.
- A missing page.

SETUP PRIOR TIRE FUND (1,002.67 in reimbursements and in deductions):
- It nets to zero on the settlement side, and the identity already
  handles it.
- On the line route (other carriers / no statement) both lines would be
  saved. Under the statement route profit comes from the statement, so
  it does not matter there.
- It is the opening balance of the tire fund (Part 3 / stage 5c). Leave it
  as is until 5c decides fund treatment.

Profit of 01/16 under R1+R2:
- Revenue 0; expenses = the statement's operating expenses minus any
  excluded lines (bond, interest).
- Deposited 0; owed to carrier 408.11.
- Profit is likely about −408.11 + bond accrual (if any). The statement
  lines were not transcribed, so this is not verified.


## 3. Do not spend re-reads on a deterministic failure

Proposal D-RR:
- Before an automatic re-read, ask "can a second read change this?". It
  cannot when the failure comes from a LAYOUT FACT the first read saw
  clearly. Then fail at once (not counted, no second read) with a named
  reason, as rule_gap already does (`explainMismatch()`).
- Deterministic cases to recognize (each from the reading itself):
  - statement_not_read where every missing TOTAL row WAS copied by the
    reader with a blank or .00 value (the row is printed; it just has no
    value);
  - statement_not_read where the range call found no statement page and
    no TOTAL STATEMENT row (`hasTotalStatement` false on every page);
  - the 01/16 case above until R1 ships.
- Not deterministic (keep re-reading):
  - a TOTAL row not copied at all;
  - a page that failed;
  - a difference that equals no printed figure.
- Same idea for [Read again]: hide it for a deterministic failure and say
  why. Today it stays offered because reads that fail "for our reasons"
  are not charged (the cap is the hard 4).
- Cost:
  - 01/16 used 3 reads for about $0.36 (owner's figure); 2 of them were
    wasted (about $0.24).
  - Today the worst case is 4 reads, about $0.48.
  - With D-RR: 1 read (about $0.12).


## 4. What the owner saw, and a plain one-line reason

rule_gap today (`readerJob.ts` `readerFailureLines()`, en.json
`importFlow.reader.reason.ruleGap` and `importFlow.failDetail`):
- "The difference 55.96 equals the printed EXCESS MILE/TIRE AMOUNT. Your
  document is fine: our reading rule missed it. This read was not
  counted."
- "NET AMOUNT DUE UNIT: printed 1503.27, read 1559.23" (money-formatted
  on the device).

statement_not_read today (`settlementGate.ts:311`
`importFlow.reason.statementNotRead`, then `gateFailureLines()`):
- "We could not find Prime's Statement of Income and Expense, or could not
  read all of its totals."
- "Not read: TOTAL REVENUE (looked for on pages N–M)."
- Plus, after 2 charged reads, "This file was already read 2 times..."
  (not shown here, since these reads are not charged).

Proposed one-liners:
- rule_gap: "Your statement prints {{label}} {{amount}}, and the app does
  not count that line yet. Nothing was saved; the read was free."
- statement_not_read on a deterministic layout: "Your statement prints
  {{label}} with no amount (a week with no revenue). The app cannot read
  this layout yet. Nothing was saved; no more reads were spent."
- statement_not_read otherwise: keep today's text.


## Decisions

- D1. R1: derive TOTAL REVENUE = 0 only under all four conditions (a–d).
  **Recommend: yes**, Prime only, its own commit with tests from a 01/16
  reading.
- D2. R2: negative week with no cash-flow section, owed = −TOTAL STATEMENT
  only when it equals −NET AMOUNT DUE UNIT (+ interest + balance forward
  where printed). **Recommend: yes**, together with D1.
- D3. Before D1 ships, export the stored 01/16 reading read-only (the job's
  result_json). This confirms the missing list (totalRevenue alone, or
  also variableCosts/fixedCost) and the blank-vs-.00 text.
  **Recommend: yes, first.**
- D4. D-RR: no automatic re-read and no [Read again] for a deterministic
  failure. **Recommend: yes**, but as a separate commit after D1 (rule 9).
- D5. The new one-line reasons (section 4), 7 locales.
  **Recommend: yes**, with D4.
- D6. SETUP PRIOR TIRE FUND: no change now; decide with stage 5c.
  **Recommend: wait.**


## What could not be verified here

- The stored readings of 01/16, 01/30 and 02/13: whether the reader copied
  the blank TOTAL REVENUE row at all, and how the job got to 3 reads.
- The real block layout of 01/16 (variable/fixed blocks printed or not).
- Real costs per read (the owner's $0.36 total is used).
