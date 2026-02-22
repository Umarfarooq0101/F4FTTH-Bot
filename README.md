# Optome WhatsApp Bot (Ready-to-deploy)

This repository contains a lightweight Node.js webhook that connects WhatsApp Cloud API to Google Sheets for ticketing.

## What's included
- `index.js` — webhook server handling incoming WhatsApp messages and creating tickets in Google Sheets.
- `.env.example` — environment variables you must set.
- `Dockerfile` and `Procfile` — ready for Render / Railway / Heroku-like deployments.
- `examples/` — CSV files for Tickets and Counters.
- `message-flow.svg` — simple visual diagram of message flow.

## Quick start (local)
1. Copy `.env.example` to `.env` and fill values.
2. Install:
```bash
npm install
```
3. Run:
```bash
node index.js
```
4. Expose publicly (ngrok / deploy) and configure Meta WhatsApp webhook to `https://<your-domain>/webhook`

## Google Sheets setup
1. Create spreadsheet and add two sheets: `Tickets` and `Counters`.
2. Share spreadsheet with your Google Service Account email (from service account JSON).
3. Put spreadsheet ID into `SPREADSHEET_ID` env var.
4. Initialize `Counters!A2` with `1000`.

## Deploy
- On Render: create a new Web Service, connect repo, set environment variables.
- On Railway: create service, set env vars.

## Security
- Keep `WHATSAPP_TOKEN` and `GOOGLE_PRIVATE_KEY` secret.
- Rotate tokens periodically.

## Notes
- This is a simple starting point. For production, add persistent datastore, authentication for admin routes, and proper error handling.
