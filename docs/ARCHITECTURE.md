# Architecture

## Overview

```
Website widget ─┐
WhatsApp        │ signed      ┌─────────────── Next.js app ───────────────┐
Messenger       ├─ webhooks ─▶│ API routes   Dashboard   Admin   Landing  │
Instagram       │             │      │            │                       │
Telegram, email ┘             │      ▼            ▼                       │
                              │  src/server: conversations, AI agent,     │
                              │  knowledge, CRM, automations, billing     │
                              └──────┬───────────────────────┬────────────┘
                                     ▼                       ▼
                         PostgreSQL + pgvector      AI providers, SMTP,
                         data, search, job queue    payment providers, S3
                                     ▲
                              worker / cron tick
```

One codebase and one database. Web servers hold no state, so more can be added behind a load balancer.

| Choice | Reason |
|---|---|
| PostgreSQL row-level security for tenant isolation | A forgotten `where` clause cannot leak another business's data |
| Job queue in PostgreSQL (`FOR UPDATE SKIP LOCKED`), no Redis | One service less to run. Move to a dedicated queue if jobs exceed a few hundred per second |
| Exact vector search within one business, no vector index | A business has thousands of passages, not millions, and an approximate index loses results when filtered by tenant |
| Our own subscription engine; payment companies only take the money | No single provider covers every African country, and plans must behave the same whichever is used |
| Server actions for the dashboard, HTTP routes for outside callers | Fewer endpoints to secure |

## Code layout

| Path | Contents |
|---|---|
| `src/app` | Pages and HTTP routes |
| `src/actions` | Dashboard mutations. Each declares its minimum role and input schema, and is audited |
| `src/server` | Business logic. `ai/`, `knowledge/`, `channels/`, `billing/`, `jobs/` |
| `src/components` | `ui/` primitives, `app/` product components |
| `prisma` | Schema, migration with security policies, seed |
| `tests` | `unit`, `integration` (real database), `e2e` (real browser) |

## Tenant isolation

`withTenant(workspaceId, fn)` opens a transaction, sets `app.workspace_id` and switches to the `asa_tenant` role. Policies on every tenant table compare against that setting for reads and writes. The role can only read billing and usage tables and can only append to the audit log.

`systemDb` skips the policies. Only background jobs, webhooks and the platform admin area use it. In review, treat a new use of `systemDb` as security-sensitive.

A signed-in user who is not a member of a workspace gets a 404.

### Roles

| | Staff | Manager | Admin | Owner |
|---|---|---|---|---|
| Inbox, leads, customers, orders | ✓ | ✓ | ✓ | ✓ |
| Knowledge, catalog, automations, approvals, recommendations | | ✓ | ✓ | ✓ |
| Agents, channels, team, settings | | | ✓ | ✓ |
| Billing, deleting agents or the workspace | | | | ✓ |

Every member of a workspace can read its conversations. Each view is logged once an hour per person and conversation, and administrators see the log in Settings. Platform administrators have no screen that shows conversations. They manage accounts, plans, health and support tickets. Someone with direct database access can still read message text, so limit who has it.

## Database

`prisma/schema.prisma` is the reference. The main groups:

| Group | Tables |
|---|---|
| Accounts | `User`, `Session`, `Account`, `Verification`, `Workspace`, `Membership`, `Invitation` |
| Agent | `Agent`, `KnowledgeSource` → `KnowledgeChunk` (text, `tsvector`, `vector(1536)`), `Product`, `Channel` |
| Conversations | `Contact` → `ContactIdentity`, `Conversation` → `Message`, `Note` |
| Sales | `Lead` → `LeadEvent`, `FollowUp`, `Quotation`, `Order`, `Booking` |
| Automation | `Automation` → `AutomationRun`, `Notification`, `Insight` |
| Billing | `Plan` → `PlanPrice` (country and currency), `Subscription`, `Invoice`, `UsageCounter` |
| Platform | `AiModel`, `AiCall`, `Job`, `WebhookEvent`, `SystemError`, `AuditLog`, `SupportTicket`, `PlatformSetting`, `RateLimit`, `AuthRateLimit` |

Money is stored in minor units with a currency code. AI cost is stored in US dollars.

## How a reply is made

1. The message is saved, plan limits are checked, and a `message.reply` job is queued.
2. The router picks a fast or a smart model from the message's length and content. If a provider fails, it tries the next one, but never after a tool has changed something.
3. The system prompt holds the platform rules, then the business's instructions. Customer text, documents and tool results are marked as data, and markup that imitates our own tags is neutralised.
4. The model calls tools until it can answer, within a fixed number of steps.
5. The reply is saved under a row lock, only if the conversation still belongs to the AI. If a person took over in the meantime, the reply is discarded.
6. A second, cheap call records topic, intent, sentiment, complaint status and how well the documents support the answer.

### Tools

| Tool | Effect | Guard |
|---|---|---|
| `search_knowledge`, `search_products` | Read | Approved, active items of this business |
| `get_order_status` | Read | Own orders, or order number plus matching contact detail; rate limited |
| `get_bookings` | Read | This customer's bookings |
| `capture_lead` | Creates or updates a lead | Validated contact details |
| `create_quotation`, `create_draft_order` | Creates a **draft** | Prices come from the catalog, never from the model. Staff confirm |
| `request_booking` | Creates a **request** | Staff confirm |
| `schedule_follow_up` | Queues one message | Customer must have agreed |
| `report_unanswered`, `request_human` | Records a gap, or hands over | |

