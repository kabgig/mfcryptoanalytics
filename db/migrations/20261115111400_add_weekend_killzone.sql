-- migrate:up
-- One more killzone: 'weekend' — trades taken on Saturday/Sunday, when none of
-- the four session killzones describe the tape and 'outside' was silently
-- swallowing them. Widens the CHECK; no data changes.
--
-- Pinned in the database for the same reason as always (see
-- lib/services/journalFields.ts): killzone is single-valued with a short,
-- stable vocabulary, and the form, the API validator and the export should all
-- be unable to disagree with the column about what a killzone is.
--
-- Idempotent: DROP-then-ADD, safe to re-run.

ALTER TABLE public.trade_overrides DROP CONSTRAINT IF EXISTS trade_overrides_killzone_chk;
ALTER TABLE public.trade_overrides ADD  CONSTRAINT trade_overrides_killzone_chk
  CHECK (killzone IS NULL OR killzone IN ('asia', 'london', 'nyam', 'nypm', 'weekend', 'outside'));

-- migrate:down
-- Narrowing the CHECK would fail while any row holds 'weekend', so those rows
-- are set NULL first — a rollback is a deliberate developer action, and the
-- trades keep the rest of their journal entry, with the killzone back to
-- "unset" rather than the migration refusing to run.
--
-- A row whose ONLY content was the weekend killzone would then be empty, which
-- empty_chk forbids ("a row exists only while it carries something" — the UI
-- reads row-exists as "this trade has a journal entry"). Those rows are removed
-- instead: the trade loses nothing but the tag being rolled back.
DELETE FROM public.trade_overrides WHERE killzone = 'weekend'
  AND tp1 IS NULL AND tp2 IS NULL AND sl IS NULL AND entry IS NULL AND bias IS NULL
  AND risk_pct IS NULL AND rr IS NULL AND rules_ok IS NULL AND strategy IS NULL
  AND timeframe IS NULL AND exit_reason IS NULL AND mistake IS NULL AND emotion IS NULL
  AND signals IS NULL AND trend IS NULL AND entry_order IS NULL AND notes IS NULL;
UPDATE public.trade_overrides SET killzone = NULL WHERE killzone = 'weekend';
ALTER TABLE public.trade_overrides DROP CONSTRAINT IF EXISTS trade_overrides_killzone_chk;
ALTER TABLE public.trade_overrides ADD  CONSTRAINT trade_overrides_killzone_chk
  CHECK (killzone IS NULL OR killzone IN ('asia', 'london', 'nyam', 'nypm', 'outside'));
