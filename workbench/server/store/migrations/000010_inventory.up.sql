CREATE TABLE wb_product_categories (id VARCHAR(26) PRIMARY KEY, team_id VARCHAR(26) NOT NULL, name VARCHAR(64) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE UNIQUE INDEX wb_product_categories_name ON wb_product_categories (team_id, lower(name));
CREATE TABLE wb_products (id VARCHAR(26) PRIMARY KEY, team_id VARCHAR(26) NOT NULL, category_id VARCHAR(26) NOT NULL, name VARCHAR(255) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE INDEX wb_products_team ON wb_products (team_id);
CREATE INDEX wb_products_category ON wb_products (category_id);
CREATE TABLE wb_product_variants (id VARCHAR(26) PRIMARY KEY, team_id VARCHAR(26) NOT NULL, product_id VARCHAR(26) NOT NULL, name VARCHAR(64) NOT NULL, sku VARCHAR(64) NOT NULL DEFAULT '', position INTEGER NOT NULL CHECK (position >= 0), create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE INDEX wb_product_variants_product ON wb_product_variants (product_id, position);
CREATE UNIQUE INDEX wb_product_variants_sku ON wb_product_variants (team_id, lower(sku)) WHERE sku <> '';
