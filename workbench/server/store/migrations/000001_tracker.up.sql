CREATE TABLE wb_projects (
    id VARCHAR(26) PRIMARY KEY,
    team_id VARCHAR(26) NOT NULL,
    identifier VARCHAR(5) NOT NULL,
    name VARCHAR(128) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    seq BIGINT NOT NULL DEFAULT 0,
    created_by VARCHAR(26) NOT NULL,
    create_at BIGINT NOT NULL,
    update_at BIGINT NOT NULL,
    delete_at BIGINT NOT NULL DEFAULT 0
);

CREATE UNIQUE INDEX wb_projects_team_identifier_live ON wb_projects (team_id, identifier) WHERE delete_at = 0;

CREATE INDEX idx_wb_projects_team_id ON wb_projects (team_id);

CREATE TABLE wb_statuses (
    id VARCHAR(26) PRIMARY KEY,
    project_id VARCHAR(26) NOT NULL REFERENCES wb_projects (id),
    name VARCHAR(64) NOT NULL,
    category VARCHAR(16) NOT NULL CHECK (category IN ('backlog', 'unstarted', 'started', 'completed', 'canceled')),
    color VARCHAR(7) NOT NULL,
    sort_order INT NOT NULL
);

CREATE TABLE wb_issues (
    id VARCHAR(26) PRIMARY KEY,
    project_id VARCHAR(26) NOT NULL REFERENCES wb_projects (id),
    number BIGINT NOT NULL,
    title VARCHAR(256) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status_id VARCHAR(26) NOT NULL REFERENCES wb_statuses (id),
    priority SMALLINT NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 4),
    assignee_id VARCHAR(26) NOT NULL DEFAULT '',
    parent_id VARCHAR(26) NOT NULL DEFAULT '',
    sort_order DOUBLE PRECISION NOT NULL DEFAULT 0,
    created_by VARCHAR(26) NOT NULL,
    create_at BIGINT NOT NULL,
    update_at BIGINT NOT NULL,
    delete_at BIGINT NOT NULL DEFAULT 0,
    UNIQUE (project_id, number)
);

CREATE INDEX idx_wb_issues_project_status ON wb_issues (project_id, status_id);
CREATE INDEX idx_wb_issues_parent_id ON wb_issues (parent_id);
