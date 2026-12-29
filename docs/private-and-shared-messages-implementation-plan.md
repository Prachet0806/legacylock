# Private and shared messages: implementation plan

**Status:** Proposed implementation; no runtime changes have been made for this plan.  
**Product contract:** [Private and shared messages: family use case and design](private-and-shared-messages-user-guide.md). If a detail here conflicts with that guide, resolve the contract before coding.  
**Example family:** Maya, Arjun, Karan, and Anaya; a 2-of-3 family recovery set.

## Outcome and boundaries

Maya can write shared messages for the family and private letters for one named child. Shared messages continue to use the family vault key (VMK), reconstructed with the required number of shares. Each child receives a separate 256-bit private code from Maya; that code opens only that child's letters. Maya's browser escrows those codes under a separate owner key protected by her vault passphrase. A recipient can sign in after release and see shared messages plus their own private letters, with separate unlock controls.

The first release includes late sign-in for people present when the vault released but who never accepted, a release roster with permanent recipient identities, recipient-level authorization, code testing and replacement, and an independent recovery drill. These are dependencies of a usable private-letter feature, not optional follow-ups.

Keep the current format-1 shared message path intact. No recipient key pairs, multi-recipient private letters, family-share recovery of the owner key, post-release recovery from a lost email address, or retroactive late sign-in for vaults released before the roster existed. The server still sees recipient assignment, timing, and ciphertext size. Release is an application access gate, not a cryptographic time lock. Complete old ciphertext/code versions can still be replayed or retained; do not claim cryptographic revocation.

## Current implementation and change map

| Area | Current path | Required change |
| --- | --- | --- |
| Message storage and API | `backend/models/message.py`, `backend/routers/vault.py` accept format 1, plaintext label and 40-byte AES-KW wrapped MEK | Add a strict format-2 variant with recipient, immutable client message ID, content version and 60-byte GCM-wrapped MEK; prevent private plaintext metadata |
| Recipient access | `backend/routers/access.py` lists and fetches every vault message after release | Filter private rows by authenticated beneficiary in **both** list and direct fetch; mask shared labels/categories for `late_claimed` |
| Recipient and auth | `backend/models/beneficiary.py`, `backend/routers/beneficiaries.py`, `backend/routers/beneficiary_login.py`, `backend/deps.py`, `backend/services/sessions.py` | Permanent recipient identity, encrypted code material and revision, late-claim lifecycle, shared sign-in predicate, invalidation on contact edit |
| Release and email | `backend/services/trigger_service.py`, `backend/services/outbox.py` notify accepted people only; jobs check row ID and contact revision | Write a roster and enqueue each roster address in the release transaction; bind jobs to permanent identity and cancel stale pending sends |
| Browser keys and screens | `frontend/lib/crypto.ts`, `frontend/lib/crypto-session.ts`, owner/beneficiary API clients, Vault/People/Recovery/Settings/Security pages | Format-2 crypto and key lifecycle; shared/private editor and recovery paths; code handoff/test/rotation; atomic passphrase rewrap; key-only drill |
| Operations | `backend/ops.py`, `backend/restore_rehearsal.py`, migration and deployment scripts | Recognize format 2, verify a known private fixture, migrate safely and qualify both DB engines |

## Invariants to enforce

1. **Isolation:** a private letter belongs to exactly one `vault_id` and one beneficiary row. Its recipient cannot change on edit. Another beneficiary's direct fetch returns 404; list pagination cannot leak its existence or plaintext metadata. A family VMK or another child's code never opens it.
2. **No server plaintext:** private title, category, tags, save date, text, code, owner key, VMK and shares never enter API bodies as plaintext or appear in logs, audit events, jobs or email. For format 2 the server sets `label = "Private letter"`, `category = NULL`, and `coverage_tags = NULL` (the response renders an empty tag list). It rejects requests containing those fields.
3. **Strict versions:** format 1 remains AES-KW plus AES-GCM. Format 2 uses AES-GCM envelopes and canonical AAD; no fallback between formats. Unknown formats fail closed. Every private save has a fresh MEK, content nonce and key-wrap nonce.
4. **Concurrency:** private edits compare the prior content version and current code revision. Code replacement atomically rewraps every current MEK and the code check, or none. Passphrase change atomically rewraps both VMK and owner key, or neither. Vault release, recipient edits, late claim and notice eligibility use the existing vault lock order.
5. **Release readiness:** finalized family ceremony, current accepted share-holder quorum and current drill remain mandatory for check-in and release, even for private-only vaults. `late_claimed` never contributes to quorum. Both types remain unavailable through recipient message APIs before release.
6. **Permanent recipient identity:** each beneficiary has a random never-copied 128-bit `recipient_instance_id`. The release roster and pending release jobs compare it alongside numeric row ID, normalized email and contact revision. Reusing an integer ID cannot revive an old roster entry.
7. **Notice semantics:** contact edits/removals cancel and clear notices still pending, including a claimed job before its provider attempt starts. A send already started or completed cannot be recalled. The UI states this limit; outbox code and tests must define the exact transition to an in-flight attempt.

