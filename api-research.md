# Order API — Menu Builder Research

Analysis of the PHP/MySQL backend at `D:\webticians\` (deployed to `onlineorder.pk` — see [sftp.json](../admin_panel_api/.vscode/sftp.json)). Focus is what a **menu-builder** UI needs to know to render, edit, and sync menus.

> Note: The `D:\webticians\admin_panel_api\order_apis\*` tree is a set of empty stub folders. The real source lives under `D:\webticians\<domain>\*.php`.

---

## 1. Stack & conventions

- **Language:** PHP 8 (procedural), MySQLi.
- **Hosting:** Hostinger shared (`145.79.28.193`, FTP deploy from `.vscode/sftp.json`).
- **DB:** `u524742803_orderdb`, credentials hard-coded in [db/db_connection.php](../db/db_connection.php). Charset forced to `utf8mb4`. 4-retry reconnect loop with 503 JSON on failure.
- **IDs:** UUID v4 strings, generated server-side by [commons/generate_uuid.php](../commons/generate_uuid.php) — the menu-builder must **not** send its own IDs on create.
- **Timezone:** `Asia/Karachi` set on every entry file.
- **CORS:** `Access-Control-Allow-Origin: *` everywhere; browser client can call directly.
- **Auth:** None on the menu endpoints. `outletId` is trusted from query string. (`auth/admin/login.php` exists but nothing is enforced downstream.)
- **Response shape:**
  ```json
  { "success": true|false, "message": "...", "data": ..., ... }
  ```
  A few endpoints (e.g. `category_detail.php`) instead return the resource directly without a wrapper — see [Endpoints](#3-endpoints).
- **Input:** JSON body via `php://input`, plus `$_GET` for routing IDs. Content-Type headers are not validated.
- **Errors:** Most failures return HTTP 200 with `success:false` in the body. Only DB-down (503) and a few `get_pos_menu`/`duplicate_menu` paths use real HTTP codes.

---

## 2. Base URLs & routing

There is no router. Each `.php` file is its own endpoint under the domain root, keeping the folder path:

```
https://<host>/menu/get_categories.php?outletId=...
https://<host>/menu/add_product.php?outletId=...&categoryId=...
https://<host>/images/upload_image.php
```

Method rules are declarative in `Access-Control-Allow-Methods` but rarely enforced in code — e.g. `add_categories.php` advertises POST-only but doesn't reject GET. Treat the advertised method as the contract.

---

## 3. Endpoints

### 3.1 Categories

| Method | Path | Query | Body | Purpose |
|---|---|---|---|---|
| POST | `menu/add_categories.php` | `outletId` | `{name, type, status?, image_url?, timings?}` | Create category (auto-assigns `position = count+1`) |
| POST/PUT | `menu/update_category.php` | `categoryId` | any subset of category columns + optional `timings` | Full-column-name update; overwrites timings when sent |
| GET | `menu/get_categories.php` | `outletId` | – | List categories with `product_count` and grouped `timings` per day |
| GET | `menu/category_detail.php` | `categoryId` | – | Single category incl. timings. **Returns bare object, no wrapper** |
| DELETE/GET | `menu/delete_category.php` | `categoryId` | – | Hard delete |

**Timings shape (both add & update):**
```json
{
  "timings": {
    "MONDAY":  [{ "opening": "09:00", "closing": "23:59" }],
    "TUESDAY": [{ "opening": "09:00", "closing": "14:00" },
                { "opening": "18:00", "closing": "23:00" }]
  }
}
```
Sentinel: sending `"24 Hours"` for either bound normalizes to `00:00–23:59`.

### 3.2 Products

| Method | Path | Query | Body | Purpose |
|---|---|---|---|---|
| POST | `menu/add_product.php` | `outletId`, `categoryId` | see below | Create product + attach existing modifiers |
| POST | `menu/update_product.php` | `productId` | partial | Update fields; if `modifiers` present, replaces the whole set |
| GET | `menu/get_products.php` | `outletId` **or** `categoryId` | – | Flat product list |
| GET | `menu/product_detail.php` | `productId` | – | Product + `modifiers[]` (each with `options[]`) |
| DELETE/GET | `menu/delete_product.php` | `productId` | – | Hard delete |

**Product body:**
```json
{
  "name": "Zinger Burger",
  "description": "Crispy chicken fillet",
  "imageUrl": "uploads/product/zinger.webp",
  "status": "active",
  "price_delivery":   750,
  "price_collection": 700,
  "price_dinein":     700,
  "modifiers": [
    {
      "modifier_id": "existing-outlet-modifier-uuid",
      "name": "Add-ons",
      "selection_type": "single|multiple",
      "min_select": 0,
      "max_select": 2,
      "position": 1
    }
  ]
}
```
- `modifier_id` **must reference an existing outlet-level modifier** (see 3.3). Options are not created here — they come from the parent modifier.
- Update path uses `display_name` instead of `name` for attached modifiers — inconsistent with create.
- `min_select` / `max_select` are optional; blank → SQL `NULL` (no cap).

