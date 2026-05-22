-- Scope for QA: support (Rate2Earn / general) vs lead (aso.market leads)
ALTER TABLE qa_items ADD COLUMN scope TEXT NOT NULL DEFAULT 'support';

CREATE INDEX IF NOT EXISTS idx_qa_scope_lang_qnorm ON qa_items(scope, lang, question_norm);
