# Exit codes

For script authors: what the process exit means.

| Code | Meaning | Stdout holds |
|---|---|---|
| `0` | Success | The documented JSON shape for the command |
| `1` | Failure | `{ error, code, remediation }` |

`code` matches the SDK taxonomy: `INVALID_DOMAIN`, `INVALID_AMOUNT`, `ATTESTATION_TIMEOUT`, `TRUSTLINE_MISSING`, `TRUSTLINE_CREATION_FAILED`, `MINT_FAILED`, `REPLAY_TRANSFER`, `INVALID_ADDRESS`.

Argument errors use the same shape and exit `1`:

| `code` | Cause |
|---|---|
| `UNKNOWN_COMMAND` | The subcommand is not one of `init`, `verify`, `listen`, `domains` |
| `UNKNOWN_OPTION` | A flag the command does not accept |
| `MISSING_OPTION_VALUE` | A flag that takes a value was given none |
| `UNEXPECTED_ARGUMENT` | An extra positional argument |
| `INVALID_ARGUMENT` | `listen`: `--limit`, `--poll-interval` or `--rate-limit` is not a positive integer |
| `INVALID_OPTION_VALUE` | `verify`: `--max-retries` or `--poll-interval` is not a positive integer |
| `INTERNAL_ERROR` | An unexpected failure. This is a bug, so report it |

Run `anchor-cctp <subcommand> --help` to print usage on stderr (exit `0`). Counts and intervals (`--limit`, `--rate-limit`, `--max-retries`, `--poll-interval`) must be positive integers: `0`, negatives, decimals and text are rejected before any work starts. A domain flag (`--domain`, `--source-domain`) that is not an integer returns `INVALID_DOMAIN` with the value you passed.

Each failure includes a `remediation` string with the next step. Example: trustline missing suggests you add a trustline first or pass creation with a cap at 2 XLM. Show that string to the operator and log the full object for audit.

Next: [init](./init) if you publish anchor metadata.
