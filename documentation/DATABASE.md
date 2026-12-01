# SELVANTA — Database Architecture (PostgreSQL + Prisma)

## Rules

- All schema changes must be applied through Prisma migrations (`services/api/prisma/migrations`).
- Never manually alter staging or production PostgreSQL tables outside migrations.
- Store all monetary values in paise using PostgreSQL `BIGINT` (`BigInt` in Prisma). Serialize to/from base-10 integer strings at JSON boundaries.
- Scope every merchant query by verified `storeId`.

## Planned Migration Sequence

| Migration | Tables                                               |
| --------- | ---------------------------------------------------- |
| 001       | `users`, `stores`, `store_members`                   |
| 002       | `plans`, `plan_features`, `subscriptions`            |
| 003       | `store_domains`, `store_settings`                    |
| 004       | `themes`, `store_themes`, `store_pages`              |
| 005       | `categories`, `products`, `product_images`           |
| 006       | `product_variants`, `inventories`, `stock_movements` |
| 007       | `customers`, `customer_addresses`                    |
| 008       | `carts`, `cart_items`                                |
| 009       | `orders`, `order_items`, `order_status_history`      |
| 010       | `payment_accounts`, `payments`, `payment_webhooks`   |
| 011       | `coupons`, `coupon_usages`                           |
| 012       | `invoices`, `subscription_payments`                  |
| 013       | `notifications`, `audit_logs`                        |
| 014       | `shipments`, `shipment_events`                       |

The initial core schema foundation (`User`, `Store`, `StoreMember`, `Category`, `Product`, `ProductVariant`, `Inventory`, `Customer`, `Order`) is configured in `services/api/prisma/schema.prisma`.
