# Private and shared messages: family use case and user journeys

**Status:** Proposed product flow. LegacyLock currently supports the shared vault path. The private-message choices, personal keys, and private recovery screens described here are not implemented yet.

## Use case: Maya and her three children

Maya wants her sons Arjun and Karan and her daughter Anaya to find important information if she becomes unable to manage it. Some information is for all three children; other messages are personal to one child.

| Message Maya writes | Type | Who can open it after release? |
| --- | --- | --- |
| "Family account and document inventory" | Shared | Any accepted child who obtains two valid shares from the current 2-of-3 recovery set. |
| "A letter for Anaya" | Private to Anaya | Anaya using her personal recovery secret. Maya can also reopen it using her separately protected owner key. |
| "Instructions for Arjun" | Private to Arjun | Arjun using his personal recovery secret, and Maya using her owner key. |
| "A letter for Karan" | Private to Karan | Karan using his personal recovery secret, and Maya using her owner key. |

The **shared** messages use the existing family vault key. Each message has its own content key, wrapped by that vault key. Any two of the three family shares can reconstruct the vault key. A **private** message also has its own content key, but it is wrapped for the named child's personal key and for Maya's separate owner key. It is never wrapped by the family vault key. A child cannot open a sibling's private message by combining family shares.

Both types become available through LegacyLock only after the vault is released. Release is based on Maya's confirmed manual action or her check-in schedule; it does not establish that she has died or make this a legal will.

## What each person needs

| Person | For shared messages | For private messages |
| --- | --- | --- |
| Maya | Owner login, vault passphrase, and a finalized family recovery setup. | Her separately protected owner key, set up when she first writes a private message. |
| Arjun, Karan, or Anaya | An accepted invitation, a sign-in link, and any two current family shares collected through the family's own secure handoff. | An accepted invitation, a sign-in link, their own personal key setup, and their saved personal recovery secret. No family shares are needed for this path. |

An invitation link, a family share, and a personal recovery secret are three different things. LegacyLock sends invitations and sign-in links by email. Maya distributes family shares outside LegacyLock. A child's personal recovery secret is shown in that child's browser during setup and is not emailed to them by LegacyLock.

## Owner setup: Maya's step-by-step journey

### 1. Create and protect the shared vault

1. Maya obtains the registration invitation code, registers, verifies her email, and signs in.
2. In **Vault setup**, she chooses **3 total shares** and **2 required shares**. This is the family recovery policy for shared messages.
3. She creates a vault passphrase. Her login password signs her into LegacyLock; the vault passphrase unlocks the shared vault key in her browser. She saves both safely and does not give the vault passphrase to the children.
4. Her browser creates the vault key and three recovery shares. She saves and acknowledges each share, then completes the setup ceremony. If she abandons an unfinished setup, she restarts with fresh shares and discards the abandoned set.
5. She plans one separate handoff for each share: share 1 for Arjun, share 2 for Karan, and share 3 for Anaya. She does not store all three in one place or put them in the invitation emails.

**Expected result:** The shared vault is initialized with a finalized 2-of-3 recovery set. A single family share cannot open a shared message.

### 2. Add and enroll the children

1. On **People**, Maya adds Arjun, Karan, and Anaya using their own email addresses.
2. She assigns each child the index of the share they will receive. An assignment records *which* share belongs to whom; it does not deliver or verify possession of the share.
3. She sends each child an invitation. Each child opens and accepts their own invitation.
4. Maya hands each child their assigned share through a separate secure channel or in person. She asks them to store it so they can find it later.
5. She checks **People** to confirm the three invitations are accepted and the assignments refer to the current recovery set.

**Expected result:** All three children are enrolled for the family vault. Two accepted children with their current shares can cooperate to recover shared messages after release.

### 3. Make personal keys ready for private messages (proposed)

