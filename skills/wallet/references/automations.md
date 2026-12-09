
# DCA & Limit Order Automations

Create recurring swaps (DCA) or conditional one-time swaps (limit orders) that execute automatically via `twak watch`.

**Important:** Automations only execute while a watcher is polling — either a standalone `twak watch` process, or an MCP server started with `twak serve --allow-local-signing --watch`. Without one, rules are saved but never fire. If the watcher is stopped, automations are paused until it is started again.

`automate add` requires exactly one of `--interval` (creates a DCA) or `--price` (creates a limit order) — both or neither is a `VALIDATION_ERROR`. Only EVM chains and Solana are supported; any other chain is rejected with `CHAIN_UNSUPPORTED` ("Use an EVM chain or Solana."). `--amount` must be a positive number. A DCA also needs a limit: `--max-runs`, `--expires`, or both (`VALIDATION_ERROR` otherwise).

Output of `add`: the full automation record (see Storage below; `runCount` starts at 0).

## Create a DCA Automation

Dollar-cost averaging — swap a fixed amount of the source token (`--from`) on a recurring schedule. `--amount` is always denominated in the source token.

```bash
twak automate add \
  --from BNB --to USDC \
  --chain bsc \
  --amount 0.01 \
  --interval 24h \
  --expires 2027-01-31 \
  --json

twak automate add \
  --from ETH --to USDC \
  --chain ethereum \
  --amount 0.005 \
  --interval 1h \
  --max-runs 10 \
  --json
```

Intervals accept `<number><s|m|h|d>` (e.g. `30s`, `5m`, `1h`, `7d`); decimals are allowed and a bare number means seconds. Minimum 60s (`1m`).

## Create a Limit Order

One-time swap that executes when the destination token's USD spot price meets a condition.

`--condition` values:
- `below` (default) — executes when price <= target (buy the dip)
- `above` — executes when price >= target (take profit)

`--price` is the target USD price of the destination token (`--to`). `--amount` is in the source token (`--from`).

```bash
# Buy ETH when it drops below $1800 (spend 100 USDC)
twak automate add \
  --from USDC --to ETH \
  --chain ethereum \
  --amount 100 \
  --price 1800 \
  --json

# Sell BNB for USDT when BNB rises above $700
twak automate add \
  --from BNB --to USDT \
  --chain bsc \
  --amount 0.1 \
  --price 700 \
  --condition above \
  --json
```

## Limits and Other Flags

A DCA needs `--max-runs`, `--expires`, or both. They are optional for a limit order, which runs once.

| Flag | Description |
|------|-------------|
| `--max-runs <n>` | Stop after N executions (a whole number from 1 to 10000 for a DCA). Automation deactivates automatically. |
| `--expires <date>` | Expiry date in ISO 8601 format (e.g. `2027-01-31`), in the future. Automation deactivates after this date. |
| `--chain <chain>` | Chain key (default: `ethereum`). |
| `--json` | Structured JSON output. |

## List Automations

```bash
twak automate list --json
```

Output: array of automation records, each enriched with computed `nextRunAt` (ISO timestamp) and `nextRunIn` (e.g. `in 3h`, `overdue`). Both are populated for DCA automations only and are `null` for limit orders. Text mode marks a rule that is not approved or has a run in progress, and shows why a rule was stopped.

## Pause / Resume / Delete

```bash
twak automate pause <id> --json
twak automate resume <id> --json
twak automate delete <id>
```

`pause`/`resume` output the updated automation record. `delete` emits **no JSON on success** even with `--json` — the confirmation goes to stderr only; errors still emit `{ error, errorCode }` on stdout. Unknown id → `AUTOMATION_NOT_FOUND`.

When a limit order fires, it is deactivated (`active: false`), not deleted — `automate resume <id>` re-arms it.

## Errors

On failure, automate commands emit `{ error, errorCode }` on stdout (with `--json`) and exit with code 1. Error codes:

