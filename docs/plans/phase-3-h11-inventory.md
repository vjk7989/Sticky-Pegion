# Phase 3 H11: Inventory

Follows `docs/plans/phase-3-h10-recruiting.md`. Base master 1461a2e2. Branch `ci/h11-inventory`. Server paths are relative to `workbench/server/`, web paths to `webapp/workbench/src/`. Inventory is self-contained: it touches no H8, H9 or H10 store file.

## 1. Decisions (user, 2026-12-19)
- D1 Any team member edits, through `teamAccess` (as ADR-119/126). No `isTeamAdmin`.
- D2 Categories are a flat list.
- D3 SKU on variants only, optional (`""`), unique per team ignoring case when not empty (partial unique index; clash = 409 "sku already used").
- D4 A product needs a category of the same team (checked `FOR SHARE`); deleting a category with products = 409.

Planner decisions:
- No price, description, attributes or stock. The variant name carries e.g. "16 GB".
- Category `name` 1-64, unique per team ignoring case; clash 409 via `metaErr(err,"category")`.
- Product `name` 1-255 (not unique), `category_id`, `variants` never null, ordered by position, whole list replaced via `PUT /products/{id}` (as vacancy stages); kept variants keep ids.
- Variant `name` 1-64 unique within product ignoring case; `sku` 0-64; 0-50 variants (`maxVariants = 50`).
- No `created_by` columns.
- Delete: category with products → 409 "category has products"; product → 204, variants deleted in same tx.
- Sorts: categories and products `ORDER BY lower(name) COLLATE "C", id` (LIMIT 1000 / 2000); variants `ORDER BY product_id, position`.
- UI: one product `/inventory` "Inventory", 10th after Recruiting, icon `icon-archive-outline` (mapped in `map_a_l.json`; no `package*`, `cube*`, `tag*`, `barcode*`, `shape*`, `store*`, `warehouse*`). Tabs Products | Categories (local state).
- One migration `000010_inventory`.

## 2. Migration `store/migrations/000010_inventory.up.sql` (no BEGIN/COMMIT, no FKs, LF)
```sql
CREATE TABLE wb_product_categories (id VARCHAR(26) PRIMARY KEY, team_id VARCHAR(26) NOT NULL, name VARCHAR(64) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE UNIQUE INDEX wb_product_categories_name ON wb_product_categories (team_id, lower(name));
CREATE TABLE wb_products (id VARCHAR(26) PRIMARY KEY, team_id VARCHAR(26) NOT NULL, category_id VARCHAR(26) NOT NULL, name VARCHAR(255) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE INDEX wb_products_team ON wb_products (team_id);
CREATE INDEX wb_products_category ON wb_products (category_id);
CREATE TABLE wb_product_variants (id VARCHAR(26) PRIMARY KEY, team_id VARCHAR(26) NOT NULL, product_id VARCHAR(26) NOT NULL, name VARCHAR(64) NOT NULL, sku VARCHAR(64) NOT NULL DEFAULT '', position INTEGER NOT NULL CHECK (position >= 0), create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE INDEX wb_product_variants_product ON wb_product_variants (product_id, position);
CREATE UNIQUE INDEX wb_product_variants_sku ON wb_product_variants (team_id, lower(sku)) WHERE sku <> '';
```

## 3. API
Base `/plugins/com.stickypigeon.workbench/api/v1`. snake_case JSON, strict decode, 64 KiB bodies.

Shapes: `ProductCategory {id, team_id, name, create_at, update_at}`; `ProductVariant {id, product_id, name, sku, position}`; `Product {id, team_id, category_id, name, variants, create_at, update_at}`.

| Method, path | Body | Success | Errors |
|---|---|---|---|
| GET `/teams/{team_id}/product-categories` | — | 200 ProductCategory[] | 400, 403 |
| POST `/teams/{team_id}/product-categories` | `{name}` | 201 | 400; 409 name used |
| PATCH `/product-categories/{category_id}` | `{name}` | 200 | 400, 404; 409 name used |
| DELETE `/product-categories/{category_id}` | — | 204 | 404; 409 has products |
| GET `/teams/{team_id}/products` | — | 200 Product[] | 400, 403 |
| POST `/teams/{team_id}/products` | `{name, category_id, variants:[{name, sku}]}` (variant ids ignored) | 201 | 400 (bad/foreign category, duplicate variant name or sku in body); 409 sku used |
| PUT `/products/{product_id}` | `{name, category_id, variants:[{id ("" = new), name, sku}]}`, full replace | 200 | 400 (also foreign or repeated variant id); 404; 409 sku used |
| DELETE `/products/{product_id}` | — | 204 (variants deleted in same tx) | 404 |

