# Private and shared messages: family use case and design

**Status:** Proposed. LegacyLock currently supports the shared vault path only. Private messages, private codes, sign-in after release for people who never accepted, and the two-section recovery screen are not implemented. The encryption design needs an independent review before real families use it.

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

1. On **People**, Maya adds each child with their own email address and assigns the share they will receive. For a young child she may use a guardian's address. The guardian then controls that child's sign-in.
2. She sends invitations. The children accept them when they can.

Maya does not have to wait for anyone to accept before she writes a letter.

### 3. Write messages (proposed)

1. Maya selects **New message**, then **Shared with everyone** or **Private to one person**.
2. For a private letter she picks Anaya. If Anaya has no private code yet, Maya's browser creates one. Maya enters her vault passphrase again the first time, so the browser can create her owner key.
3. She writes the title and letter, checks the recipient's name, and saves. Title, category, tags, and text are all encrypted.
4. She can reopen, edit, or delete the letter until release. The recipient of a saved letter cannot be changed; she writes a new one instead.

### 4. Hand over the private codes (proposed)

1. On **People**, Maya opens Anaya's entry and selects **Show private code**. This works at any time before release while the vault is unlocked.
2. She gives Anaya the code in person or through another secure channel. Putting it with the family share is convenient, but both can then be lost or copied together.
3. **People** shows two facts for each child with a letter: **Accepted invitation** and **Tested code**. It warns Maya while either is missing.

### 5. Check readiness and arm release

1. Maya runs the recovery drill: she unlocks her vault, then enters two current family shares. The browser checks that they rebuild the same family key. No sample message is needed.
2. She sets her check-in interval and grace period on **Heartbeat**, then checks in. The first check-in arms automatic release.
3. She keeps checking in. A check-in during grace returns the vault to active. She can also release the vault herself with her login password and a confirmation.
4. LegacyLock regularly asks her to confirm that each child's email address still works.

A released vault cannot return to ordinary editing.

## Recipient journey: Anaya

### Before release

1. Anaya accepts her invitation and stores her family share and private code where she can find them years later, such as a password manager or a secure paper record.
2. She can select **Test my code** and enter it. Her browser reports whether it works. The test does not open or list any letter. It proves that the code was entered correctly once, not that she has kept it.

If a test fails, Maya can show the code again or replace it.

### After release

1. LegacyLock emails everyone on Maya's **People** list. Anaya signs in with a fresh email link. She can also request a link herself, so she does not depend on that email arriving.
2. **Recovery** shows two independent sections: **Shared messages** and **Private messages for you**.
3. For shared messages, she enters two current family shares.
4. For her letter, she enters her private code. The letter opens in her browser without family shares.
5. The app clears keys and text when she locks, signs out, or the session changes.

### If a child never accepted the invitation

Invitations expire after seven days, and only Maya can resend them. After release, an unaccepted child can therefore use the normal email sign-in link, and signing in counts as accepting. LegacyLock sends them the release notice too.

If Maya mistyped an address, a stranger could sign in this way. They could not decrypt anything. The server also hides shared titles from anyone who first signed in after release and shows "Shared message" instead, because shared titles are stored unencrypted. Valid family shares still open those messages.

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
| A private letter and its message key | "private letter" or "letter key", the vault ID, and the recipient ID |

- **Names are checked too.** The server could keep the IDs and swap the names shown on screen. The child's name is therefore stored inside the locked private code. Before saving a letter, the browser compares that name with the one Maya selected. If they differ, it refuses to save and asks Maya to confirm the change.
- **The owner key has its own salt and format.** The server cannot pass off the family key as the owner key, which would let family shares open new letters.
- **A failure stops the save.** The browser never creates a replacement code on its own when one fails to open.
- **What this does not catch:** the server could return an older locked code for the same child. After a replacement, that could make Maya's browser use a code that was already copied.

### What is stored

| Where | New data |
| --- | --- |
| Vault | The locked owner key and its salt |
| Recipient | The locked private code and the check value |
| Message | The recipient, empty for shared messages |

Private letters use message version 2, with the title, category, and tags inside the encrypted content. Shared messages keep version 1 and do not change.

### Server rules

