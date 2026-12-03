# PressBoard

Shop management for apparel decorators who work with team dealers. Work orders
come in, invoices go out, and rush requests happen on the shop's terms.

First shop: **Go For Effect** (contract decorator for the Alli Sports dealers).

## Milestone 1 (this branch)

A working app on sample data, with no outside services yet:

- **Sign-in and roles.** Owner, staff and sales rep. Row level security in the
  database decides what each person can see.
- **Today** (owner and staff): shop load for the next 10 working days, a
  "Needs you" list, and the orders board with a dealer filter.
- **Order page:** step an order from review to paid, with an activity history.
- **Capacity calendar:** owners mark days open, limited, full or closed. Staff
  can view but not change it.
- **Rep pages (phone-first):** My orders, booking a date with the shop's rush
  rules, a slot hold, and approving a proof or asking for changes.

Coming next: the email inbox and work-order reader (milestone 2), then
QuickBooks invoicing, proof images and notifications (milestone 3).

## Stack

- Next.js 16 (App Router, TypeScript, Tailwind CSS 4), Manrope font
- Supabase: Postgres, Auth, row level security
- Hosted on Vercel

Cache Components is turned off in `next.config.ts` on purpose: every screen
reads the signed-in user's session and live shop data.

## Run it locally

```bash
npm ci
cp .env.example .env.local   # then fill in the values
npm run dev
```

### Environment

| Variable | What it is |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable key (safe in the browser) |
| `NEXT_PUBLIC_DEMO_PASSWORD` | Demo only. Shows one-click demo sign-in buttons. Leave unset for a real shop. |

## Database

Migrations live in `supabase/migrations` and run in order:

1. `core_schema`: shops, rules, customers (dealers), contacts (reps),
   memberships, orders, items, history, capacity days, slot holds
2. `row_level_security`: who can see and change what
3. `rep_proof_actions`: lets a rep approve or comment on their own proof
4. `order_billing_dates`: when each order shipped, was invoiced and was paid,
   stamped automatically whenever its stage changes

### Demo data

Run these in order. Dates are relative to the day they run.

- `supabase/seed/demo_data.sql` creates the Go For Effect demo shop and the
  orders in the shop now.
- `supabase/seed/demo_history.sql` adds three months of invoiced and paid
  orders, so the Orders page has history.
- `supabase/seed/demo_users.template.sql` creates the demo sign-ins. Replace
  `__DEMO_PASSWORD__` before running it, and never commit the real password.

| Sign-in | Role |
| --- | --- |
| frances@example.com, karl@example.com | Owner |
| jamie@example.com | Staff |
| marcus@example.com (Baker's), dana@example.com (First Team) | Sales rep |

## Local development (no live data touched)

The live demo runs on the production Supabase project. New work runs against a
local Supabase in Docker instead, so nothing reaches the live database:

1. Start Docker, then the local stack (images come from Docker Hub):
   `SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io npx supabase start`
   It applies every migration and loads `demo_data.sql` and `demo_history.sql`.
2. Add the demo sign-ins: run `demo_users.template.sql` with your demo password
   against `postgresql://postgres:postgres@127.0.0.1:54322/postgres`.
3. Create `.env.development.local` (git-ignored) with the local API URL and
   publishable key that `supabase start` prints, plus `NEXT_PUBLIC_DEMO_PASSWORD`.
   `next dev` reads it before `.env.local`, so the dev server uses the local stack.

## Work order reader (milestone 2)

Scanned or uploaded work orders are read by Claude (`claude-opus-5-5`) into a
draft order that a person checks before it becomes an order
(`src/lib/intake`, `src/app/(shop)/intake`). It needs `ANTHROPIC_API_KEY` on
the server, or `CLAUDE_API_KEY` (the name Claude Code cloud sessions use);
without either, scans upload fine and can be filled in by hand.

To measure accuracy, render the sample work orders and run the check (a few
cents per work order):

    node scripts/work-orders/render.mjs
    npx tsx --conditions=react-server scripts/work-orders/eval.mts

Add real dealer work orders to `scripts/work-orders/fixtures.mjs` as they
come in. `vercel.json` keeps the `milestone-2` branch from deploying while
the live demo is in review.

## Code map

- `src/app/(shop)`: owner and staff screens and their server actions
- `src/app/(rep)`: sales rep screens and their server actions
- `src/lib/dal.ts`: reads the session and routes people by role
- `src/lib/booking.ts`: the booking rules (standard, rush, full)
- `src/lib/theme.ts`: white-label colors with automatic readable text
- `src/proxy.ts`: refreshes the session and sends signed-out visitors to /login