### 3.3 Modifiers (outlet-level, reusable)

| Method | Path | Query | Body | Purpose |
|---|---|---|---|---|
| POST | `menu/add_modifier.php` | `outletId`, `modifierId?` | `{name, options: [...]}` | Upsert modifier + diff-based option upsert (deletes options absent from payload) |
| GET | `menu/get_outlet_modifiers.php` | `outletId` | – | All modifiers with options, keyed on modifier |
| DELETE/POST | `menu/delete_modifier.php` | `modifierId` | – | Refuses if attached to any `product_modifiers` row |

**Options entry:**
```json
{ "option_id": "uuid-or-omit", "name": "Extra Cheese", "price": 150, "position": 1 }
```

### 3.4 POS full-menu sync

`GET|POST menu/get_pos_menu.php?outletId=...` (also honors `syncToken=` or `If-None-Match:` header).

Returns a bundled snapshot for local caching in POS/Drift:
```jsonc
{
  "success": true,
  "outlet_id": "...",
  "not_modified": false,
  "sync_token": "<sha256>",
  "server_time": "2026-07-31T22:49:00+05:00",
  "counts": { "categories": n, "products": n, ... },
  "data": {
    "categories":        [...],
    "category_timings":  [...],
    "products":          [...],
    "modifiers":         [...],
    "modifier_options":  [...],
    "product_modifiers": [...]
  }
}
```
- `sync_token` = SHA-256 of the serialized `data`. Re-send it as `If-None-Match` and the endpoint returns `not_modified:true, data:null`.
- **Menu builder should use this to detect staleness** rather than polling every collection.

### 3.5 Menu duplication (outlet → outlet)

`POST menu/duplicate_menu.php` with body:
```json
{ "source_outlet_id": "...", "target_outlet_id": "...", "replace_existing": false }
```
- Enforces same `partner_id` on both outlets when the `outlets` table has that column.
- If target has data and `replace_existing=false` → error. If `true`, wipes and refills.
- Regenerates every UUID; keeps names, prices, timings, images, modifier attachments.

### 3.6 Images

`POST images/upload_image.php` (multipart/form-data):
- Fields: `image` (file), `type` in `product | category | partner_banner | *` (anything else → partner logo), `entity_id`.
- Allowed extensions: `jpg jpeg png webp`. No size cap in code.
- Writes to `../../uploads/<type>/<slug>[-N].<ext>` and, in the same call, updates the corresponding row's `image` column (or inserts a `partner_banners` row).
- Response returns the stored relative `path` (e.g. `uploads/product/pizza.webp`). Menu builder should store **that string** in the entity's `image` field.

### 3.7 Outlet context (for the builder shell)

`GET outlets/admin/outlet_details.php?outletId=...` returns the outlet, social links, `timings`, and `deliveryTimings`. Useful for the builder header (outlet name, open state).

---

## 4. Inferred data model

Derived from the SQL in the endpoints — the schema file is not in the tree.

```sql
categories(
  category_id  CHAR(36) PK,
  outlet_id    CHAR(36),
  name         VARCHAR,
  type         VARCHAR,       -- app-defined enum, stored as string
  status       VARCHAR,       -- 'active' | (others)
  image        VARCHAR,       -- relative path in /uploads/...
  position     INT
)

category_timings(
  id           CHAR(36) PK,
  category_id  CHAR(36) FK,
  day          ENUM('MONDAY'..'SUNDAY'),
  opening      TIME,
  closing      TIME
)

products(
  product_id       CHAR(36) PK,
  outlet_id        CHAR(36),
  category_id      CHAR(36) FK,
  name             VARCHAR,
  description      TEXT,
  price_delivery   DECIMAL,
  price_collection DECIMAL,
  price_dinein     DECIMAL,
  image            VARCHAR,
  status           VARCHAR,
  position         INT
)

modifiers(                    -- outlet-scoped, reused across products
  modifier_id  CHAR(36) PK,
  outlet_id    CHAR(36),
  name         VARCHAR
)

modifier_options(
  option_id    CHAR(36) PK,
  modifier_id  CHAR(36) FK,   -- ON DELETE CASCADE (inferred from delete flow)
  name         VARCHAR,
  price        DECIMAL,
  position     INT
)

product_modifiers(            -- attach outlet-modifier to a product
  id             INT AUTOINCREMENT? (returned in product_detail),
  modifier_id    CHAR(36) FK,
  product_id     CHAR(36) FK,
  display_name   VARCHAR,     -- per-product label override
  selection_type ENUM('single','multiple'),
  min_select     INT NULL,
  max_select     INT NULL,
  position       INT
)
```

Ordering within a scope is always driven by the `position` column; the builder should send `position` on drag-reorder.