Check order: team routes `teamAccess` → `decodeBodyLimit(w,r,&b,true,64<<10)` → store → `writeStoreError`. By-id routes `validPathID` → load (404) → `teamAccess(row.TeamID)` (403). Tests use `model.NewId()` for ids.

## 4. Verify commands
- V-GO-STORE: `cd /g/saas-run/mattermost/workbench/server && export GOCACHE=G:/gocache GOTMPDIR=G:/gotmp GOFLAGS=-p=1 TMP=G:/gotmp TEMP=G:/gotmp && go vet ./... && go test ./store -count=1 -timeout 30m` (+ `gofmt -l` on new/changed files)
- V-GO-API: same env, `go vet ./... && go test . -count=1`
- V-GO (heavy): same env, `go vet ./... && go test ./... -count=1 -timeout 30m`
- V-JEST `<pattern>`: `cd /g/saas-run/mattermost/webapp && export PATH=/c/Users/vijay/AppData/Roaming/nvm/v24.11.1:$PATH TZ=UTC; npm run check-types -w workbench && npm run test -w workbench -- --ci <pattern>`
- V-WEB (heavy): same, `npm run check-types -w workbench && npm run check -w workbench && npm run test -w workbench -- --ci`
- V-ICON (heavy): `cd /g/saas-run/mattermost/webapp/channels && export PATH=/c/Users/vijay/AppData/Roaming/nvm/v24.11.1:$PATH TZ=UTC; npx jest --ci src/sp_icons/used_classes_mapped.test.ts`
- V-MAP: `cd /g/saas-run/mattermost && for f in 000010_inventory.up.sql product_categories.go products.go api_product_categories.go api_products.go inventory_store.ts inventory_main.tsx products_tab.tsx categories_tab.tsx; do grep -q "$f" docs/codebase-map/workbench.md || echo "MISSING $f"; done; grep -q "registers ten products" docs/codebase-map/workbench.md && echo MAP-OK`
- Heavy steps one at a time. `eslint --fix` from `webapp/workbench`.

## 5. Sub-tasks
| ID | Dev | Files | Deps | Size | Verify |
|---|---|---|---|---|---|
| H11.1 | A | `store/migrations/000010_inventory.up.sql` + store-test pins | — | M | V-GO-STORE |
| H11.2 | A | `store/product_categories.go` | H11.1 | S | V-GO-STORE |
| H11.3 | A | `store/products.go` | H11.2 | L | V-GO-STORE |
| H11.4 | C | `api_product_categories.go`, `api.go`, `plugin.go` | H11.2 | S | V-GO-API |
| H11.5 | C | `api_products.go`, `api.go`, `plugin.go` | H11.3, H11.4 | M | V-GO-API |
| H11.6 | D | `types.ts`, `client.ts` | — | S | V-JEST `client` |
| H11.7 | D | `inventory_store.ts` | H11.6 | M | V-JEST `inventory_store` |
| H11.8 | B | `components/products_tab.tsx` | H11.7 | L | V-JEST `products_tab` + V-ICON |
| H11.9 | C | `components/categories_tab.tsx` | H11.7 | M | V-JEST `categories_tab` + V-ICON |
| H11.10 | D | `components/inventory_main.tsx` | H11.8, H11.9 | S | V-JEST `inventory_main` + V-ICON |
| H11.11 | D | `index.tsx` + product pins | H11.10 | M | V-WEB + V-ICON |
| H11.12 | B | `docs/codebase-map/workbench.md` | H11.5, H11.11 | S | V-MAP |
| H11.R | orch. | whole suites, push, draft PR | all | — | V-GO, V-WEB, V-ICON, V-MAP one at a time |
| H11.V100 | 1 agent | `verify/h11_*.check.mjs` (7 new) | H11.R | M | `100x verify run` → 41/41 |

### Exact edit notes

