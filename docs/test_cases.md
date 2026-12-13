# Test Cases

| ID | Scenario | Expected result |
|---|---|---|
| TC-01 | Open home page | Home page loads successfully |
| TC-02 | Register with valid details | User and demo account are created |
| TC-03 | Register with short password | Validation message appears |
| TC-04 | Login with valid credentials | Dashboard opens |
| TC-05 | Login with incorrect password | Error message appears |
| TC-06 | Open dashboard while logged out | Redirect to login |
| TC-07 | Deposit a positive amount | Demo balance increases |
| TC-08 | Withdraw more than balance | Transaction is rejected |
| TC-09 | Transfer to unknown email | Helpful error appears |
| TC-10 | Create large transaction | Transaction receives FLAGGED status |
| TC-11 | Download statement | PDF file downloads |
| TC-12 | Open admin route as user | Access denied |
| TC-13 | Use supported voice command | Command navigates or responds |
| TC-14 | Browser has no speech recognition | Voice input is disabled with guidance |
| TC-15 | POST without CSRF token | Request rejected (HTTP 400) |
| TC-16 | 5 wrong passwords | Further logins blocked for 5 minutes (HTTP 429) |
| TC-17 | Enrol face without consent | Rejected |
| TC-18 | Enrol with no face / blank image | Rejected with guidance |
| TC-19 | Enrolled user logs in with password | Redirected to face check; dashboard stays locked |
| TC-20 | Face check with the enrolled face + requested head turn | Login completes |
| TC-21 | Face check without turning the head (photo-style) | Rejected: head-turn check failed |
| TC-22 | Face check with a different person | Rejected: face did not match |
| TC-23 | Reuse of a challenge | Rejected (one-time challenge) |
| TC-24 | Debit of ₹5,000+ by enrolled user | Face check first, then PIN |
| TC-25 | Debit under ₹5,000 by enrolled user | PIN only |
| TC-26 | Debit of ₹5,000+ by non-enrolled user | PIN only (not forced) |
| TC-27 | Delete face data with wrong / right password | Kept / deleted |
| TC-28 | Admin resets a user's face data | Template removed, event logged |
| TC-29 | Voice: "recharge 9876543210 for 199" | Mobile prefilled, amount = 199 (not the mobile digits) |
| TC-30 | Manual (browser): real webcam enrol, verify, turn left/right | Passes only on correct turn |
| TC-31 | Voice guide: open /login with the microphone allowed | Page is announced, email asked by voice and read back, password typed, never spoken |
| TC-32 | Say "check balance" on any page | "Type your PIN", PIN typed with clicks, balance spoken only after verification |
| TC-33 | Say "recharge" then follow the questions | Mobile, operator, plan asked; review read aloud; "confirm" opens the PIN screen |
| TC-34 | Say "IMPS transfer" | IMPS form chosen (previously matched plain transfer) |
| TC-35 | Say "read transactions" | Last five transactions read aloud |
| TC-36 | Say "speak Tamil" / "speak Hindi" | Prompts switch language; if no voice is installed, falls back to Tanglish |
| TC-37 | Press Esc / Alt+V while the guide is talking or listening | Speech and microphone stop immediately |
| TC-38 | Authorize and statement PIN screens | Summary read aloud, microphone off, PIN typed, digit clicks only |
| TC-39 | Face page: "start camera", "I consent", "enrol" / "verify" | Spoken guidance, beep before each capture |
| TC-40 | Manual (browser): whole journey with eyes closed | Login to logout without touching the mouse |
| TC-41 | First visit: answer "yes" to "say your PIN aloud?" | Voice PIN on; PIN and password asked by voice, never repeated |
| TC-42 | Voice PIN on, say only 3 digits | "Did not get exactly 6 digits", asked again, nothing submitted |
| TC-43 | Register with voice password, say a different phrase to confirm | Rejected as not matching |
| TC-44 | Say "voice PIN off" | Back to typed PIN with click sounds |
| TC-45 | Manual: balance by voice with a wrong then correct PIN | Error spoken, asked again, balance spoken after the correct PIN |
| TC-46 | Deposit or withdraw without a mobile number (Deposit/Withdraw page and Pay & Recharge page) | Rejected: "Enter a valid 10-digit mobile number" |
| TC-47 | Deposit or withdraw with a valid 10-digit mobile number | Approval screen shows "mobile 98…"; saved in the transaction description |
| TC-48 | IMPS for exactly ₹5,00,000, then ₹5,00,001 | First goes to the PIN screen; second rejected with "between ₹1 and ₹5,00,000" |
| TC-49 | Transfer, QR or withdrawal above ₹1,00,000 | Rejected: limit is still ₹1,00,000 |
| TC-50 | IMPS above the daily limit, then enter the PIN | Not processed: "above your daily limit of ₹1,00,000" |
| TC-51 | Open the dashboard on a phone | Balance card, Pay tiles, bottom navigation; balance still shows dots until the PIN |
| TC-52 | Tap each Pay tile | The matching card on Pay & Recharge is scrolled to and outlined |
| TC-53 | Say "Lakshmi, check balance" | Lakshmi asks for the PIN straight away (name is ignored as a prefix) |
| TC-54 | Say only "Lakshmi" | She answers "Yes, I am listening." |
| TC-55 | Say "balance" and stop talking | Lakshmi reacts without waiting for the usual end-of-speech pause |
| TC-56 | Open the same page twice in one session | Second time she says only the page name, no long hint |

