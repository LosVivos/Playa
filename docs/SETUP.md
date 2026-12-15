# Tour bot: setup guide

This takes you from zero to a live bot. Steps 1–3 are done in Meta's and ONVO's
websites; steps 4–6 need someone comfortable with a server (or ask Claude to do them).

---

## 1. Connect your WhatsApp number to the Cloud API

1. Go to **business.facebook.com** → create (or open) your Meta Business account.
2. Go to **developers.facebook.com** → *My Apps* → *Create app* → type **Business** →
   add the **WhatsApp** product.
3. In *WhatsApp → API Setup*, add your business phone number.
   - **Keep using the WhatsApp Business app on your phone too:** choose the option to
     connect an existing WhatsApp Business app number ("coexistence"). You'll scan a QR code
     from the app. Your chats stay on your phone and you can still reply by hand.
   - Or use a new number that has never been on WhatsApp.
4. Verify your business (*Business settings → Security Center*). This lifts the low
   starting limit on how many people you can message per day.
5. Create a **permanent access token**: *Business settings → Users → System users* →
   add a system user (Admin) → *Generate token* for your app with the permissions
   `whatsapp_business_messaging` and `whatsapp_business_management`.

Write down: **access token**, **phone number ID** (on the API Setup page), **app secret**
(*App settings → Basic*).

## 2. Submit the message template

WhatsApp only lets a business start a chat with a pre-approved template. In
*WhatsApp Manager → Message templates → Create template*, create this one. Category:
**Utility**. The name must match exactly.

### `tour_availability_request`: sent to operators

Create it in **Spanish (es)** and, if any operator prefers English, in **English (en)**.

| | Spanish (es) | English (en) |
|---|---|---|
| Body | `¡Hola {{1}}! Solicitud de reserva {{2}}: {{3}} el {{4}} a las {{5}} para {{6}} personas. ¿Tienes disponibilidad?` | `Hi {{1}}! Booking request {{2}}: {{3}} on {{4}} at {{5}} for {{6}} people. Are you available?` |
| Button 1 (Quick reply) | `Sí, disponible` | `Yes, available` |
| Button 2 (Quick reply) | `No disponible` | `Not available` |

The buttons **must be in this order**: first = yes, second = no.
Sample values for review: `Carlos`, `PLV-7K3M`, `Clase de surf`, `jue 18 dic`, `09:00`, `2`.

Approval usually takes minutes to a few hours.

(Alerts to you go by email, not WhatsApp, so there is no template for them. See step 3b.)

## 3. Payments: ONVO Pay (card + SINPE Móvil)

The guest gets one ONVO payment link and chooses **card** (works for foreign tourists) or
**SINPE Móvil** (Costa Rican accounts). ONVO tells the bot when it's paid, and the bot
confirms the operator and the guest.

1. Sign up at **onvopay.com** and complete merchant approval.
2. **Ask ONVO support to confirm that SINPE Móvil (`mobile_number`) is enabled in Checkout
   one-time links for your account.** Their docs list it as an option but don't describe it
   in detail. Until it's confirmed, you can set `ONVO_PAYMENT_METHODS=card`.
3. *Dashboard → Developers → API keys*: copy the **secret key**
   (`onvo_test_secret_key_…` while testing, `onvo_live_secret_key_…` when live).
4. *Dashboard → Developers → Webhooks → add endpoint*:
   URL `https://YOUR-SERVER/webhooks/payments`, event **`checkout_session.succeeded`**
   (also add `payment_intent.succeeded`). Copy the **signing secret** (`whsec_…`).
   Add the webhook separately for test mode and live mode.

Notes:
- **Prices are in colones** (`"currency": "crc"`), because SINPE through ONVO only works in
  ₡. Set `usdRate` (colones per dollar) and guests also see an approximate dollar price,
  e.g. `₡60,000 (≈ $120)`. Update `usdRate` now and then, or remove it.
- ONVO payment links don't expire on their own. The bot expires them itself when
  `paymentWindowMinutes` runs out and releases the operator.
- The bot also checks open links every 2 minutes, so a missed webhook only delays the
  confirmation; it doesn't lose the booking.