**H11.1** Write §2 verbatim (LF). Pins:
- Append `, 10` to `[]int64{1, 2, 3, 4, 5, 6, 7, 8, 9}` at `store/meta_test.go:31,33`, `store/meta_edge_test.go:836`, `store/calendars_edge_test.go:585,609`, `store/refs_edge_test.go:511,522`, `store/contacts_hr_migration_test.go:42`, `store/funnels_edge_test.go:79`.
- `EqualValues(t, 9, max)` → `10` at `store/contacts_hr_migration_test.go:35`, `store/funnels_edge_test.go:82`, `store/recruiting_migration_test.go:21`.
- `int64(9)` → `int64(10)` at `store/docs_edge_test.go:1142`.
- Do NOT touch `recruiting_migration_test.go:23-24` (version 9 recorded once stays true), `migrate_edge_test.go:75`, `migrate_test.go`, `docs_test.go:361`, or `verify/`.
- AC: max version 10, second `Migrate` no-op; position CHECK rejects -1; category name index rejects "Tools" next to "tools" in one team, allows across teams; sku index rejects case-insensitive duplicate in one team, allows across teams, allows many `''`. Add `store/inventory_migration_test.go` for these.

**H11.2 `store/product_categories.go`** (shape of `store/departments.go:13-58,124-151,246-273`, no parent/head/tree):
- `ProductCategory{ID, TeamID, Name string; CreateAt, UpdateAt int64}` snake json; `categoryCols = "id, team_id, name, create_at, update_at"`, `categoryLimit = 1000`.
- `ListCategories(ctx, teamID)`: `ORDER BY lower(name) COLLATE "C", id LIMIT $2`; never nil.
- `GetCategory`: no row → `ErrNotFound` via `notFoundIf`.
- `CreateCategory(ctx, c)`: `model.IsValidId(TeamID)`, `contactText("name", c.Name, 1, 64)`, INSERT; error via `retryable(metaErr(err, "category"))`.
- `RenameCategory(ctx, id, name)`: same validation, `UPDATE … SET name, update_at … RETURNING` categoryCols, `notFoundIf` + `metaErr`.
- `DeleteCategory(ctx, id)` one tx: `SELECT team_id … FOR UPDATE` (404) → `SELECT 1 FROM wb_products WHERE category_id=$1 LIMIT 1` → if row `fmt.Errorf("%w: category has products", ErrConflict)` → else DELETE, commit.
- AC: C-collation order (names that sort differently under C vs locale; local DB is English_India.1252, see `vacancies_edge_test`); duplicate name → conflict; NUL → invalid; delete with product → conflict, row stays.

**H11.3 `store/products.go`** (copy `store/vacancies.go`: normalizeVacancy :51-89, lockVacancyDept :91-104, loadVacancyStages :105-130, List :131, Get :156, Create :170-204, Put :218-290, Delete :291):
- `ProductVariant{ID, ProductID, Name, SKU string (json "sku"); Position int}` (team_id written from product, no field). `Product{ID, TeamID, CategoryID, Name string; Variants []*ProductVariant; CreateAt, UpdateAt int64}`. `productLimit = 2000`, `maxVariants = 50`.
- `normalizeProduct`: name `contactText` 1-255; category_id `IsValidId`; 0..50 variants, none nil; variant name 1-64 unique in product by `strings.ToLower`; sku `contactText("sku", …, 0, 64)`, non-empty sku unique in body ignoring case else invalid "sku".
- `lockProductCategory(ctx, q, teamID, catID)`: `SELECT 1 FROM wb_product_categories WHERE id=$1 AND team_id=$2 FOR SHARE`; no row → `invalid("category_id", "must be a category of this team")`.
- `ListProducts`: products query, then variants `product_id = ANY($1)`; never nil, `Variants` never nil.
- `CreateProduct`: one tx, positions 0..n-1.
- `PutProduct(ctx, id, in)`: lock product `FOR UPDATE` → normalize → lock category → load current variants; a kept id must be a distinct current variant else `invalid("variants", …)` → delete removed → `UPDATE wb_product_variants SET sku='' WHERE product_id=$1` (allows SKU swaps) → update kept, insert new → update product row.
- Every variant write maps pq 23505 → `fmt.Errorf("%w: sku already used", ErrConflict)` before `retryable` (copy `store/applications.go:136-142`).
- `DeleteProduct`: tx `FOR UPDATE` (404) → `DELETE FROM wb_product_variants WHERE product_id=$1` → delete product.
- AC: foreign/missing category → invalid; same-team SKU clash across products → conflict, cross-team ok; SKU swap in one PUT ok; kept ids stable, positions 0..n-1; 51 variants invalid, 0 ok; delete removes variants; C-collation order.

**H11.4 `api_product_categories.go`** (copy `api_vacancies.go:13-139`): `productCategoryStore` interface (List/Get/Create/Rename/Delete), `withProductCategories` (503 when nil), `productCategoryAccess`, `categoryBody{Name}`; handlers List/Create/Rename/Delete. `plugin.go`: field `productCategories productCategoryStore` after `applications` (:82); multi-assign at :110 append `, p.productCategories` left and `, st` right. `api.go`: after :146 add `pc := p.withProductCategories` and the category routes.

