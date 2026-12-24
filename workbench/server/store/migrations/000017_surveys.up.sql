CREATE TABLE wb_surveys (id VARCHAR(26) PRIMARY KEY, team_id VARCHAR(26) NOT NULL, title VARCHAR(128) NOT NULL, questions JSONB NOT NULL, anonymous BOOLEAN NOT NULL, created_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, closed_at BIGINT NOT NULL DEFAULT 0);
CREATE INDEX wb_surveys_team ON wb_surveys (team_id, create_at);
CREATE TABLE wb_survey_voters (survey_id VARCHAR(26) NOT NULL REFERENCES wb_surveys(id) ON DELETE CASCADE, user_id VARCHAR(26) NOT NULL, PRIMARY KEY (survey_id, user_id));
CREATE TABLE wb_survey_answers (id VARCHAR(26) PRIMARY KEY, survey_id VARCHAR(26) NOT NULL REFERENCES wb_surveys(id) ON DELETE CASCADE, user_id VARCHAR(26) NOT NULL DEFAULT '', answers JSONB NOT NULL);
CREATE INDEX wb_survey_answers_survey ON wb_survey_answers (survey_id);
ALTER TABLE wb_inbox DROP CONSTRAINT wb_inbox_kind_check;
ALTER TABLE wb_inbox ADD CONSTRAINT wb_inbox_kind_check CHECK (kind IN ('mention','reply','issue','doc','event','card','survey'));
ALTER TABLE wb_inbox ADD COLUMN survey_id VARCHAR(26) NOT NULL DEFAULT '';
CREATE INDEX idx_wb_inbox_survey ON wb_inbox (survey_id) WHERE survey_id <> '';
