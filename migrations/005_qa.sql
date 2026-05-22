-- QA items table for storing question-answer pairs
CREATE TABLE IF NOT EXISTS qa_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lang TEXT NOT NULL,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  question_norm TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

-- Indexes for efficient querying
CREATE INDEX IF NOT EXISTS idx_qa_lang ON qa_items(lang);
CREATE INDEX IF NOT EXISTS idx_qa_qnorm ON qa_items(question_norm);
