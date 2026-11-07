# Paddle billing integration

## Current state

The API supports a tenant-owner checkout request for Essentials or Professional
and a Paddle webhook endpoint. Checkout is disabled by default. The current
workspace has no Paddle sandbox catalog IDs, API key, or webhook signing secret,
so checkout and provider fulfillment have not been exercised end to end.

Paid entitlements are not yet enforced. Keep `PADDLE_CHECKOUT_ENABLED=false`
until plan-specific access rules and sandbox lifecycle regressions are complete.
Setting it to `true` permits Paddle to charge customers. Do not set it for a live
account while those gates are open.

## Sandbox setup when ready

Create monthly USD recurring prices in the Paddle sandbox for Essentials and
Professional, then configure these values in the deployment's secret manager or
local ignored `.env` file:

```dotenv
PADDLE_CHECKOUT_ENABLED=false
PADDLE_ENVIRONMENT=sandbox
PADDLE_API_KEY=<sandbox API key with price.read and transaction.write>
PADDLE_WEBHOOK_SECRET=<notification destination secret>
PADDLE_PRICE_ID_ESSENTIALS=pri_...
PADDLE_PRICE_ID_PROFESSIONAL=pri_...
PADDLE_CHECKOUT_HOST=
```

Use a public HTTPS notification destination at `/v1/webhooks/paddle` subscribed
to `transaction.completed`, `subscription.updated`, and `subscription.canceled`.
The handler verifies the Paddle signature over the untouched request body with a
five-second timestamp tolerance, deduplicates event IDs, and matches the paid
transaction to a server-created checkout, tenant, plan, and configured price.
Before creating the transaction, the API reads the configured catalog price and
requires an active USD monthly price of $35.00 for Essentials or $240.00 for
Professional. This also requires the Paddle API key's `price.read` permission.
The checkout URL is accepted only over HTTPS on a Paddle host or an explicitly
configured checkout host. Browser return URLs do not activate a subscription.

For a local sandbox walkthrough, first add plan-specific server enforcement and
disposable signed webhook tests. Then set `PADDLE_CHECKOUT_ENABLED=true` only with
sandbox values, restart the API, sign in as a verified workspace owner, and open
**Usage & billing**. Start a test checkout, complete it with Paddle's sandbox
payment method, and confirm the dashboard changes only after the webhook arrives.
Replay the same signed webhook and confirm it is idempotent; alter the body, use
the wrong price/transaction/checkout ID, and send a stale timestamp to confirm
they are rejected. Do not test with a real customer or live Paddle credentials.

## Remaining gates

- Define and enforce what each paid plan actually unlocks and its hard limits.
- Add disposable database-backed webhook cases for valid completion, wrong tenant,
  wrong plan/price/transaction, duplicate IDs, out-of-order lifecycle events,
  cancellation, and suspended access.
- Complete a real Paddle sandbox checkout and webhook simulator run.
- Define refunds, chargebacks, grace periods, cancellation timing, upgrades,
  downgrades, tax behavior, customer support, and retention policy before launch.
- Keep live checkout off until the above and independent security review pass.

## Paddle references

- [Create a transaction](https://developer.paddle.com/api-reference/transactions/create-transaction/)
- [Verify webhook signatures](https://developer.paddle.com/webhooks/about/signature-verification/)
- [transaction.completed event](https://developer.paddle.com/webhooks/transactions/transaction-completed/)
- [Provision access from subscription webhooks](https://developer.paddle.com/build/subscriptions/provision-access-webhooks/)