## Data model and migration

Create forward-only Alembic revisions after `0010_email_only_delivery.py`; split expand/backfill/constraint work where SQLite table rebuilding or PostgreSQL locking needs it. Make both fresh and upgraded databases pass migration tests.

| Table | Additions and constraints |
| --- | --- |
| `vault` | Nullable `wrapped_owner_key`, `owner_key_kdf_salt`, owner-key format/KDF parameters. Validate 60-byte envelope, 16-byte salt and PBKDF2-SHA256/600,000-round format. The owner key is independently random and never wrapped by VMK. |
| `beneficiary` | Unique, non-null, server-generated `recipient_instance_id` (32 lowercase hex); nullable `wrapped_private_code`, `private_code_check`; non-negative `private_code_revision` (0 before setup, 1 on creation, increment on replacement). Code material is all-or-none and tied to the same vault/recipient. Add `late_claimed` to status constraint. Keep the existing unique `(vault_id,email)` and share-index rules. |
| `vault_message` | Nullable `recipient_id`, `private_message_id` (32 lowercase hex), `content_version` (positive integer), and `code_revision` used at save. Format 1 requires those to be null; format 2 requires them and the fixed plaintext metadata. Unique `(vault_id, private_message_id)` for private rows. Add `(vault_id, recipient_id, id)` index for recipient listing. Decide FK deletion policy explicitly: reject beneficiary deletion while private rows exist; enforce this at DB level as well as API. |
| `release_recipient` | New immutable row keyed by `(vault_id, beneficiary_id)`, with `recipient_instance_id`, normalized release email and `contact_revision`; **no FK to beneficiary**. Write exactly once when release commits; retain on edits/removal for audit. Add uniqueness as needed to prevent duplicate identities in one roster. |
| `delivery_job` | Nullable `recipient_instance_id` for recipient jobs; require it for new release notices. Include the roster email/revision in the already protected payload or another protected field and compare all four release-snapshot values before an attempt. Do not copy a later live address into a queued notice. |
| `auth_challenge` | Store the permanent identity for new beneficiary challenges, especially `late_claim`, plus its contact revision. Distinct purpose and one-use expiry. Preserve compatibility for older login challenges only where safe; invalidate existing challenges during rollout if matching cannot be established. |

Backfill every existing beneficiary with a unique random identity before adding `NOT NULL` and uniqueness. Use collision-safe retry and verify row count plus uniqueness. Existing messages remain format 1; owner and private-code fields remain null until first private setup. Existing released vaults get **no fabricated roster**. Add checks/indexes only after backfill; migration rollback and backup policy follow the repository's deployment process. On SQLite, test the delete/reinsert/same-email/same-numeric-ID case explicitly.

## Browser cryptography contract

Implement format 2 in a distinct module, for example `frontend/lib/private-crypto.ts`, with WebCrypto and no raw key persistence. Publish fixed cross-runtime test vectors for canonical AAD, envelopes and malformed inputs before wiring screens.

| Item | Key and representation | AAD fields after `legacylock-v2` |
| --- | --- | --- |
| Owner key | 32 random bytes; PBKDF2-SHA256 vault-passphrase KEK, independent 16-byte salt, 600,000 rounds; 12-byte nonce + 32-byte encrypted key + 16-byte tag | `owner key`, vault ID |
| Recipient code escrow | 32 random bytes encoded with a distinct prefix and typo checksum; owner-key GCM envelope containing code and recipient name | `private code`, vault ID, numeric recipient ID |
| Code check | Empty plaintext under recipient code; 28-byte envelope | `code check`, vault ID, numeric recipient ID |
| Per-letter MEK | Fresh 32 bytes per save, GCM wrapped by recipient code; 60-byte `wrapped_mek` | `letter key`, vault ID, recipient ID, 32-hex client message ID, decimal content version |
| Letter content | JSON object `{title, category, tags, saved_at, text}`, at most 1 MiB, encrypted with fresh MEK; nonce in exact `{"iv":"<base64>"}` metadata | `private letter`, vault ID, recipient ID, client message ID, content version |