---

## 5. Client-side flows

### 5.1 Initial load
1. `outlets/admin/outlet_details.php` for the header + hours.
2. `menu/get_pos_menu.php` for the whole menu in one request. Cache the response + `sync_token` locally.
3. Render categories → products → attached modifiers by joining locally on `category_id`, `product_id`, `modifier_id`.

### 5.2 Reordering
Call `menu/update_product.php` (or `menu/update_category.php`) with just `{ "position": N }` for each moved item. There is no bulk-reorder endpoint.

### 5.3 Editing modifiers
Modifiers are **outlet-global**. A change ripples to every product that references them. To customize per product, only `display_name`, `selection_type`, `min_select`, `max_select`, `position` can differ (stored on `product_modifiers`).

### 5.4 Image workflow
1. Create the entity first (product/category) to get its `entity_id`.
2. `POST images/upload_image.php` with `type=product|category` and `entity_id`.
3. The endpoint updates the entity's `image` column server-side; no follow-up PATCH needed.

### 5.5 Duplicating a menu to a new outlet
Single call to `menu/duplicate_menu.php`. Confirm with the user before setting `replace_existing:true` — it is a hard wipe of the target's categories/products/modifiers.

---

## 6. Gotchas the menu builder must handle

- **SQL injection everywhere.** `mysqli_real_escape_string` is used in some places but the parameters are still interpolated into raw SQL strings. Fine for the builder to know: don't rely on server-side validation of enum values — validate on the client too.
- **No auth.** Anyone with `outletId` can mutate the menu. If the builder is public-facing, layer auth in front (reverse proxy, session cookie check, etc.).
- **Inconsistent method routing.** Deletes accept GET; POSTs read `$_GET` for identifiers. Send exactly what the endpoint reads.
- **Inconsistent field names between create and update on product modifiers** — create uses `name`, update uses `display_name`. Wrap this in a client-side adapter.
- **`update_category.php` has a subtle bug**: `... implode(", ", $fields) . "WHERE category_id ..."` is missing a leading space. Currently works because MySQL tolerates `'value'WHERE`, but if a field value ever ends without a quoted terminator (it always is quoted here, so fine) this is fragile.
- **`add_categories.php` inserts `position` as a quoted string** (`'$position'`) into what is almost certainly an INT column — MySQL silently casts.
- **Product options are only editable through the parent modifier.** The commented-out per-product option blocks in `add_product.php` / `update_product.php` are dead code.
- **No pagination** on any list endpoint. For large menus, the builder should virtualize the list client-side.
- **Deletes are hard deletes.** No soft-delete or archive. Confirm destructive UI actions in the builder.
- **`get_categories.php` uses raw string interpolation for `outletId`.** All responses set `no-store` cache headers — the client's own HTTP cache won't save round-trips.
- **`get_pos_menu.php` returns the entire menu.** Bandwidth grows linearly with outlet size; the `sync_token` short-circuit is the only optimization. Use it.

---

## 7. Endpoint quick-reference table

| Domain | File | Method (declared) | Key inputs |
|---|---|---|---|
| Categories | [add_categories.php](../menu/add_categories.php) | POST | `?outletId`, JSON body |
| Categories | [update_category.php](../menu/update_category.php) | POST/PUT | `?categoryId`, JSON body |
| Categories | [get_categories.php](../menu/get_categories.php) | GET | `?outletId` |
| Categories | [category_detail.php](../menu/category_detail.php) | GET | `?categoryId` |
| Categories | [delete_category.php](../menu/delete_category.php) | GET | `?categoryId` |
| Products | [add_product.php](../menu/add_product.php) | POST | `?outletId&categoryId`, JSON body |
| Products | [update_product.php](../menu/update_product.php) | POST | `?productId`, JSON body |
| Products | [get_products.php](../menu/get_products.php) | GET | `?outletId` **or** `?categoryId` |
| Products | [product_detail.php](../menu/product_detail.php) | GET | `?productId` |
| Products | [delete_product.php](../menu/delete_product.php) | GET | `?productId` |
| Modifiers | [add_modifier.php](../menu/add_modifier.php) | POST | `?outletId[&modifierId]`, JSON body |
| Modifiers | [get_outlet_modifiers.php](../menu/get_outlet_modifiers.php) | GET | `?outletId` |
| Modifiers | [delete_modifier.php](../menu/delete_modifier.php) | POST/DELETE | `?modifierId` |
| Sync | [get_pos_menu.php](../menu/get_pos_menu.php) | GET/POST | `?outletId[&syncToken]` |
| Copy | [duplicate_menu.php](../menu/duplicate_menu.php) | POST | JSON body |
| Images | [upload_image.php](../images/upload_image.php) | POST (multipart) | `image`, `type`, `entity_id` |
| Outlet | [outlet_details.php](../outlets/admin/outlet_details.php) | GET | `?outletId` |