- Test end-to-end with `onvo_test_` keys first: ONVO has test cards and test SINPE numbers.

**Cash at reception?** For a booking you handle yourself, start it with the admin API and
mark it paid (see "Day-to-day" below). `PAYMENT_PROVIDER=manual` switches the whole bot to
"pay us directly" instructions (`manualPaymentInstructions`) if you ever need it.

## 3b. Email alerts

Alerts to you ("Ana needs you", "Booked: Surf lesson…", "Action needed…") arrive by email.
Nothing is ever sent to your personal WhatsApp.

In `.env`:
- `ALERT_EMAIL_TO`: where alerts go (several addresses: separate with commas).
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`: the account the bot sends from.
  - **Gmail / Google Workspace:** `smtp.gmail.com`, port `465`, your address as `SMTP_USER`, and
    an **App Password** as `SMTP_PASS`: *Google Account → Security → 2-Step Verification
    (must be on) → App passwords*. Never use your normal password.
  - Any other provider: use its SMTP settings.
- Optional `ALERT_EMAIL_FROM`, e.g. `Tour bot <bookings@yourdomain.com>`.

Tip: in your mail app, turn on notifications for this sender (or a "Tour bot" label/filter)
so alerts reach your phone right away.

If email isn't set up, alerts only go to the server log, and the server warns about it at
startup.

## 4. Fill in your config

```bash
cp config/settings.example.json config/settings.json
cp config/tours.example.json config/tours.json
cp config/operators.example.json config/operators.json
cp .env.example .env
```

- `settings.json`: timezone (`America/Costa_Rica`), `usdRate`, timeouts.
- `tours.json`: up to 10 tours: guest price and what each operator gets **in colones**,
  departure times, group size limits, optional days of the week.
- `operators.json`: your 4 operators: WhatsApp number, language, which tours they do,
  priority (used in `sequential` mode), and optional per-operator prices.
- `.env`: the secrets from steps 1, 3 and 3b (WhatsApp, ONVO, email).

Key choices in `settings.json`:

| Setting | What it does |
|---|---|
| `dispatch.mode` | `broadcast`: ask everyone at once, first yes wins (fastest). `sequential`: ask in priority order, one at a time. |
| `dispatch.operatorTimeoutMinutes` | Sequential mode: how long each operator gets before the next is asked. |
| `dispatch.requestTimeoutMinutes` | After this, the guest is told nothing is available and you get an alert. |
| `paymentWindowMinutes` | How long the guest has to pay before the operator is released (15–1440). |
| `usdRate` | Colones per US dollar, to show tourists an approximate dollar price. |
| `largeGroupThreshold` | Groups this size or bigger go to you instead of the operators. |
| `handoffReply` | What the guest sees when a chat is passed to you: `check` ("Let me check on that and get back to you shortly 🙂") or `silent` (nothing). |
| `handoffPauseHours` | After a handoff, or after you reply by hand, the bot stays out of that chat this long. |
| `shareGuestPhoneWithOperator` | Include the guest's WhatsApp number in the operator's confirmation. |
| `triggerKeywords` | Words that start the tour menu. Anything else is left for you to answer. |

All wording is in `src/messages.js`. Edit it so it sounds like you.

## 5. Run it on a server

It needs Node.js 22.13+ and **a disk that persists** (bookings are stored in a SQLite file).
Good cheap options: a $5–6/month VPS (DigitalOcean, Hetzner, Lightsail), Render or Railway
with a persistent volume, or Fly.io with a volume.

```bash
npm ci --omit=dev
npm start
```

Or with Docker (see `Dockerfile`): mount a volume at `/app/data`.

The server must be reachable over **HTTPS** at a public URL; set it as `PUBLIC_BASE_URL`.

## 6. Point WhatsApp at the server

*developers.facebook.com → your app → WhatsApp → Configuration → Webhook*:
- Callback URL: `https://YOUR-SERVER/webhooks/whatsapp`
- Verify token: the same value as `WHATSAPP_VERIFY_TOKEN` in `.env`
- Subscribe to the **messages** field, and to **smb_message_echoes** if your number uses
  coexistence (the WhatsApp Business app on your phone). That lets the bot see when you reply
  to a guest by hand, so it steps out of that chat instead of talking over you.