1. Maya asks each child who should receive a private message to complete the personal-key setup below. A child who will only help with shared recovery can skip it.
2. After a child finishes, Maya opens that child's key status on **People**. She compares the displayed public-key fingerprint with the fingerprint the child reads to her by phone or in person.
3. She confirms the matching fingerprint in LegacyLock. She never asks for the child's personal recovery secret or private key.
4. Maya sets up her own separate owner key when she first chooses to write a private message. Her browser protects its private part with her vault passphrase, separately from the family vault key. She may need to enter the passphrase again for this setup.

**Expected result:** Maya can choose only an enrolled child with a confirmed current key as a private-message recipient. Neither Maya's nor a child's private key is recoverable from the family shares.

### 4. Write both types of message (proposed choice)

1. Maya selects **New message** and chooses **Shared with heirs** for the family account inventory. She writes and saves it. Her browser encrypts it through the existing shared-vault path.
2. She selects **New message** again, chooses **Private to one person**, and selects Anaya. She writes the personal letter and confirms the recipient before saving. Her browser encrypts the title and content for Anaya's confirmed key and Maya's owner key.
3. She repeats the private flow for Arjun or Karan if she has separate messages for them. She reviews each message's type and recipient in her vault list.
4. She can reopen or edit either type before release. Editing a private message requires her owner key. Changing the intended recipient requires an explicit new encryption flow; the app must never silently relabel an existing private message for someone else.

**Expected result:** Shared messages are recoverable with two family shares. A private message is recoverable only with the named child's personal key or Maya's owner key. The server stores encrypted content and limited routing metadata, including the private recipient's identity.

### 5. Check readiness and arm release

1. Maya saves at least one shared sample message and runs the existing local recovery drill with two distinct current family shares. She coordinates temporary access to those shares if necessary and clears the browser afterward. The recorded drill is owner-reported evidence, not independent proof that each child still possesses a share.
2. She checks the recovery-readiness screen: finalized ceremony, accepted current share assignments, and the reported drill should be present. The proposed private readiness view also shows each recipient's key status and confirmed fingerprint.
3. She chooses her check-in interval and grace period on **Heartbeat**, then checks in. The first successful check-in arms automatic release.
4. She continues to check in while she is able. A check-in during grace returns the vault to active. She can also explicitly release the vault using her login password and confirmation.

**Expected result:** The vault remains active until Maya explicitly releases it or the armed inactivity schedule reaches the end of its grace period. A released vault cannot be returned to ordinary editing in production.

## Recipient setup: Anaya's step-by-step journey

Arjun and Karan follow the same steps with their own invitations, family shares, keys, and recovery secrets. Their personal keys must never be exchanged with a sibling.

### 1. Accept the invitation and store the family share

1. Anaya opens the invitation sent to her email and selects **Accept invitation**. She may sign in again later using a fresh email link; the original invitation is not needed for later sign-ins.
2. She receives share 3 from Maya outside LegacyLock and stores it separately from her email. This share is for the **shared** messages, not for her private letter.
3. Before release, the recovery screen shows a waiting status. Accepting an invitation does not expose message ciphertext.

### 2. Set up private-message access (proposed)

1. Anaya selects **Set up private messages**. The screen explains that her personal recovery secret will be needed later, even if she can access her email.
2. Her browser generates a personal key pair. It sends only the public key and an encrypted copy of the private key to LegacyLock.
3. The browser generates a high-entropy personal recovery secret, displays it once, and asks Anaya to save it somewhere she can access years later, such as her password manager or a secure offline record. She does not send it to Maya or her brothers.
4. Anaya confirms she saved the secret. She enters it once more so the browser can retrieve and unlock the encrypted private key and complete a local test.
5. Anaya reads her displayed public-key fingerprint to Maya through a separate conversation. Maya compares and confirms it in her own account.
6. Anaya sees **Private-message key ready** and **Waiting for release**. She does not see Maya's future private messages during setup.

**Expected result:** Maya can now write a private message to Anaya's confirmed public key. Anaya's email account alone cannot decrypt it. If Anaya skips personal-key setup, she can still participate in shared recovery, but Maya cannot send her a private message yet.

