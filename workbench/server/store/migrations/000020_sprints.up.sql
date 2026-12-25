CREATE TABLE wb_sprint_settings (project_id VARCHAR(26) PRIMARY KEY REFERENCES wb_projects(id) ON DELETE CASCADE, length_weeks SMALLINT NOT NULL CHECK (length_weeks BETWEEN 1 AND 4), timezone VARCHAR(64) NOT NULL, created_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE TABLE wb_sprints (id VARCHAR(26) PRIMARY KEY, project_id VARCHAR(26) NOT NULL REFERENCES wb_projects(id) ON DELETE CASCADE, number INT NOT NULL CHECK (number > 0), start_at BIGINT NOT NULL, end_at BIGINT NOT NULL, closed_at BIGINT NOT NULL DEFAULT 0, UNIQUE (project_id, number), CHECK (end_at > start_at));
CREATE INDEX idx_wb_sprints_due ON wb_sprints (end_at) WHERE closed_at = 0;
ALTER TABLE wb_issues ADD COLUMN sprint_id VARCHAR(26) NOT NULL DEFAULT '';
CREATE INDEX idx_wb_issues_sprint ON wb_issues (sprint_id) WHERE sprint_id <> '';