AAD is UTF-8 compact JSON array of text values in exactly that order, with decimal IDs/versions. The browser rebuilds the expected AAD from the selected vault, recipient and message identity; never trust a returned AAD string. The API validates base64, nonce/tag/key lengths, lowercase-hex IDs, exact metadata shape and payload bounds. The browser repeats validation, authenticates the escrowed name against the selected current recipient name before saving, and pre-opens each prepared save. GCM failures show one generic error and no partial plaintext. Use a new random nonce for every encryption, including each rewrap; avoid recoverable short PINs. Handle code copy/print intentionally, clear displayed code and unlocked text on lock, logout, principal change, inactivity and visibility lock, and guard async responses by the session epoch.

The server cannot prove correct cryptographic binding from ciphertext shape. The fixed vectors, browser self-check and independent review cover that boundary. Document replay/omission of a complete old version and retention of old ciphertext as known limits.

## API contract and transactions

Names below are proposed routes; settle exact schemas before implementation and keep current format-1 callers working. For each endpoint specify auth, request/response, `403/404/409/422` behavior, rate limits where relevant, and audit fields without secret values.

| Surface | Contract |
| --- | --- |
| `GET/PUT /vault/crypto-material` | Return optional owner-key envelope/salt with VMK material. A passphrase rewrap `PUT` includes both old-material expected revision and both new wrappers when an owner key exists; reject partial updates and commit atomically. First owner-key creation is a separate compare-and-set bootstrap tied to the current vault material revision, before the first private code. No server-side derivation. |
| `GET/PUT /beneficiaries/{id}/private-code` | Owner only. Get returns the encrypted escrow/check and code revision, never plaintext. Create/replace carries encrypted envelope/check and expected code revision; bootstrap may be combined atomically with initial owner-key creation. Replacement also carries the complete per-letter MEK rewrap batch, each expected message ID/version; validate the batch equals all current private rows and update in one locked transaction. Refuse after release. |
| `POST /vault/messages`, `PUT /vault/messages/{id}` | Discriminated format-1/format-2 request. Format 2 requires current material revision, recipient, client ID, content version, code revision and complete ciphertext/MEK/nonce. Create requires recipient and current code setup; edit requires same recipient/ID, `next version = stored version + 1`, previous version CAS and unchanged current code revision. Reject format-2 plaintext label/category/tags even when null is explicitly supplied. Server writes fixed placeholder. Delete respects existing owner security gates. |
| `GET /vault/messages`, `GET /vault/messages/{id}` | Owner receives type, recipient ID, format-2 client ID/version/code revision and encrypted data as appropriate. Do not return private title/category/tags from plaintext columns. Keep stable pagination and format-1 fields. |
| `GET /access/private-code-check` | Authenticated beneficiary may fetch only their own code-check envelope and numeric vault/recipient IDs **before or after release**. No message titles or content; test runs locally without uploading the code. No code escrow is returned. |
| `GET /access/messages`, `GET /access/messages/{id}` | Require released vault; include all shared rows plus own private rows. Filter before limit/pagination. Return 404 for another recipient's direct ID. For `late_claimed`, mask shared label/category in list and detail, including any auxiliary metadata. Return enough bound IDs/version to verify format 2 locally. |
| `POST /access/login/request`, `POST /access/login/redeem` | Accepted and `late_claimed` entries use ordinary short-lived links. A pending/sent/expired entry can get a `late_claim` link only if released and its row ID, permanent identity, normalized email and revision match the release roster. Keep the same neutral request response for eligible/ineligible email. On redeem, recheck under vault lock, consume one-use token, set `late_claimed`, revoke old invitation and create session in one transaction. |
| Invitation accept/invite | Pre-release acceptance remains `accepted`. Redeeming a pre-release invitation after release requires roster match and yields `late_claimed`; a fresh owner-issued invitation after release is the only explicit changed-address path. Both invalidate old links and cannot add release quorum. Refuse re-invite for `accepted` or `late_claimed`. |
| Recipient edit/delete | Email edit increments contact revision, revokes sessions/links, cancels and clears pending notices, and resets status. Delete refuses while private letters exist; otherwise revokes and cancels. Both warn the owner about pending-notice loss after release; the immutable roster stays. Name changes trigger client-side escrowed-name confirmation before subsequent private saves. |

Centralize a predicate for `accepted OR late_claimed` in beneficiary authorization, refresh and ordinary login. Keep readiness/quorum on `accepted` only. All recipient mutations, release and late claims follow vault → recipient → credential lock order and use DB constraints/CAS as the final race guard. Do not use a client-supplied recipient identity as proof of authorization.