- `VALIDATION_ERROR` — `--interval`/`--price` both or neither, non-positive `--amount`, interval below 60s, a DCA with neither `--max-runs` nor `--expires`, `--max-runs` not a whole number from 1 to 10000, an invalid or past `--expires` date
- `CHAIN_UNSUPPORTED` — unknown chain, a testnet chain, or a chain swaps cannot start on: twak signs swap transactions on EVM chains and Solana only (add)
- `AUTOMATION_NOT_FOUND` — unknown automation id (delete/pause/resume)

## Execute Automations

Automations run when `twak watch` is active. The watcher polls prices and executes automations whose conditions are met.

```bash
twak watch                    # polls every 60s, executes DCA + limit orders
twak watch --interval 5m     # custom poll interval
twak watch --dry-run         # check conditions without executing
twak watch --json            # structured output
```

`--interval` accepts `<number><s|m|h|d>`; a bare number means seconds. Minimum 5 seconds. `--auto-lock <minutes>` locks the wallet after N minutes of inactivity.

`watch` requires the wallet password to execute swaps. Resolution order: `--password <password>` flag → `TWAK_WALLET_PASSWORD` env var → OS keychain.

### How a run is recorded

- A run is claimed (recorded) before it is signed, so a rule cannot run more often or more times than approved.
- A run that failed before anything was signed is released and tried again on the next tick. A run that may have been sent (the swap result says it was sent, or does not say) stays counted and is not repeated.
- If recording the outcome fails after a swap went through, the rule is stopped (deactivated, approval withdrawn) rather than left due; `automate list` says so. A run claimed more than 15 minutes ago by a process that died also stops the rule.
- A scheduled swap whose USD value cannot be checked is refused, even with `allow-unverified-value` on: the watcher cannot answer the confirmation it would need.

## Running under the MCP server

When driving twak over MCP (`twak serve`), automations created with the `create_automation` action only execute if the server was launched with `--watch` and local signing on (`--allow-local-signing`), and only once the user approved them.

```bash
twak serve --allow-local-signing --watch                      # polls every 60s by default
twak serve --allow-local-signing --watch --watch-interval 5m  # custom poll interval
twak automate approve <id>                                    # approve a rule an agent created
```

Without `--watch` (or a separate `twak watch` process), automations are saved but never fire.

- Automations execute using the local agent wallet; the watcher stays idle in WalletConnect mode, where each swap needs interactive approval.
- To execute a saved automation once immediately, use the `run_automation_now` action. It is not pre-approved: it goes through the signing policy like any swap (`references/limits.md`).
- Automations created through MCP are saved unapproved and stay idle until the user runs `twak automate approve <id>`. Automations created with the CLI are approved when created.
- `create_automation` applies the same rules as the CLI: a DCA needs `maxRuns` (1 to 10000), `expiresAt` (an ISO 8601 date-time in the future), or both, and `intervalMs` is a whole number of at least `60000`. `twak automate approve` checks them too, so a DCA without a limit has to be added again before it can be approved.
- A DCA approved before these rules keeps running if it has no limit (the watcher warns once), but one whose interval is below 60 seconds is skipped, with one warning, until it is added again.
- `twak watch` and `twak serve --watch` on the same twak folder no longer both execute a due rule: the automations file is locked (`automations.lock`).

## Storage

Automations are stored in `automations.json` in the twak folder. A stored automation whose chain is no longer supported is skipped and reported as a warning (stderr for `automate list`, the watcher log). Each entry includes:
- `id` — unique identifier
- `type` — `dca` or `limit`
- `active` — whether the automation is currently enabled
- `fromToken`, `toToken`, `chain`, `amount`
- `intervalMs` (DCA) or `targetPrice` + `condition` (limit)
- `lastRunAt`, `runCount`
- `maxRuns`, `expiresAt` (at least one for a DCA; optional for a limit order)
- `pendingRun` — the run currently claimed, if any
- `lastError` — why the rule was stopped, if it was
