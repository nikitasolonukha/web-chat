CREATE TABLE IF NOT EXISTS support_media_eight_sec (
  user_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  bucket INTEGER NOT NULL,
  PRIMARY KEY (user_id, file_id, bucket)
);