### Release roster and delivery boundary

In `release_locked`, after readiness passes and under the existing vault lock, snapshot **every** live beneficiary into `release_recipient`, set triggered state, create the release business event and queue one notice per snapshot address. Commit once; if any roster row or job fails, release must roll back. Idempotent retries must not duplicate roster rows or jobs. Existing released vaults remain rosterless.

Extend the outbox so `released` jobs compare beneficiary row ID, `recipient_instance_id`, normalized email and contact revision against the immutable roster and current row at the final pre-attempt eligibility check. A mismatch or removal cancels the job and clears encrypted payload. Recipient edit/delete also cancels still-pending jobs. Define a persisted attempt-start boundary: immediately before the provider call, recheck eligibility and mark the attempt under a lock/conditional state transition. A contact change committed before that boundary must prevent sending; once the provider call has started, cancellation is best effort and the UI must not promise retraction. Cover crash/retry/unknown-provider-outcome handling without duplicate or redirected email.

## Owner and recipient screens

| Screen | Work |
| --- | --- |
| `frontend/app/vault/page.tsx` | Add Shared/Private choice, recipient picker, encrypted title/content editor, locked/opened states by format, immutable-recipient edit behavior and code revision conflict handling. Split components to keep the current shared path readable. On first private save, require the accepted lost-email warning and suggest a second entry/address. After save, show current release readiness including accepted-share count. |
| `frontend/app/beneficiaries/page.tsx` | Show invitation, code-created, code-tested and current-share states separately. Owner can reveal/copy/print a code while unlocked, rotate it with an explicit old-copy warning, and see an unaccepted-private-letter warning. Before post-release contact edit/removal explain pending notice cancellation and in-flight limit. Show `late_claimed` as “Signed in after release.” |
| Recipient access and `frontend/app/recovery/page.tsx` | Keep invitation acceptance independent of code setup. Add **Test my code** to the authenticated recipient path before release; it fetches only the check envelope. After release present Shared messages and Private messages for you as independent sections. Shared requires k shares; private requires own code. No v1 fallback for a private failure. Mask shared metadata for `late_claimed`. |
| `frontend/app/settings/security/page.tsx` | Change drill from “decrypt latest message” to local reconstruction and equality with the unlocked VMK. A private-only vault can pass. Show current generation/assignment/material revision and report only existing non-secret drill facts. |
| `frontend/app/settings/page.tsx` | Rewrap both VMK and owner key with fresh salts/nonces in one material update. Explain if the material revision invalidates an earlier drill and guide Maya to run it again. Handle vaults without an owner key. |
| API/session modules | Extend `frontend/lib/api/owner.ts` and `beneficiary.ts` with discriminated response types; extend `crypto-session.ts` or a tightly coupled private-key session with the same vault/principal/revision/epoch bindings and clearing behavior. Never persist raw code or owner key to storage. |

## Delivery order and gates

Each phase ends with a reviewable diff and the specified gate before the next phase. Keep the private authoring UI disabled until all security and recovery gates pass.

| Phase | Deliverable | Exit gate |
| --- | --- | --- |
| 0. Contract and fixtures | Freeze v2 JSON/AAD/envelope schema, error states, route shapes, outbox attempt boundary, accessibility copy and Maya's 2-of-3 scenario. Produce fixed crypto vectors and a synthetic restore fixture. | Independent implementation reviewer can build client/server from the contract without guessing; product copy includes lost-email and unretractable-send limits. |
| 1. Schema and compatibility | Migrations, models, recipient-identity backfill, format-2 constraints, release roster and job/challenge identity fields. | Upgrade and fresh installs pass on SQLite and PostgreSQL; old format-1 vaults and released vaults still behave as before; ID-reuse test passes. |
| 2. Authorization and release | Recipient-scoped list/detail, shared metadata masking, roster transaction, late-claim invitation/login/refresh/session rules, outbox cancellation. | Backend tests prove no cross-recipient fetch, no pre-release access, no late quorum, atomic roster/release, and stale notice prevention including ID reuse and send/edit races. |
| 3. Crypto and private APIs | Browser v2 module, owner-key bootstrap, code escrow/check/rotation, format-2 CRUD/CAS, atomic passphrase rewrap and strict schemas. | Fixed vectors and tamper/swap tests pass; interrupted rotation/rewrap leaves old state readable; concurrent edit and rotation conflict safely. |
| 4. Owner/recipient UX | Vault/People/Recovery/Settings/Security flows, warnings, handoff and local test, key lifetime cleanup and readiness messaging. | Maya can write before acceptance, two accepted current share holders can release, and each child can test/open only their own letter. Private-only drill passes. Keyboard and mobile flows remain usable. |
| 5. Operations and launch | Inventory/restore rehearsal updates, network-boundary tests, migrations/preflight/deploy qualification, security review, staged enablement. | Restore fixture opens both formats, no secret appears in captured network/log/email, local suites and hosted DB qualification pass, independent crypto review findings are resolved or explicitly accepted before real-family enablement. |

