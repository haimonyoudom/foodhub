# Week 10 Practice — Schema, Indexes and Query Plans

## Part B — Data Model (ER Diagram & Denormalisation)

```mermaid
erDiagram
    CUSTOMERS ||--o{ ORDERS : places
    RESTAURANTS ||--o{ MENU_ITEMS : offers
    RESTAURANTS ||--o{ ORDERS : receives
    ORDERS ||--|{ ORDER_ITEMS : contains
    MENU_ITEMS ||--o{ ORDER_ITEMS : referenced_by
    ORDERS ||--o| DELIVERIES : has
    RIDERS ||--o{ DELIVERIES : assigned_to

    CUSTOMERS {
        bigint id PK
        text name
        text phone
    }
    RESTAURANTS {
        bigint id PK
        text name
        text area
    }
    MENU_ITEMS {
        bigint id PK
        bigint restaurant_id FK
        text name
        int price_cents
    }
    ORDERS {
        bigint id PK
        bigint customer_id FK "indexed"
        bigint restaurant_id FK "indexed"
        text restaurant_name "denormalised snapshot"
        text status "indexed"
        int total_cents
        timestamptz created_at "indexed"
    }
    ORDER_ITEMS {
        bigint id PK
        bigint order_id FK
        bigint menu_item_id FK
        int quantity
        int unit_price_cents "denormalised snapshot"
    }
    RIDERS {
        bigint id PK
        text name
        text status
    }
    DELIVERIES {
        bigint id PK
        bigint order_id FK
        bigint rider_id FK "indexed"
        text status
        timestamptz picked_up_at
        timestamptz delivered_at
    }
```

| Item | Answer |
|---|---|
| **Where you denormalise** | Copy `restaurant_name` onto `orders` (and `unit_price_cents` onto `order_items`). |
| **Why (which query it helps, or why the copy must not change)** | **1. Query performance:** Customer order history (`SELECT ... FROM orders WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 20`) can display the restaurant name without joining `restaurants`.<br>**2. Historical immutability:** If a restaurant renames itself or changes menu prices later, past order receipts must keep the name and price that were valid at the time the order was placed. |

---

## Part C — Make Queries Fast

> **Note:** Replace `[paste ms]` with your local `EXPLAIN ANALYZE` execution times from `psql` if you need exact numbers from your machine.

| Query | Plan before | Time before | Index added and plan after | Time after |
|---|---|---|---|---|
| **1. Customer history**<br>`WHERE customer_id = 4242 ORDER BY created_at DESC LIMIT 20` | `Seq Scan on orders` + `Sort` (top-N heapsort) | `[paste ms]` | `CREATE INDEX idx_orders_cust_created ON orders (customer_id, created_at DESC);`<br>`Index Scan using idx_orders_cust_created` (no sort needed) | `[paste ms]` |
| **2. Restaurant active orders**<br>`WHERE restaurant_id = 77 AND status IN ('PLACED','COOKING') ORDER BY created_at` | `Seq Scan on orders` + `Sort` | `[paste ms]` | `CREATE INDEX idx_orders_rest_active ON orders (restaurant_id, created_at) WHERE status IN ('PLACED','COOKING');` *(or `(restaurant_id, status, created_at)`)*<br>`Index Scan` using partial index | `[paste ms]` |
| **3. OFFSET vs keyset**<br>`OFFSET 100000 LIMIT 20` vs `WHERE id < :last_seen_id ORDER BY id DESC LIMIT 20` | `Index Scan` / `Seq Scan` scanning & discarding 100,000 rows | `[paste ms]` | Keyset uses `Index Scan Backward using orders_pkey` jumping straight to `:last_seen_id` and reading only 20 rows | `[paste ms]` |

### Query 1: `(customer_id)` vs `(customer_id, created_at DESC)`
`(customer_id, created_at DESC)` is better. With only `(customer_id)`, PostgreSQL still has to fetch all matching rows for that customer and **sort** them by `created_at DESC` before taking 20. With the composite index `(customer_id, created_at DESC)`, the rows are already stored in `created_at DESC` order inside each `customer_id`, so PostgreSQL reads the first 20 matching index entries and stops immediately (**no Sort node**).

### Insert cost of 3 indexes (100,000 rows)

| Insert 100,000 rows | Time | Slowdown |
|---|---|---|
| **Before adding indexes** | `[paste ms]` | 1× (baseline) |
| **After adding 3 indexes** | `[paste ms]` | ~2×–4× slower (every `INSERT` must update the heap + all 3 B-tree indexes) |

---

## Part D — Isolation Levels

| Question | Answer |
|---|---|
| **Read committed: final value, and which update was lost** | Final value = **initial + 50**. Session 1's `+ 100` update was **lost** because Session 2 computed `<value read earlier> + 50` from its stale read before Session 1 committed, and overwrote Session 1's committed value. |
| **Repeatable read: error in session 2, and what the app must do** | Session 2 fails on `UPDATE` with **`ERROR: could not serialize access due to concurrent update`**. The application must **roll back and retry** the entire transaction from the beginning (with a fresh `SELECT`). |
| **`SELECT ... FOR UPDATE`: how did session 2 behave?** | Session 2 **blocked (waited)** on the `SELECT ... FOR UPDATE` row lock until Session 1 committed. Once Session 1 committed, Session 2 acquired the lock, read the **updated** value (`+ 100`), and added `50` on top (`+ 150` total), preventing the lost update. |

---

## Stretch — PostgreSQL Adapter (`PostgresOrderRepository`)

- Installed `pg` and `@types/pg` in `foodhub-api/package.json`.
- Created `foodhub-api/src/ordering/postgres-order.repository.ts` implementing `OrderRepository` and `OnModuleDestroy`.
- Switched `ORDER_REPOSITORY` in `foodhub-api/src/ordering/ordering.module.ts` to `PostgresOrderRepository`.
- **Why nothing in `OrdersService` changed:** `OrdersService` depends only on the `OrderRepository` port (interface + `ORDER_REPOSITORY` injection token), not on any concrete storage class. Swapping `InMemoryOrderRepository` for `PostgresOrderRepository` only changes the adapter binding in `OrderingModule`.