## Reading messages after release

For example, Maya chooses a 30-day check-in interval and a 7-day grace period. If she misses the next deadline, the vault enters grace. If she does not check in before grace ends and the release conditions remain satisfied, the vault is released. LegacyLock queues notices to accepted children; they can also request fresh sign-in links themselves, so they should not rely on a particular email arriving.

1. Anaya signs in using a fresh email link and opens **Recovery**. The released vault offers **Shared messages** and **Private messages for you** as independent sections.
2. To read the family inventory, she obtains one additional current share from Arjun or Karan through the family's secure handoff. She enters exactly two distinct current shares. Her browser reconstructs the family vault key locally and decrypts the shared message she selects.
3. To read her letter, she selects **Private messages for you** and enters her saved personal recovery secret. Her browser unlocks her private key locally and decrypts the letter. She does not need family shares for this step.
4. Arjun or Karan can read shared messages with any two valid family shares and their own private messages with their own personal recovery secrets. They do not see Anaya's private message in their lists, cannot fetch it with their sessions, and cannot decrypt it with family shares.
5. Each person locks or signs out when finished. The application clears unwrapped keys and plaintext from its active browser state on lock, logout, or session change.

## When something changes

| Situation | Guidance and intended behavior |
| --- | --- |
| Anaya has one family share but cannot obtain another | She cannot open shared messages. She can still open her own private messages after release with her personal recovery secret. |
| Anaya did not set up a personal key | Maya cannot save a private message for her. Shared recovery still works if the family obtains enough current shares. |
| Anaya loses her personal recovery secret before release | Anaya sets up a replacement key. Maya must explicitly rewrap any existing private messages for that new key before it becomes active. |
| Anaya loses her personal recovery secret after release | Her private messages may be permanently unreadable to her. The proposed initial release keeps the current terminal release rule, so key replacement and message rewrapping are unavailable afterward. |
| Maya changes her vault passphrase | The app must update protection for both the shared vault key and Maya's owner private key in one successful operation. This should appear to Maya as one passphrase-change flow. |
| Maya changes a child's email or removes them | The app must not transfer private messages to a new contact automatically. Maya resolves or deletes those messages explicitly before removing the recipient. |
| Maya replaces the family recovery set | New shares affect shared messages. They do not change the children's personal keys or make private messages shared. Older copied shares may still reconstruct the unchanged family vault key. |
| Maya releases the vault manually | Both message types become available to their eligible readers through the same release gate. Manual release requires Maya's login password and explicit confirmation. |

## Completion checks for this use case

- All three children can accept invitations and each can retain a distinct family share without that share appearing in LegacyLock email or API requests.
- Any two valid current family shares decrypt a shared message after release; one does not.
- Maya can address a private message only to a child with a confirmed current personal key.
- A child's personal recovery secret decrypts only messages addressed to that child's key. The other children's sessions and keys cannot list, fetch, or decrypt those messages.
- Family shares, including a complete 2-of-3 quorum, cannot decrypt a private message.
- Maya can reopen and edit her private messages before release without making her owner key recoverable from the family shares.
- Neither message type is available through the beneficiary API before release. After release, no new messages or edits are allowed.
- No plaintext, raw family shares, personal recovery secrets, unencrypted private keys, or unwrapped message keys are sent to application APIs or included in notifications and audit logs.

## Limits to explain to users

Release controls when LegacyLock serves messages. It is not a cryptographic time lock: someone who already has the necessary key material **and** a leaked copy of ciphertext could decrypt that copy early. Private-message recipient identity and timing remain server-visible metadata. A key or ciphertext already copied cannot be revoked retroactively. The protection against a malicious version of application JavaScript is unchanged from the current product.

This guide describes a proposed user experience. It is not evidence that private-message encryption, recipient-key enrollment, or the two-section beneficiary recovery screen has been built or tested.
