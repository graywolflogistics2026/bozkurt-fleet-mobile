-- §90 PRIME CP CLAIMS PAYMENTS = BUSINESS EXPENSE (owner decision 2026-12-06)
-- Review first. Run each PREVIEW, then its UPDATE. Idempotent.

-- 90a PREVIEW: the one map row (expect 1 row: INFORMATIONAL, category null).
select carrier, code, sub_code, label, category, is_deductible, economic_class, class_when_charge
from carrier_code_maps
where carrier = 'PRIME INC' and code = 'CP' and sub_code is null;

-- 90a UPDATE: new saves classify CP as a business expense (Misc).
update carrier_code_maps
set economic_class = 'EXPENSE_VARIABLE',
    category = 'Misc',
    is_deductible = true,
    notes = 'Owner decision 2026-12-06: a claim (accident deductible) paid in installments is a business expense of the lease owner.'
where carrier = 'PRIME INC' and code = 'CP' and sub_code is null
  and economic_class is distinct from 'EXPENSE_VARIABLE';

-- 90b PREVIEW: saved CP rows on Prime weeks, split by whether the week is
-- counted from its printed statement (profit unchanged) or from its line
-- rows (profit would drop by the amount: NOT updated below).
select case when s.statement->>'source' = 'prime_statement'
             and s.statement->'prime' is not null
             and coalesce((s.statement->>'savedFlagged')::boolean, false) = false
             and coalesce(s.statement->'prime'->>'gatePassed', s.statement->'prime'->>'passed') = 'true'
            then 'statement-backed' else 'line route' end as week_kind,
       count(*) as rows,
       count(distinct s.id) as weeks,
       count(distinct s.user_id) as users,
       sum(d.amount) as amount
from deductions d
join settlements s on s.id = d.settlement_id
where d.code = 'CP' and d.source = 'settlement'
  and d.economic_class = 'INFORMATIONAL'
  and upper(coalesce(s.carrier, '')) like 'PRIME%'
group by 1;

-- 90b UPDATE: statement-backed weeks only (no profit, deposit or tax figure
-- changes; the cross-check's CP difference disappears and the Accountant
-- Package lists the row as deductible). Line-route weeks are left as they are.
update deductions d
set economic_class = 'EXPENSE_VARIABLE',
    category = coalesce(d.category, 'Misc'),
    tax_deductible = true
from settlements s
where s.id = d.settlement_id
  and d.code = 'CP' and d.source = 'settlement'
  and d.economic_class = 'INFORMATIONAL'
  and upper(coalesce(s.carrier, '')) like 'PRIME%'
  and s.statement->>'source' = 'prime_statement'
  and s.statement->'prime' is not null
  and coalesce((s.statement->>'savedFlagged')::boolean, false) = false
  and coalesce(s.statement->'prime'->>'gatePassed', s.statement->'prime'->>'passed') = 'true';

-- 90 VERIFY (expect 0 rows left INFORMATIONAL on statement-backed Prime weeks).
select count(*) as cp_rows_still_informational
from deductions d
join settlements s on s.id = d.settlement_id
where d.code = 'CP' and d.economic_class = 'INFORMATIONAL'
  and upper(coalesce(s.carrier, '')) like 'PRIME%'
  and s.statement->>'source' = 'prime_statement';