**H11.5 `api_products.go`**: `productStore`, `withProducts`, `productAccess`, `productBody{Name, CategoryID; Variants []struct{ID, Name, SKU (json "sku")}}` + `.product()`; handlers List/Create/Put/Delete. `plugin.go` field `products productStore` after `productCategories`, extend :110. `api.go`: `pr := p.withProducts` and routes before `return router`.
- AC (H11.4/5): member 2xx; non-member 403; other team's row 403; malformed id 400 before store; unknown field 400; body > 64 KiB rejected; nil store 503; store conflict 409.

**H11.6**: `types.ts` append after :499 `ProductCategory`, `ProductVariant`, `Product`, `ProductInput {name: string; category_id: string; variants: Array<{id?: string; name: string; sku: string}>}`. `client.ts`: add to import at :5; append after :329 `listProductCategories(teamId)`, `createProductCategory(teamId, name)`, `renameProductCategory(id, name)` (PATCH), `deleteProductCategory(id)`, `listProducts(teamId)`, `createProduct(teamId, input)`, `putProduct(id, input)`, `deleteProduct(id)`; every id through `pathSeg` (:81).

**H11.7 `inventory_store.ts`** (copy `recruiting_store.ts:1-81`, no move/optimistic logic): state `{teamId, categories, products, loading, error}`; `useInventory`, `getInventoryState`, `loadInventory(teamId)` (both lists in parallel, stale-team guard), `saveCategory(id|'', name)`, `removeCategory(id)`, `saveProduct(id|'', input)`, `removeProduct(id)` via `mutate` (reloads); pure `productsInCategory(products, categoryId|'all')`.

**H11.8 `components/products_tab.tsx`** (copy `components/vacancies_tab.tsx`: icon :35, VacancyDialog :39-271, stage editor ~:190-245, list :273-380, inline confirm :337): toolbar category `<select>` ("All categories" + each) and "New product" (`plus`), disabled with muted hint "Create a category first." when no categories. Table: Name, Category, Variants count, SKUs (non-empty joined `', '`); Edit (`pencil-outline`), Delete (`trash-can-outline`) with inline confirm; empty "No products yet.". `ProductDialog`: name, category select (default first), variant rows `{key, id, name, sku}` with `chevron-up`, `chevron-down`, remove (`close`), "Add variant" (`plus`); zero rows allowed; submit `saveProduct`; errors in `ErrorBanner` (from `./hr_form_dialog`).

**H11.9 `components/categories_tab.tsx`** (copy `components/departments_tab.tsx` minus tree/head/parent): list name + product count (`productsInCategory`); New (`plus`) and Rename (`pencil-outline`) via `FormDialog` one `name` field; Delete (`trash-can-outline`) inline confirm; 409 in `ErrorBanner`; empty "No categories yet.".

**H11.10 `components/inventory_main.tsx`** (copy `components/recruiting_main.tsx:1-77`): `<h2>` "Inventory"; tabs Products, Categories, default products; on team change `loadInventory`; `<ErrorBanner message={inventory.error}/>`.

**H11.11 `index.tsx`**: import `InventoryMain` after :13; `const InventoryIcon = () => <i className='icon icon-archive-outline'/>;` after :47; after :177 copy the :164-177 block with `'/inventory'`, `<InventoryIcon/>`, `'Inventory'`, `InventoryMain`. Pins:
- `index.test.tsx:28` 9→10
- `index_edge.test.tsx` :114, :134, :301 9→10; :219 18→20; :220 `calls[9]`→`calls[10]`
- `index_contacts_edge.test.tsx:43` 9→10
- `index_crm_edge.test.tsx:46` 9→10 (:51 stays)
- `index_recruiting_edge.test.tsx` :46 title "nine products"→"ten products"; :48 9→10; :108 title "registers 18, Recruiting at indexes 8 and 17"→"registers 20, Recruiting at indexes 8 and 18"; :117 18→20; :120 `bases[17]`→`bases[18]`; :50, :52 stay
- `store_resync_edge.test.ts:384` 9→10
- `components/inbox_main.test.tsx:179` append `'/inventory'`
- `components/inbox_main_edge.test.tsx` :533 "nine"→"ten"; :538 9→10; :539 append `'Inventory'`
- `components/docs_main_edge.test.tsx:461` append `'/inventory'`
- Do NOT touch `docs_main_edge.test.tsx:146`, `docs_nav.test.tsx:172`, `store_meta_edge.test.ts:485`.

