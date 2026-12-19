CREATE TABLE wb_funnels (id VARCHAR(26) PRIMARY KEY, team_id VARCHAR(26) NOT NULL, name VARCHAR(128) NOT NULL, created_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE UNIQUE INDEX wb_funnels_name ON wb_funnels (team_id, lower(name));
CREATE TABLE wb_funnel_stages (id VARCHAR(26) PRIMARY KEY, funnel_id VARCHAR(26) NOT NULL, name VARCHAR(64) NOT NULL, position INTEGER NOT NULL CHECK (position >= 0), create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE INDEX wb_funnel_stages_funnel ON wb_funnel_stages (funnel_id, position);
CREATE TABLE wb_leads (id VARCHAR(26) PRIMARY KEY, team_id VARCHAR(26) NOT NULL, funnel_id VARCHAR(26) NOT NULL, stage_id VARCHAR(26) NOT NULL, customer_id VARCHAR(26) NOT NULL DEFAULT '', title VARCHAR(255) NOT NULL, owner_id VARCHAR(26) NOT NULL, status VARCHAR(8) NOT NULL DEFAULT 'open' CHECK (status IN ('open','won','lost')), created_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE INDEX wb_leads_team ON wb_leads (team_id, create_at);
CREATE INDEX wb_leads_stage ON wb_leads (stage_id);
CREATE INDEX wb_leads_customer ON wb_leads (customer_id);
