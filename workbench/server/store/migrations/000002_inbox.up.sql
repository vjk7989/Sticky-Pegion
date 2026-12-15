CREATE TABLE wb_refs (issue_id VARCHAR(26) NOT NULL REFERENCES wb_issues(id), source_kind VARCHAR(8) NOT NULL CHECK (source_kind IN ('post','issue')), source_id VARCHAR(26) NOT NULL, team_id VARCHAR(26) NOT NULL, channel_id VARCHAR(26) NOT NULL DEFAULT '', create_at BIGINT NOT NULL, PRIMARY KEY (issue_id, source_kind, source_id));
CREATE INDEX idx_wb_refs_source ON wb_refs (source_kind, source_id);
CREATE TABLE wb_activity (id VARCHAR(26) PRIMARY KEY, issue_id VARCHAR(26) NOT NULL REFERENCES wb_issues(id), team_id VARCHAR(26) NOT NULL, actor_id VARCHAR(26) NOT NULL, kind VARCHAR(16) NOT NULL CHECK (kind IN ('created','updated','deleted')), changes JSONB NOT NULL DEFAULT '{}', create_at BIGINT NOT NULL);
CREATE INDEX idx_wb_activity_issue ON wb_activity (issue_id, create_at);
CREATE TABLE wb_inbox (id VARCHAR(26) PRIMARY KEY, user_id VARCHAR(26) NOT NULL, kind VARCHAR(8) NOT NULL CHECK (kind IN ('mention','reply','issue')), team_id VARCHAR(26) NOT NULL DEFAULT '', channel_id VARCHAR(26) NOT NULL DEFAULT '', post_id VARCHAR(26) NOT NULL DEFAULT '', root_id VARCHAR(26) NOT NULL DEFAULT '', activity_id VARCHAR(26) NOT NULL DEFAULT '', actor_id VARCHAR(26) NOT NULL, snippet VARCHAR(300) NOT NULL DEFAULT '', create_at BIGINT NOT NULL, read_at BIGINT NOT NULL DEFAULT 0);
CREATE INDEX idx_wb_inbox_user_time ON wb_inbox (user_id, create_at DESC);
CREATE UNIQUE INDEX wb_inbox_user_post ON wb_inbox (user_id, post_id) WHERE post_id <> '';
CREATE INDEX idx_wb_inbox_unread ON wb_inbox (user_id) WHERE read_at = 0;
CREATE INDEX idx_wb_inbox_post ON wb_inbox (post_id) WHERE post_id <> '';