There is no tool for refunds, payments, discounts or deletion, so no prompt can trigger one.

### Prompt injection and hostile documents

Uploads are checked by content, size and page count. Text that looks like instructions to an AI puts the source on hold until a manager approves it. Website import refuses private and internal addresses, including after redirects. The real protection is the previous section: even a fully misled model can only call tools that are harmless or need staff confirmation.

## Conversation states

| State | Who answers |
|---|---|
| `AI` | The agent |
| `WAITING` | Nobody yet. Staff have been notified and the agent is silent |
| `HUMAN` | A named staff member. The agent and automations are silent |
| `RESOLVED` | The customer's next message reopens it with the agent |

A conversation returns to the AI when staff hand it back, or after the idle time set in Settings (off by default). If the customer is still waiting at that moment, the agent answers.

## HTTP API

Dashboard changes go through server actions, not public endpoints.

| Endpoint | Caller | Authentication |
|---|---|---|
| `GET /widget.js`, `GET /embed/{key}` | Business websites | Public key, optional domain allow-list |
| `POST /api/widget/{key}/session` | Chat window | Public key, rate limited; returns a visitor token |
| `GET`, `POST /api/widget/{key}/messages` | Chat window | Visitor token |
| `GET /api/app/{workspace}/pulse` | Dashboard live updates | Session and membership |
| `GET /api/app/{workspace}/export` | Data export | Session, Admin or above |
| `/api/auth/*` | Sign-in | Better Auth |
| `GET`, `POST /api/webhooks/meta` | Meta | `X-Hub-Signature-256` |
| `POST /api/webhooks/telegram/{channel}` | Telegram | Secret token header |
| `POST /api/webhooks/email/{channel}` | Your mail relay | `X-Signature`, see below |
| `POST /api/webhooks/payments/{provider}` | Payment companies | Provider signature. The payment is then checked with the provider's API |
| `GET /api/cron/tick` | Cron | `Authorization: Bearer CRON_SECRET` |
| `GET /api/health` | Monitoring | None |

Webhook events are stored by their external ID, so a repeated delivery is processed once.

**Incoming email.** Send `POST` with this JSON and `X-Signature: hex(HMAC-SHA256(channel secret, raw body))`:

```json
{ "messageId": "<abc@mail>", "from": "ama@example.com", "name": "Ama", "subject": "Delivery", "text": "Do you deliver to Tema?" }
```

## Automations

A trigger (new lead, stage change, complaint, idle conversation, paid order and others), optional conditions, then actions. Runs are recorded and each event fires an automation once. Customer messages, quotations and draft orders wait for a manager's approval, on every plan, unless an administrator set that automation to run without it. Marketing messages need the customer's consent, and automated messages stop while staff hold the conversation.

## Billing

- A new owner's first workspace gets a 14-day Growth trial, then moves to Free.
- Upgrades apply once paid. Downgrades apply at the end of the period.
- An invoice closes only after the provider's API confirms the amount and currency.
- Unpaid renewals get 3 days' grace, then the workspace moves to Free. Nothing is deleted.
- Past the plan's limit the agent stops and staff are told, unless the owner switched on paid overage.

## Design system

Bricolage Grotesque for headings, Figtree for text, one deep green for actions. Colours are CSS variables in `src/app/globals.css` with separate light and dark values. Status is always written as well as coloured. Chart colours are checked for colour blindness, and each chart has a table view. The browser tests fail on WCAG A/AA violations found by axe, or if any page is wider than a 360 px phone.

## Operations

**Monitoring.** Poll `/api/health`. Admin → System health lists errors, failed jobs and queue age.

**Backups.** Use your host's point-in-time recovery, or at least a nightly dump stored somewhere else:

```bash
pg_dump --format=custom "$DATABASE_URL" > asa-$(date +%F).dump
pg_restore --clean --if-exists --no-owner --dbname "$RESTORE_URL" asa-2026-01-31.dump
```

A new server needs the `asa_tenant` role before a restore: run `CREATE ROLE asa_tenant NOLOGIN; GRANT asa_tenant TO CURRENT_USER;`. Back up the file bucket and `APP_ENCRYPTION_KEY` separately. Practise a restore every quarter.

**Retention.** Each workspace chooses how long to keep conversations. Hourly maintenance deletes older ones, along with old test chats, webhook records and errors.

## Limits to know about

- Fixed-window rate limits and the job queue share the main database.
- Text recognition covers English scans. Other languages need their Tesseract data added.
- Without an OpenAI or Gemini key, search matches words, not meaning.
- Flutterwave invoices are paid by hand each month.

## Roadmap

| Phase | Scope | State |
|---|---|---|
| 1. Core | Accounts, workspaces, isolation, agents, knowledge, website chat | Built |
| 2. Sales | CRM, catalog, quotations, orders, bookings, handover, automations | Built |
| 3. Business | Plans, payments, analytics, platform admin | Built |
| 4. Channels | WhatsApp, Messenger, Instagram, Telegram, email | Built; needs a trial with real accounts |
| 5. Launch | Live provider tests, local prices, legal pages, load test, outside security review | Next |
| 6. Growth | Voice notes, WhatsApp catalog messages, shop and calendar integrations, dashboard in French, Swahili and Portuguese, public API | Later |
