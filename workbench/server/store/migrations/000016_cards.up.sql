CREATE TABLE wb_card_types (id VARCHAR(26) PRIMARY KEY, team_id VARCHAR(26) NOT NULL, name VARCHAR(64) NOT NULL, fields JSONB NOT NULL DEFAULT '[]', stages JSONB NOT NULL DEFAULT '[]', version INTEGER NOT NULL DEFAULT 1, created_by VARCHAR(26) NOT NULL, updated_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE UNIQUE INDEX wb_card_types_name ON wb_card_types (team_id, lower(name));
CREATE TABLE wb_cards (id VARCHAR(26) PRIMARY KEY, type_id VARCHAR(26) NOT NULL REFERENCES wb_card_types(id), team_id VARCHAR(26) NOT NULL, title VARCHAR(255) NOT NULL, stage_id VARCHAR(26) NOT NULL DEFAULT '', field_values JSONB NOT NULL DEFAULT '{}', created_by VARCHAR(26) NOT NULL, updated_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE INDEX wb_cards_type ON wb_cards (type_id, create_at);
CREATE INDEX wb_cards_stage ON wb_cards (type_id, stage_id);
ALTER TABLE wb_inbox DROP CONSTRAINT wb_inbox_kind_check;
ALTER TABLE wb_inbox ADD CONSTRAINT wb_inbox_kind_check CHECK (kind IN ('mention','reply','issue','doc','event','card'));
ALTER TABLE wb_inbox ADD COLUMN card_id VARCHAR(26) NOT NULL DEFAULT '';
CREATE INDEX idx_wb_inbox_card ON wb_inbox (card_id) WHERE card_id <> '';