- Lists and direct fetches return shared messages and the signed-in child's own letters. Another child's letter returns 404.
- The locked private code is never returned to a recipient, only to Maya.
- A passphrase change replaces the protection of the family key and the owner key in one operation, or changes neither.
- Replacing a code re-locks all of that child's letters and the check value in one operation.
- A child who still has private letters cannot be removed. Maya deletes those letters first.

## When something changes

| Situation | Guidance and intended behavior |
| --- | --- |
| Anaya cannot obtain a second family share | She cannot open shared messages. Her private code still opens her own letters after release. |
| Anaya loses her code before release | Maya shows it again. If someone may have copied it, she replaces it. |
| Anaya loses her code after release | Her letters are permanently unreadable to her. Nobody can recover the code. |
| A replaced code was copied earlier | It cannot open the current letters. It still opens copies of the database made before the replacement. |
| Maya forgets her vault passphrase | She can no longer read or write messages, or show codes. Codes and shares already handed over still work after release. |
| Maya changes her vault passphrase | Shares and private codes stay the same. |
| Maya corrects a child's email address | The letters and code stay with that child. The app shows a warning, and the child must accept a new invitation. |
| Maya wants a different person to have the letter | She adds that person and writes a new letter. She never reuses an existing entry for someone else. |
| Maya creates a new family recovery set | Private codes and letters do not change. Older shares may still rebuild the unchanged family key. |

## Business-model risk: a child's email address stops working

**Classification:** business-model risk, not a security or software defect. LegacyLock promises delivery years later, relies on email to identify recipients, and loses the only person who can correct an address.

| | |
| --- | --- |
| **What happens** | A child's address is closed or lost after Maya is gone. The child cannot sign in, even with a valid private code or family shares. |
| **Who is affected** | A child with a private letter loses it for good. Shared messages remain available if another child can sign in and the family has enough shares. |
| **Why the app cannot fix it** | It has no safe way to verify a new address without Maya. Accepting a claim from a stranger or a sibling would break the promise of privacy. |
| **What reduces it** | Regular reminders for Maya to confirm each address, and a warning when a child with a letter has not accepted. |
| **What remains** | Addresses that fail after Maya's last confirmation. No reminder can cover these. |
| **Decision needed** | Before launch, the business must either state this limit clearly to owners or fund an identity-check process run by people. |

## Completion checks

Use Maya, Arjun, Karan, and Anaya as the test family.

- Two current family shares open a shared message; one does not.
- Each child sees the shared messages and only their own letters. Another child's letter returns 404 by direct link.
- Two family shares, or another child's code, cannot open a private letter.
- Maya can write a letter before the child accepts.
- **Swapped codes:** exchanging two children's locked codes in the database makes both fail to open, and no letter is saved.
- **Swapped names:** exchanging two children's displayed names stops the save.
- **Swapped keys:** putting the family key in place of the owner key fails to open.
- An interrupted passphrase change or code replacement leaves everything readable with the old values.
- After replacement, the new code opens all of the child's letters, and the old code opens none of the current ones.
- A child who never accepted can sign in after release, not before, and does not see shared titles.
- Editing an email address keeps the child's letters. Removing a child who has letters is refused.
- The recovery drill passes when the newest message is private and when the vault has only private letters.
- The restore rehearsal opens a private letter with a known test code.
- No message is available to recipients before release, and no edits are possible after it.
- No private title or text, family share, private code, or unlocked key reaches the server, emails, or audit logs.

## Limits to explain to users

- **Release is not a cryptographic time lock.** Someone who has a code or enough shares, and also a leaked copy of the database, can open messages early and without signing in.
- **A private code can be copied.** Anyone who handles it could keep it. A child who creates their own key would have more control over it, but would have to finish that setup before Maya could write.
- **The server still sees some facts:** who has a private letter, when it was written, its approximate size, and the titles of shared messages.
- **Copies cannot be recalled.** Replacing a code protects only the current stored data.
- **Malicious app code is not covered.** This is unchanged from the current product.

## Not in the first version

- Letters addressed to several people
- Keys created by recipients, and fingerprint checks
- A separate backup of the owner key
- A way to replace a lost email address after release