**H11.12 map** (`docs/codebase-map/workbench.md`): server rows `api_product_categories.go`, `api_products.go` after the vacancies/applications rows (:41); store rows `migrations/000010_inventory.up.sql` (after :64), `product_categories.go`, `products.go`; :80 "registers nine products (… Recruiting `/recruiting`)" → "registers ten products (… Recruiting `/recruiting`, Inventory `/inventory`)"; rows `inventory_store.ts`, `components/inventory_main.tsx`, `components/products_tab.tsx`, `components/categories_tab.tsx`.

### Guard ACs (checked, not edited)
- `danger_text_edge.test.tsx:296-297` stays 26/25: no new `sp.errorText`, reuse `ErrorBanner`.
- `components/workbench_text_time_icons_edge.test.tsx:662`: no `toLocale*String` in new files.
- Icons only `archive-outline`, `plus`, `pencil-outline`, `trash-can-outline`, `chevron-up`, `chevron-down`, `close`.
- Existing 34 100x rows stay green.
- Run the WHOLE workbench jest suite and whole `./store` package before push.

## 6. Queues and waves
| Dev | Queue |
|---|---|
| A store | H11.1 → H11.2 → H11.3 |
| B products UI, map | H11.8 → H11.12 |
| C API (owns api.go, plugin.go), categories UI | H11.4 → H11.9 → H11.5 |
| D types, client, store, main, index | H11.6 → H11.7 → H11.10 → H11.11 |

Waves: 1 A H11.1 + D H11.6 · 2 A H11.2 + D H11.7 · 3 A H11.3 + C H11.4 + B H11.8 · 4 C H11.9 then H11.5 · 5 D H11.10 · 6 D H11.11 · 7 B H11.12 · 8 H11.R · 9 H11.V100.

## 7. Test-writer focus
- Store: C vs locale collation (`a-b`, `ab`, `Ac`, `_x`); NUL; 64/65 and 255/256 lengths; SKU swap in one PUT; case-insensitive SKU clash; foreign/repeated variant id; concurrent category delete vs product create.
- API: AC above + PATCH with `team_id` → 400.
- Web data: `pathSeg` rejects `.`, `..`, `''`; CSRF header on writes; stale-team guard; error on reject; `productsInCategory('all')`.
- UI: empty states; New product disabled without categories; variant reorder keeps ids; 409 in banner; inline confirm.
- Index: ten products; Inventory index 9, Recruiting 8; called twice registers 20.

## 8. H11.R
V-GO, V-WEB, V-ICON, V-MAP one at a time; push `ci/h11-inventory` with the per-command vjk7989 token; draft PR on vjk7989/Sticky-Pegion per the template; watch workbench-verify, Server CI, Independence, Web App CI, fork-verify. Nothing to github.com/stickypigeon (ADR-058).

## 9. H11.V100 rows (34 → 41)
| id | Guards |
|---|---|
| `h11-team-gate` | every category/product handler calls `teamAccess`/`*Access` before any store call; no `isTeamAdmin` |
| `h11-category-in-team` | `lockProductCategory` checks `team_id` under `FOR SHARE`; Create/Put call it |
| `h11-category-delete-guard` | `DeleteCategory` returns `ErrConflict` when a product references it |
| `h11-variants-with-product` | `DeleteProduct` deletes variants on `tx` before the product; `PutProduct` rejects a foreign variant id |
| `h11-sku-unique` | 000010 keeps partial unique `(team_id, lower(sku)) WHERE sku <> ''`; 23505 → `ErrConflict`; PutProduct clears SKUs first |
| `h11-name-collate-c` | `ListCategories`, `ListProducts` use `ORDER BY lower(name) COLLATE "C", id` |
| `h11-no-stock` | no `wb_stock*`, `wb_warehouse*`, `*movement*` table; no `quantity`/`price` column; no `/stock` or `/warehouses` route |

## 10. ADR candidates (130-135)
130 model (flat categories, required same-team category, variants embedded and replaced via PUT; no price/description/attributes) · 131 SKU on variants, optional, unique per team ignoring case, clear-then-set for swaps · 132 any team member edits · 133 delete rules · 134 one `/inventory` product, 10th, `archive-outline`, ErrorBanner reused · 135 one migration 000010, no FKs, `COLLATE "C"`, stock deferred.

## 11. Risks
2000-product cap truncates silently; category required first (UI hint); SKU conflict message doesn't name the clashing product; 9→10 pins are wide (run whole suites); Dev D is the critical path.
