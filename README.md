# Playa
Development workspace for custom applications and tools for Playa Los Vivos Resort

## Tour bot (WhatsApp)

Takes you out of the middle of tour bookings:

1. A guest messages your WhatsApp about tours → the bot shows the tour menu and asks
   day, time and number of people (English or Spanish).
2. The bot asks your operators on WhatsApp with **Yes / No** buttons, all at once or one by
   one in your order of preference.
3. The first operator to say yes gets it; the guest gets an ONVO payment link (card or
   SINPE Móvil, in colones).
4. When the guest pays, the operator gets the confirmation with the guest's details, the guest
   gets their confirmation, and the booking is logged.

You're only pulled in when something needs you: a guest asks something the menu can't
answer or asks for a person, a large group, no one available, a failed payment link, or a
guest paying after their hold expired. The guest just sees "Let me check on that…" (or
nothing) and you get an email alert with what they wrote; you reply in the same chat and the bot
steps aside. Messages that aren't about tours are left alone for you to answer as usual.

```bash
npm install
npm run simulate        # watch a full booking play out (add "es" for Spanish)
npm test
npm start               # needs config/*.json and .env. See docs/SETUP.md
```

**Going live:** follow [docs/SETUP.md](docs/SETUP.md) (WhatsApp Cloud API, the message
template to submit, ONVO Pay, email alerts, hosting).

### Code map

| File | What it does |
|---|---|
| `src/guest-flow.js` | The guest conversation: tour → day → time → people → confirm |
| `src/tour-service.js` | Asking operators, first-yes-wins, payment links, confirmations, timeouts |
| `src/messages.js` | Everything the bot says. Edit it to match your voice |
| `src/app.js` | Webhooks (WhatsApp, payments), admin API, payment pages |
| `src/whatsapp.js` | WhatsApp Cloud API client |
| `src/payments/index.js` | ONVO Pay (card + SINPE Móvil), or "manual" (you mark bookings paid) |
| `src/alerts.js` | Alerts to you, by email |
| `src/sheets.js` | Optional Google Sheet booking log |
| `src/db.js` | SQLite storage |
| `config/*.example.json` | Settings, tours and operators to copy and fill in |
