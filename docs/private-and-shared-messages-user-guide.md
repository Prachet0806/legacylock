# Private and shared messages: family use case and design

**Status:** Implemented locally on `optimize`, behind `PRIVATE_AUTHORING_ENABLED=false` by default. Private authoring requires the `0011_private_message_foundation` migration and explicit flag enablement. Existing private-letter reading remains available if authoring is later disabled. This is not yet qualified on the deployment database, and the encryption and access design still needs an independent review before real families use it. The limit on lost email addresses is [accepted for launch](#launch-decision-a-childs-email-address-stops-working), with a required warning.

## Use case: Maya and her three children

Maya wants her sons Arjun and Karan and her daughter Anaya to find important information if she becomes unable to manage it. Some information is for all three children; other messages are personal to one child.

| Message Maya writes | Type | Who can open it after release? |
| --- | --- | --- |
| "Family account and document inventory" | Shared | Any child who obtains two valid shares from the current 2-of-3 recovery set. |
| "A letter for Anaya" | Private to Anaya | Anyone holding Anaya's private code; LegacyLock serves the letter only to Anaya's sign-in. |
| "Instructions for Arjun" | Private to Arjun | The same, with Arjun's private code and sign-in. |
| "A letter for Karan" | Private to Karan | The same, with Karan's private code and sign-in. |

Maya can also reopen every message herself with her vault passphrase until release.

**The promise:** each child can open their own letters, and the other children cannot open them with family shares. A private letter needs only that child's code. It does not also need the family shares, so siblings cannot block it.

Both types become available through LegacyLock only after the vault is released. Release is based on Maya's confirmed manual action or her check-in schedule; it does not establish that she has died or make this a legal will.

## What each person needs

| Person | For shared messages | For private messages |
| --- | --- | --- |
| Maya | Owner login, vault passphrase, and a finalized family recovery setup. | The same vault passphrase. |
| Arjun, Karan, or Anaya | A sign-in link and any two current family shares, collected through the family's own secure handoff. | A sign-in link and their own private code. No family shares and no setup. |

An invitation link, a family share, and a private code are three different things. LegacyLock sends invitations and sign-in links by email. Maya hands over family shares and private codes herself. LegacyLock never emails either one.

## Owner journey: Maya

### 1. Create the shared vault

1. Maya registers with an invitation code, verifies her email, and signs in.
2. In **Vault setup** she chooses **3 total shares** and **2 required shares**, and creates a vault passphrase. Her login password signs her in; the vault passphrase unlocks her keys in the browser. She does not give the passphrase to the children.
3. Her browser creates the family key and three shares. She saves each share and finalizes the setup. If she abandons it, she restarts with fresh shares and discards the old ones.

A vault that will hold only private letters still completes this step, because release depends on it.

### 2. Add the children

1. On **People**, Maya adds each child with their own email address and assigns the share they will receive. For a young child she may use a guardian's address. The guardian then controls that child's sign-in. Each address can appear only once in a vault, so one guardian cannot stand in for two children with the same address.
2. She sends invitations. The children accept them when they can.

Maya does not have to wait for anyone to accept before she writes a letter. She does have to wait before the vault can be released.

#### Release needs enough people who have accepted

**The rule, unchanged from today:** the vault can be released only when at least as many people as the required number of shares (two, in Maya's vault) have accepted their invitations and hold current shares. The same check blocks her check-in, so automatic release cannot be armed either. Private letters do not relax this rule.

**If two of the three children are too young to accept and no guardian has accepted:**

- Maya can write letters and hand over private codes, but nothing can be released, by her or by the schedule.
- If she dies in this state, no message is ever delivered. The children's codes and shares do not help, because LegacyLock never serves the letters.
- The app must say this on **Home**, **People**, and after each saved letter: "Saved, but it cannot be delivered yet. 1 of 2 share holders have accepted." There is no button to override it.

**What Maya should do:** give shares to adults who can accept now, and add young children without a share. A child needs no share to receive a private letter. For example, she can use 2-of-4 shares with two trusted adults, Arjun, and one spare. Any two share holders can then open the shared messages, so she should choose adults she trusts with those.

**After arming, the rule still applies.** Changing a share holder's email address cancels their acceptance and the recovery drill. If that leaves the vault not ready, automatic release stops until Maya repairs it. When her next check-in is overdue, LegacyLock emails her once about the problem. The app must warn her before she saves the new address.

**Why the rule stays:** release cannot be undone. Accepted invitations are the only evidence that enough share holders can be reached. Late sign-in helps the remaining people after a release; it does not count towards allowing one.

### 3. Write messages

1. Maya writes a shared message on **Vault**, or opens **Private letters** from Vault to write to one person.
2. She unlocks the private-letter key with her vault passphrase. The first time, she creates that key, unlocks the vault again, selects Anaya, and creates Anaya's personal code.
3. She writes the title and letter, checks the recipient's name, and saves. Title, category, tags, and text are all encrypted.
4. If the reply to a save is lost, saving again does not store the letter twice.
5. Anaya's list shows generic private-letter entries; the real title appears when Maya opens one. She can reopen, edit, or delete a letter until release. The recipient of a saved letter cannot be changed; she writes a new one instead.

### 4. Hand over the private codes

1. On **Private letters**, Maya selects Anaya and **Show current code** while the vault and private-letter key are unlocked.
2. She gives Anaya the code in person or through another secure channel. Putting it with the family share is convenient, but both can then be lost or copied together.
3. **People** shows two facts for each child with a letter: **Accepted invitation** and **Tested code**. It warns Maya while either is missing.

### 5. Check readiness and arm release

1. Maya runs the recovery drill: she unlocks her vault, then enters two current family shares. The browser checks that they rebuild the same family key. No sample message is needed.
2. She sets her check-in interval and grace period on **Heartbeat**, then checks in. The first check-in arms automatic release.
3. She keeps checking in. A check-in during grace returns the vault to active. She can also release the vault herself with her login password and a confirmation.
4. After every check-in, the app lists the people who have private letters and asks her whether their email addresses still work. It does not send this reminder by email.

A released vault cannot return to ordinary editing.

## Recipient journey: Anaya

### Before release

1. Anaya accepts her invitation and stores her family share and private code where she can find them years later, such as a password manager or a secure paper record.
2. She can select **Test my code** and enter it. Her browser reports whether it works. The test does not open or list any letter. It proves that the code was entered correctly once, not that she has kept it.

If a test fails, Maya can show the code again or replace it.

### After release

1. LegacyLock queues a release notice for everyone on Maya's **People** list. A notice still pending when Maya changes or removes its recipient is canceled. Anaya signs in with a fresh email link. She can also request a link herself, so she does not depend on the notice arriving.
2. **Recovery** shows shared messages and a separate link to **Your private letters**.
3. For shared messages, she enters two current family shares.
4. For her letter, she enters her private code. The letter opens in her browser without family shares.
5. The app clears keys and text when she locks, signs out, or the session changes.

### If a child never accepted the invitation

Invitations expire after seven days, and only Maya can resend them. After release, a child who never accepted can therefore use the normal email sign-in page. This is a **late sign-in**. It is a separate state, not an ordinary acceptance. A release notice is queued for these people too, subject to the cancellation rule below.

**What it proves:** the person can read email at the address Maya listed. It does not prove that they are Anaya.

**A late sign-in link is sent only when all of these are true:**

1. The vault has been released.
2. The person is on the **release roster** (below), and their current entry still has the same beneficiary row ID, permanent recipient identity, email address, and contact revision. The address typed on the sign-in page is that same address.
3. Their status is `pending`, `sent`, or `expired`. They have not already accepted or signed in late.

In every other case the page shows the same neutral reply and sends nothing, so it does not reveal who is on a list.

**The release roster** is a separate table, `release_recipient`. In the same database transaction that releases the vault, the server writes one row for every person on the **People** list, whatever their status:

| Column | Meaning |
| --- | --- |
| Vault ID and beneficiary row ID | Together the primary key |
| Permanent recipient identity | A random 128-bit value created when the beneficiary entry is first added |
| Email | The address at release, in the same normalized form as the live entry |
| Contact revision | The number that rises each time the address changes |

- The rows are written once and never updated. Later changes to a person's name, address, or share, or removing the person, do not touch them.
- Every beneficiary entry has a permanent recipient identity with a database uniqueness rule. It is created with secure randomness, never changes during an email or name edit, and is never copied to a replacement entry. The beneficiary row ID is stored in the roster as a plain number, not a foreign key, so removing a person cannot remove or block the row. A database that reuses the numeric ID still gives the replacement a different permanent identity.
- The permanent identity, email, and contact revision are all compared with the live entry. An address that was changed and then changed back has a new revision, so it no longer matches.
- The release and all changes to people take the same vault lock, so nobody can be added or edited halfway through a release. If writing the roster fails, the release fails too and is tried again.
- A release notice is queued for each roster address in that transaction. Before sending, the worker checks that the current beneficiary entry still has the roster's row ID, permanent identity, email, and contact revision. A contact edit or removal cancels a pending notice and clears its payload; the worker never redirects that notice to a new address. A notice already sent cannot be recalled.
- **People** warns Maya before a post-release email edit or removal that any pending release notice to that person will be canceled. A changed address needs a fresh invitation from her. The app does not promise that a queued notice reached an inbox.
- A vault released before this feature exists has no roster, so late sign-in does not apply to it. Invitations from its owner still work, and release emails already waiting are still sent.
- The app never changes the rows, but a person with direct write access to the database could. That could redirect a sign-in, not decrypt a message.

**When the link is used,** the server takes the vault lock and checks all three conditions against the roster again. The link also carries the permanent recipient identity and contact revision, which must still match. The link works once, expires after 15 minutes, and has its own type, `late_claim`, so it cannot be exchanged for an ordinary sign-in link. Using the link, changing the status, and creating the session happen in one transaction. The person's status becomes `late_claimed`, any old invitation link stops working, and the audit log records a late sign-in. Later sign-ins use ordinary links and keep that status.

| | Accepted before release | Late sign-in |
| --- | --- | --- |
| Counts towards allowing release | Yes, with a current share | No |
| Own private letters, still locked | Yes | Yes |
| Shared messages, still locked | Yes | Yes |
| Titles and categories of shared messages | Shown | Hidden, even after opening; the app shows "Shared message" and the date |

An invitation link issued before release that is still valid afterward leads to `late_claimed`, not `accepted`, only when the current entry still matches the release roster. A person added after release or a replacement entry cannot use an old invitation to bypass the roster. If Maya can still sign in after release and intentionally changes an address, the new address cannot use roster-based late sign-in. Maya can issue a fresh invitation to that entry; accepting that new, owner-authorized invitation sets `late_claimed` even though the old roster address no longer matches. It does not revive or redirect the canceled release notice.

#### Where the new status counts

`late_claimed` is a new allowed value of `invitation_status`. Every check that now requires `accepted` must be decided, because one missed check would sign the person out at once or give them too much:

| Check today | With `late_claimed` |
| --- | --- |
| Every signed-in request (`backend/deps.py`) | Allowed |
| Session refresh (`backend/services/sessions.py`) | Allowed |
| Asking for and using an ordinary sign-in link (`backend/routers/beneficiary_login.py`) | Allowed |
| Recipient message list and message (`backend/routers/access.py`) | Allowed, with shared titles and categories hidden |
| Accepting an invitation (`backend/routers/access.py`) | Refused if already used. A pre-release invitation redeemed after release requires a matching roster entry; a fresh invitation Maya issues after release is explicit owner authorization. Either valid path sets `late_claimed`, not `accepted`. |
| Sending an invitation again (`backend/routers/beneficiaries.py`) | Refused, as for `accepted`; the person can ask for a sign-in link |
| Enough share holders to release (`backend/services/recovery_readiness.py`) | Not counted |
| Overdue check-in warnings (`backend/services/trigger_service.py`) | Not sent; these exist only before release |
| Database status rule (`backend/models/beneficiary.py` and a migration) | Value added |
| **People** page (`frontend/app/beneficiaries/page.tsx`) | Shown as "Signed in after release", without an invite button |

The checks that allow both values use one shared definition of "can sign in", so that they cannot drift apart. The session checks still require the current contact revision, so changing the address ends the session and returns the person to `pending`.

**If Maya mistyped an address,** a stranger could sign in this way. They would learn that Maya's vault was released and could download the locked messages. They could not decrypt anything unless they also obtained that child's private code, which opens that child's letters, or enough family shares from one recovery set, which open the shared messages. Because they could keep the download, a code or shares leaked later would still work.

Titles are hidden because shared titles are stored unencrypted, so the stranger could otherwise read them without any code.

## How private messages are locked

1. **Private code:** 256 random bits created in Maya's browser, one per child. Nobody chooses it. It has its own prefix, so it cannot be confused with a family share, and a checksum to catch typing mistakes.
2. **Message key:** every letter has its own random key, locked with the child's private code. The family key is never used.
3. **Owner key:** a random key that locks the stored copy of each private code, so Maya can show a code again. It is protected by her vault passphrase and never by the family key; otherwise a family quorum could open every letter.

### Every locked item is tied to its owner and purpose

**The risk:** a faulty or malicious server could swap two children's locked codes. Maya's browser would then lock Anaya's letter with Arjun's code, and nobody would notice.

**The rule:** each locked item carries its purpose and identity in its authenticated data (AES-GCM additional data). The browser supplies the values it expects, and an item from anywhere else fails to open.

| Locked item | Tied to |
| --- | --- |
| Maya's owner key | "owner key" and the vault ID |
| A child's private code | "private code", the vault ID, and the child's recipient ID |
| The check value for **Test my code** | "code check", the vault ID, and the recipient ID |
| A private letter and its message key | "private letter" or "letter key", the vault ID, the recipient ID, the message ID, and the letter's version number |

- **Names are checked too.** The server could keep the IDs and swap the names shown on screen. The child's name is therefore stored inside the locked private code. Before saving a letter, the browser compares that name with the one Maya selected. If they differ, it refuses to save and asks Maya to confirm the change. After release a new name cannot be stored, so Maya confirms it on screen each time to show the code or read the letters.
- **The owner key has its own salt and format.** The server cannot pass off the family key as the owner key, which would let family shares open new letters.
- **A failure stops the save.** The browser never creates a replacement code on its own when one fails to open.
- **What this does not catch:** the server could return an older locked code for the same child. After a replacement, that could make Maya's browser use a code that was already copied.

The bound values are encoded in one fixed way: a UTF-8 JSON list of text values without spaces, in the order shown in the table, beginning with `legacylock-v2`. Numbers are written as plain decimal text. For example, the key of the third version of a letter is bound to:

```json
["legacylock-v2","letter key","12","34","9f2c4e7ab1d04c5e8a6f3b2d1c0e9f87","3"]
```

The server must give the vault ID and recipient ID to both Maya's and the child's browser, which rebuild the list themselves.

### Format of the locked items

Shared messages wrap their keys with AES-KW, which has no place for bound values. Format 2 therefore does not use AES-KW anywhere. Every item in the table above, except the letter text, is stored as one base64 value called an **envelope**:

`nonce (12 bytes) || AES-256-GCM ciphertext || authentication tag (16 bytes)`

| Envelope | Locked with | Content | Size before base64 |
| --- | --- | --- | --- |
| Owner key | A key derived from the vault passphrase with PBKDF2-SHA256, 600,000 rounds, and the owner key's own 16-byte salt | 32 random bytes | Exactly 60 bytes |
| Private code | Owner key | JSON with the code and the child's name | 29 to 2,048 bytes |
| Code check | Private code | Nothing; only the tag is checked | Exactly 28 bytes |
| Letter key, in `wrapped_mek` | Private code | 32 random bytes | Exactly 60 bytes |

The 32 bytes of the private code are used directly as an AES-256-GCM key. The purpose in the bound values keeps its two uses, code check and letter key, apart.

The letter text is locked with the letter key. As today, `ciphertext` holds the AES-256-GCM ciphertext and tag, and `crypto_metadata` holds the nonce as `{"iv": "..."}`. The content is one JSON object with the title, category, tags, save date, and text, at most 1 MiB in total.

**Nonces:** the browser creates a new random 12-byte nonce for every encryption and never reuses or derives one. The letter and its key have separate nonces. Re-locking a letter key after a code replacement also uses a new nonce; the letter key, message ID, and version stay the same.

**Server checks for a private letter.** Any failure rejects the whole request with 422:

- `crypto_version` is exactly 2, and the message ID is 32 lowercase hexadecimal characters.
- `wrapped_mek` is valid base64 of exactly 60 bytes. A 40-byte AES-KW value is refused, and format 1 continues to require exactly 40.
- `crypto_metadata` contains `iv` and nothing else, and `iv` is valid base64 of exactly 12 bytes.
- `ciphertext` is valid base64 of 17 bytes to 1 MiB plus the 16-byte tag.

The server can check only sizes and shapes. It cannot tell whether the bound values are right.

**Browser checks when opening:** it repeats the size checks, opens the letter key with the bound values it built itself, requires exactly 32 bytes, and imports them as a key that can only decrypt and cannot be exported. It then opens the letter with its own bound values. If any step fails, it shows one general error, shows no partial text, and does not try AES-KW or format 1. After a save is prepared, Maya's browser opens the result once before sending it.

### Every letter has its own ID and version

**The risk:** two letters for Anaya share the same vault and recipient. Without more, the server could show one in place of the other, or combine the text of one save with the details of another.

**The rule:**

- Maya's browser creates a random 128-bit **message ID**, written as 32 lowercase hexadecimal characters, when she starts a letter. It never changes, and the server refuses a duplicate or a change. The database row number is not used, because the server chooses it.
- The **version** starts at 1 and rises by one with each saved edit. The server accepts an edit only if it follows the version currently stored, so two open tabs cannot overwrite each other.
- Every save uses a new message key, and locks the letter and its key with the same ID and version.
- The browser opens a letter with the ID that was selected in the list and the version returned with it. If they do not match what was locked, the letter does not open.
- The **Private messages** section opens only encryption format 2. The browser never falls back to the shared format.

| What a faulty or malicious server does | Result |
| --- | --- |
| Returns another of Anaya's letters under this letter's ID | Fails to open |
| Combines an old text with a new key or version number | Fails to open |
| Returns a complete older save together with its older version number | **Opens. Not detected.** |
| Leaves a letter out of the list | **Not detected.** |

A version number alone cannot stop the third case. The child opens the letter for the first time after release and has no trusted record of which version was last. The date of the save is therefore stored inside the encrypted letter, and the app shows it with the version, so that a person may notice. This is the same kind of limit as replaying an older code.

Shared messages keep encryption format 1 and do not get this protection.

### What is stored

| Where | New data |
| --- | --- |
| Vault | The locked owner key and its salt |
| Recipient | The locked private code, the check value, a code number that rises with each replacement, and an immutable random recipient identity |
| Recipient status | One new value, `late_claimed` |
| Release roster (new table) | Vault ID, beneficiary row ID, permanent recipient identity, email, and contact revision, written once at release |
| Release notice job | The roster's permanent recipient identity, used with its row ID, email, and contact revision to reject a stale pending send |
| Message | The recipient, message ID, and version; all three are empty for shared messages |

Private letters use encryption format 2, with the title, category, tags, and save date inside the encrypted content. Shared messages keep format 1 and do not change. The format is separate from the version number of a letter.

The existing plaintext columns have fixed values for every private letter:

| Existing column | Value for a private letter |
| --- | --- |
| `label` (required) | Always `Private letter`, written by the server |
| `category` | Empty |
| `coverage_tags` | Empty |

- The browser does not send these fields for a private letter. If a create or edit request contains one, the server rejects it instead of discarding it, so that a faulty app is noticed.
- A database rule enforces the same values, and requires a recipient, message ID, and version.
- The placeholder is the same for everyone. It never contains the child's name or a hint about the content.

### Server rules

- Lists and direct fetches return shared messages and the signed-in child's own letters. Another child's letter returns 404.
- The locked private code is never returned to a recipient, only to Maya.
- A passphrase change replaces the protection of the family key and the owner key in one operation, or changes neither.
- Replacing a code re-locks the message keys of all of that child's letters and the check value in one operation. It is refused if a letter was added or edited in the meantime.
- Saving a letter includes the current code number. The server refuses a save made with a replaced code, because the child could not open that letter.
- A child who still has private letters cannot be removed. Maya deletes those letters first.
- After release, private letters cannot be deleted, one by one or by wiping the vault.

## When something changes

| Situation | Guidance and intended behavior |
| --- | --- |
| Anaya cannot obtain a second family share | She cannot open shared messages. Her private code still opens her own letters after release. |
| Anaya loses her code before release | Maya shows it again. If someone may have copied it, she replaces it. |
| Anaya loses her code after release | Her letters are permanently unreadable to her. Nobody can recover the code. |
| A replaced code was copied earlier | It cannot open the current letters. It still opens copies of the database made before the replacement. |
| Maya forgets her vault passphrase | She cannot unlock the separate owner key to show private codes or reopen private letters. Family shares can still reconstruct the shared key, but do not recover the owner key. Codes already handed over still work after release. |
| Maya changes her vault passphrase | Shares and private codes stay the same. |
| Maya corrects a child's email address | The letters and code stay with that child. The app warns that any pending release notice to the old address will be canceled, and the child must accept a new invitation. If the child holds a share, release may be blocked until they accept and Maya repeats the recovery drill. |
| Maya removes a child after release | Any pending release notice to that entry is canceled. A sent notice cannot be recalled. The immutable release roster remains for audit, but the removed child cannot sign in through it. |
| Maya wants a different person to have the letter | She adds that person and writes a new letter. She never reuses an existing entry for someone else. |
| Maya creates a new family recovery set | Private codes and letters do not change. Older shares may still rebuild the unchanged family key. |

## Launch decision: a child's email address stops working

**Classification:** availability risk with permanent loss. A child can hold the correct private code and still never read the letter. It is not a break in confidentiality, and no software fix removes it, but it is a failure of the main promise. It must be decided before launch, not only disclosed.

| | |
| --- | --- |
| **What happens** | A child's address is closed or lost and Maya can no longer correct it. The child cannot sign in, even with a valid private code or family shares. |
| **Who is affected** | A child with a private letter loses it for good. Shared messages remain available if another child can sign in and the family has enough shares. |
| **Why the app cannot fix it** | It has no safe way to verify a new address without Maya. Accepting a claim from a stranger or a sibling would break the promise of privacy. |
| **What reduces it** | A reminder after every check-in for Maya to confirm each address, and a warning when a child with a letter has not accepted. Maya can also add the same child twice with two addresses and write the letter to each entry. Each entry has its own code. |
| **What remains** | Addresses that all fail after Maya's last confirmation. No reminder can cover these. |

**Options:**

| Option | What it means |
| --- | --- |
| **A. Launch with the limit (chosen)** | Before the first private letter to each person, Maya must confirm: "If this person loses access to this email address after I am gone, they can never read this letter, even with their code." The app suggests a second entry with another address. |
| **B. Identity check by people** | Staff verify a child who has lost their address. This needs funding, a written procedure, and protection against false claims, and it gives staff the power to redirect a letter that is still locked. |
| **C. Do not launch private letters** | Shared messages only, until B exists. |

**Decision:** option A, made by the product owner on 26 December 2026. Private letters must not be offered to real families until the confirmation in option A is working.

## Completion checks

Use Maya, Arjun, Karan, and Anaya as the test family.

- Two current family shares open a shared message; one does not.
- Each child sees the shared messages and only their own letters. Another child's letter returns 404 by direct link.
- Two family shares, or another child's code, cannot open a private letter.
- Maya can write a letter before the child accepts.
- **Lost-email warning:** Maya cannot save the first private letter to a person until she confirms the warning in option A, and the app suggests a second entry with another address.
- **Not enough acceptances:** with one accepted share holder out of two required, manual release and check-in are refused, and the app says that saved letters cannot be delivered yet. With two accepted adults and children without shares, release works.
- **Swapped codes:** exchanging two children's locked codes in the database makes both fail to open, and no letter is saved.
- **Swapped names:** exchanging two children's displayed names stops the save.
- **Swapped letters:** exchanging two letters for the same child, or mixing the text, key, or version of two saves, fails to open.
- **Key-wrap format:** the browser and server refuse a letter key that is not exactly 60 bytes, a 40-byte AES-KW value in a private letter, a nonce that is not 12 bytes, and extra metadata. Changing any single byte of the envelope or any bound value makes it fail to open. A fixed test example, with known keys and nonces, gives the same bytes every time.
- Two saves of the same text have different letter keys and nonces, and re-locking a letter key gives it a new nonce.
- **Older save:** a complete older save opens and shows its own version and save date. This test records the known limit.
- Two tabs that edit the same letter cannot overwrite each other, and a save made with a replaced code is refused.
- **Swapped keys:** putting the family key in place of the owner key fails to open.
- An interrupted passphrase change or code replacement leaves everything readable with the old values.
- After replacement, the new code opens all of the child's letters, and the old code opens none of the current ones.
- A child who never accepted can sign in after release, not before, and does not see shared titles or categories in the list or in an opened message.
- The release writes one roster row for every person, and a failed roster write leaves the vault unreleased. Later edits and removals do not change the rows.
- Removing a recipient and adding the same email again cannot reuse the roster identity, even when SQLite reuses the numeric row ID; the replacement cannot request or redeem a late sign-in link.
- A release notice is queued for each roster address. A changed email, removed recipient, or mismatched permanent identity cancels a pending notice and clears its payload. The worker does not send it to the old or replacement address, and **People** warns Maya before either change.
- After late sign-in, the session works on the next request, after a refresh, and through a later ordinary sign-in link. `late_claimed` people never count towards release.
- Roster-based late sign-in is refused for a person added after release, a person removed and added again (even if the numeric row ID is reused), an address changed after release (even if changed back or changed between sending and using the link), a used or expired link, and a link of the ordinary type. The page's reply is the same in every case. A fresh invitation Maya explicitly issues after release to a changed address works through the separate owner-authorized invitation path.
- An invitation accepted after release gives the late state, not the accepted state.
- For every private letter, the stored label is the fixed placeholder, and category and tags are empty. Create and edit requests that contain any of them are rejected.
- Editing an email address keeps the child's letters. Removing a child who has letters is refused.
- The recovery drill passes when the newest message is private and when the vault has only private letters.
- The restore rehearsal opens a private letter with a known test code, and the database inventory in `ops.py` does not report encryption format 2 as an invalid message.
- No message is available to recipients before release, and no edits are possible after it.
- No private title, category, tag, or text, family share, private code, or unlocked key reaches the server, emails, or audit logs.

## Limits to explain to users

- **Release is not a cryptographic time lock.** Someone who has a code or enough shares, and also a leaked copy of the database, can open messages early and without signing in.
- **A private code can be copied.** Anyone who handles it could keep it. A child who creates their own key would have more control over it, but would have to finish that setup before Maya could write.
- **Nothing is delivered until enough share holders accept.** A saved letter is not yet a deliverable letter.
- **A lost email address can mean a lost letter,** even with the correct code.
- **An older save can be replayed.** The server could show an earlier version of a letter, or leave one out, and the child's browser could not tell.
- **The server still sees some facts:** who has a private letter, when it was written, its approximate size, and the titles of shared messages.
- **Copies cannot be recalled.** Replacing a code protects only the current stored data.
- **Malicious app code is not covered.** This is unchanged from the current product.

## Not in the first version

- Letters addressed to several people
- Keys created by recipients, and fingerprint checks
- A separate backup of the owner key
- A way to replace a lost email address after release