## 7. Test before going live

1. `npm run simulate` prints a full booking with your real config, without sending anything.
2. Start with `DRY_RUN=1` for a day: the bot logs what it *would* send.
3. Then go live with one friendly operator and your own phone as the "guest".

---

## Day-to-day

### When the bot passes a chat to you

The guest only ever talks to "you": the bot writes in first person and never mentions a team.
It passes the chat over when the guest:
- asks a question in the middle of booking ("Can my 6 year old do it?"),
- doesn't understand the menu after a couple of tries,
- asks for a person ("can I talk to someone?", "hablar con alguien"),
- is a large group.

Then:
1. The guest gets "Let me check on that and get back to you shortly 🙂" (or nothing, with
   `"handoffReply": "silent"`).
2. You get an email alert with their name, number and exactly what they wrote, e.g.
   subject *🙋 Ana needs you*, body *Ana (+50688881234) needs you (was booking Surf lesson for Wed 16 Dec). They wrote: "Can my
   6 year old do the surf lesson?"*
3. You reply in the **WhatsApp Business app**, in the same chat. To the guest it's one
   continuous conversation.
4. The bot stays out of that chat for `handoffPauseHours` (12 by default). It also steps aside
   automatically whenever you reply to a guest by hand.

Guests with a booking in progress or coming up who write about something else ("can we move
it to 3pm?", "where do we meet?") don't get a bot reply. You get an email with the message
instead, at most once every 30 minutes per guest.

Messages from other guests that aren't about tours ("are you open?") are left for you as
usual, with no alert. The FAQ bot planned next will answer those.

### Other alerts

You also get an email when:
- no operator is available (guest was told; you might find something),
- a large group asks (guest was told you'll reply personally),
- something failed (a message couldn't be delivered, a payment link couldn't be created),
- a guest paid after their hold expired (refund or re-book them),
- and, if `notifyOwnerOnBooking` is on, every confirmed booking.

Every finished request is logged to the Google Sheet (if configured) with price, operator
payout and your margin.

Admin commands (replace the key and server):

```bash
# list open requests
curl -H "Authorization: Bearer $ADMIN_API_KEY" https://YOUR-SERVER/api/requests?status=searching

# full history of one booking
curl -H "Authorization: Bearer $ADMIN_API_KEY" https://YOUR-SERVER/api/requests/PLV-7K3M

# guest paid cash / bank transfer → confirm with operator and guest
curl -X POST -H "Authorization: Bearer $ADMIN_API_KEY" https://YOUR-SERVER/api/requests/PLV-7K3M/mark-paid

# hand a chat back to the bot before the pause runs out / see paused chats
curl -X POST -H "Authorization: Bearer $ADMIN_API_KEY" https://YOUR-SERVER/api/guests/50688881234/resume
curl -H "Authorization: Bearer $ADMIN_API_KEY" https://YOUR-SERVER/api/guests/paused

# cancel (guest and operator are told)
curl -X POST -H "Authorization: Bearer $ADMIN_API_KEY" https://YOUR-SERVER/api/requests/PLV-7K3M/cancel

# start a request yourself for a guest who asked by phone or email
curl -X POST -H "Authorization: Bearer $ADMIN_API_KEY" -H "Content-Type: application/json" \
  -d '{"guestPhone":"50588881234","guestName":"Ana","tourId":"surf-lesson","date":"2026-12-18","time":"09:00","pax":2}' \
  https://YOUR-SERVER/api/requests
```

## Google Sheet log (optional)

1. In Google Cloud, create a service account and a JSON key; enable the Google Sheets API.
2. Create a sheet with a tab named `Bookings` and header row:
   `Ref, Created, Closed, Status, Tour, Date, Time, People, Guest, Guest phone, Operator, Amount, Operator payout, Margin, Currency, Payment ID`
3. Share the sheet with the service account's email (Editor).
4. Set `GOOGLE_SHEET_ID` (from the sheet URL) and `GOOGLE_SERVICE_ACCOUNT_JSON` in `.env`.
