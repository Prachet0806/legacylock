# LegacyLock

*legacylock*

**Live:** [legacylock.tech](https://legacylock.tech)

**[Try the demo](https://legacylock.tech/demo)**: one click opens a sample vault, with no account needed. It uses the real screens and real encryption, but sample data that stays in your browser. Reloading the page ends the demo.

A digital-legacy vault where **the server never holds a usable vault key**. Messages are encrypted in the browser; recovery requires separately held Shamir shares (2-of-3 by default). A beneficiary can fetch ciphertext only after owner-authorized or missed-heartbeat release, governed by a serialized state machine.

![Owner overview: the vault is active, with the next check-in date, message count and recovery shares](docs/images/legacylock-home.png)

```mermaid
stateDiagram-v2
  [*] --> ACTIVE
  ACTIVE --> GRACE: missed armed heartbeat
  GRACE --> ACTIVE: owner check-in
  GRACE --> TRIGGERED: release deadline
  ACTIVE --> TRIGGERED: owner-authorized release
  TRIGGERED --> [*]: terminal production release
```

**Screenshots** (sample data)

| | |
| --- | --- |
| ![Sign-in page for vault owners](docs/images/legacylock-sign-in.png) Sign in | ![Encrypted messages grouped by category](docs/images/legacylock-messages.png) Encrypted messages |
| ![Trusted people with their recovery shares and invitation status](docs/images/legacylock-trusted-people.png) Trusted people | ![Check-in deadline and the active, grace and release stages](docs/images/legacylock-check-in.png) Check-in plan |
| ![Recovery readiness checklist and recovery drill](docs/images/legacylock-readiness.png) Recovery readiness | |

**What's different**

- **Vault secrets stay in the browser.** Passphrases, plaintext, unwrapped keys, and recovery shares never reach application APIs. *Tradeoff: losing a recovery quorum can make data unrecoverable; labels, emails, and timing remain server-visible.*
- **Release cannot race.** Eligibility writers and release transitions serialize on the vault status row; production release is terminal.
- **Notifications leave durable evidence.** Audit and delivery intent are staged in the mutation transaction. Leased sending, provider idempotency, retries, and dead-letter records make failures inspectable; provider acceptance does not prove inbox delivery.
- **Sessions are split.** Owner and beneficiary cookies use independent revocable families with refresh rotation and replay detection.

**What the server can and cannot see**

| The server can see | The server cannot see |
| --- | --- |
| Account email and login password during authentication (the stored credential is an Argon2 password hash) | Vault passphrases |
| Labels, categories, beneficiary contact details and assignments | Plaintext message content |
| Heartbeat and release state, timestamps, audit records, and delivery status | Unwrapped vault/message keys or raw Shamir recovery shares |
| Message ciphertext, wrapped VMKs/MEKs, and cryptographic metadata | Decrypted vault content after it is unlocked in the browser |

**Evidence:** 22 backend test modules, including PostgreSQL race tests built on Alembic migrations; Playwright browser workflows and CI. The selected hosted footprint is Vercel, Render Free, and Neon Free.

**Out of scope:** Protection against malicious delivery of the application's JavaScript.

See [development and verification](docs/DEVELOPMENT.md) for local setup and test commands, and [deployment requirements](DEPLOY.md) for cutover and release gates.

## Current behavior

- Initial key setup is an inactive draft until all generated shares are acknowledged and the complete wrapping bundle/policy finalizes atomically. Restarting a draft generates fresh shares. Initialized vaults cannot run destructive setup again.
- Passphrase changes rewrap the same vault key with a new salt and expected material revision. Existing messages and shares continue to work. Resharing uses a replacement ceremony and retains the existing key; old quorums remain able to reconstruct it.
- A check-in explicitly arms heartbeat release. All eligibility writers and release transitions serialize on the vault status row. Grace starts at the missed deadline. Production release is terminal; creation/editing/key changes stop, while owner reading, export and deletion remain available.
- Registration requires an operator invitation code and email verification. Enrolled beneficiaries can request fresh, single-use email sign-in links without the original invitation or browser cookies. Before release they see waiting status without ciphertext access.
- Owner and beneficiary cookies represent independent revocable session families. Refresh rotates once, uses cross-tab exclusion where supported and detects replay. Logout and recipient contact replacement invalidate the corresponding authorization.
- Business mutations stage durable audit and delivery intent in the same transaction. In the selected Free deployment, the in-process scheduler leases and sends email with provider idempotency, retries and dead-letter evidence; the optional paid topology runs this in a separate worker. Provider acceptance does not prove inbox delivery.
- Readiness separates initialization, finalized ceremony, current accepted share assignments, explicit arming and owner-reported local drill evidence. Assignment does not prove share possession or independent recovery.