Phases 2 and 3 may be developed in parallel only after phase 0's schema is frozen; neither is a launchable private-message slice on its own. Preserve every existing shared-message test as a regression gate.

## Test matrix

Use the existing backend API tests, frontend crypto/Playwright tests and deployment checks; add tests where they protect a distinct failure mode rather than mirroring implementation.

| Boundary | Cases to prove |
| --- | --- |
| Crypto | Known-answer vector; exact base64/nonce/tag/MEK lengths; wrong purpose, vault, recipient, message ID, version, name and modified ciphertext fail; two identical saves differ; format-1/2 crossover fails; no plaintext on GCM failure. |
| Message/auth | Each child lists shared plus own private only; direct foreign ID 404; filter before pagination; fixed private placeholder and no metadata leakage; private immutable recipient; version and code-revision CAS; no recipient access before release. |
| Rotation/rewrap | All current letters open under new code and none under old code; stale editor rejected; concurrent letter edit forces full rotation retry; DB failure rolls back entire rewrap; passphrase update rewraps both keys or neither. Old copied ciphertext remains a documented limitation. |
| Readiness/release | Newest-private and private-only drill; fewer than k accepted current share holders blocks check-in/manual/scheduled release; enough accepted adults allows private-only child recipients; roster/job insert failure rolls back trigger; retry does not duplicate notices. |
| Late claim | Never-accepted roster member can request/redeem after release only; accepted and late-claimed links/session refresh work; late claim does not count toward quorum; pre-release invite redeemed after release is late; changed/back-changed email, removed/readded row, reused SQLite ID, post-release addition, expired/used/wrong-purpose link all fail neutrally; fresh owner-authorized invite to changed address succeeds. |
| Outbox | Pending notice canceled and payload cleared on edit/removal/identity mismatch; provider not called if change wins before attempt start; in-flight attempt not described as retractable; release hold, retry lease, uncertain outcome and restored DB quarantine behavior remain correct. |
| E2E and operations | Maya's full setup, handoff, code test, letter write, drill, check-in/release, three distinct recipient recovery paths, mobile/keyboard use; `ops.py` recognizes v2; restore rehearsal decrypts a known private fixture without putting fixture secrets in production data; captured API traffic has no raw secrets or private metadata. |

## Rollout, review and effort

1. Back up the target database, run expand/backfill/constraint migrations, and deploy readers that tolerate old null fields before enabling writes. Validate row counts, uniqueness and migration revision on the actual PostgreSQL deployment. Do not backfill a roster for an already released vault.
2. Run focused crypto/auth tests, full backend/frontend suites, SQLite and PostgreSQL migration tests, restore rehearsal, outbox race tests and the repository's production qualification/preflight gates. Local SQLite passing is not evidence that Neon/PostgreSQL or hosted CI passed.
3. Enable private authoring behind a server-controlled flag only after recipient filtering, recovery and release code are present. Exercise a synthetic family in staging, including a queued notice canceled on address edit. Monitor conflict/failed-decrypt/late-claim/outbox states with metadata-only telemetry.
4. Obtain an independent cryptographic and access-control review before enabling for real families. Resolve critical findings, document accepted replay/lost-email/in-flight-email limits, and verify the mandatory first-letter lost-email confirmation. If the feature must be disabled after data exists, keep format-2 **reading** and recovery available; a flag may stop new writes but must not strand existing letters.

Rough implementation estimate for one engineer familiar with this repository: contract and fixtures 2–3 days; schema/backfill 3–5; authorization/release/outbox 6–10; crypto and private APIs 7–12; UI and recipient flows 7–11; tests, operations and rollout 5–9. **Total: about 30–50 engineer days**, plus independent review and any resulting changes. The main schedule uncertainty is race-safe outbox cancellation, migration behavior across SQLite/PostgreSQL, and security-review findings. Treat the estimate as planning input, not a launch date.

## Definition of done

The guide's completion checks all pass, existing format-1 behavior remains compatible, release and late sign-in follow the immutable roster rules, pending notices obey the stated cancellation boundary, restore and deployment gates pass on the target database, and the independent review is complete. Update the user guide and operational runbook with any contract changes discovered during implementation before enabling private letters for real families.
