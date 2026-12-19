CREATE TABLE wb_rooms (id VARCHAR(26) PRIMARY KEY, team_id VARCHAR(26) NOT NULL, channel_id VARCHAR(26) NOT NULL, x INTEGER NOT NULL, y INTEGER NOT NULL, w INTEGER NOT NULL, h INTEGER NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL, CHECK (x >= 0 AND y >= 0 AND w >= 1 AND h >= 1));
CREATE UNIQUE INDEX wb_rooms_channel ON wb_rooms (channel_id);
CREATE INDEX wb_rooms_team ON wb_rooms (team_id);
