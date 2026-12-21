ALTER TABLE wb_issues ADD COLUMN estimate_minutes INT NOT NULL DEFAULT 0 CHECK (estimate_minutes BETWEEN 0 AND 59940);
CREATE TABLE wb_time_reports (id VARCHAR(26) PRIMARY KEY, issue_id VARCHAR(26) NOT NULL REFERENCES wb_issues(id) ON DELETE CASCADE, project_id VARCHAR(26) NOT NULL REFERENCES wb_projects(id) ON DELETE CASCADE, user_id VARCHAR(26) NOT NULL, work_date DATE NOT NULL CHECK (work_date BETWEEN '2000-01-01' AND '2099-12-31'), minutes INT NOT NULL CHECK (minutes BETWEEN 1 AND 1440), note VARCHAR(500) NOT NULL DEFAULT '', created_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE INDEX wb_time_reports_issue ON wb_time_reports (issue_id);
CREATE INDEX wb_time_reports_project_date ON wb_time_reports (project_id, work_date);
