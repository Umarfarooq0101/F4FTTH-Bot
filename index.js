require('dotenv').config();
const express = require('express');
const axios = require('axios');
const {google} = require('googleapis');

const app = express();
app.use(express.json());

const {
  WHATSAPP_PHONE_ID, WHATSAPP_TOKEN, SPREADSHEET_ID,
  GOOGLE_CLIENT_EMAIL, GOOGLE_PRIVATE_KEY, STAFF_WEBHOOK,
  SUPPORT_STAFF_NUMBERS, AREA_ALERT_THRESHOLD, AREA_ALERT_WINDOW_MINUTES
} = process.env;

const auth = new google.auth.JWT(
  GOOGLE_CLIENT_EMAIL,
  null,
  GOOGLE_PRIVATE_KEY ? GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n') : '',
  ['https://www.googleapis.com/auth/spreadsheets']
);
const sheets = google.sheets({version: 'v4', auth});

const sendWhatsApp = async (to, body) => {
  const url = `https://graph.facebook.com/v17.0/${WHATSAPP_PHONE_ID}/messages`;
  await axios.post(url, {
    messaging_product: "whatsapp",
    to,
    text: { body }
  }, {
    headers: { Authorization: `Bearer ${WHATSAPP_TOKEN}` }
  });
};

async function getCounter() {
  const range = 'Counters!A2';
  try {
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: SPREADSHEET_ID,
      range
    });
    const value = (res.data && res.data.values && res.data.values[0] && parseInt(res.data.values[0][0])) || 1000;
    return value;
  } catch (e) {
    return 1000;
  }
}
async function setCounter(next) {
  await sheets.spreadsheets.values.update({
    spreadsheetId: SPREADSHEET_ID,
    range: 'Counters!A2',
    valueInputOption: 'RAW',
    requestBody: { values: [[next]] }
  }).catch(()=>{});
}

function formatTicketId(n) {
  return `TKT-${n}`;
}

async function createTicket({phone, name, area, category, details, source='whatsapp'}) {
  const current = await getCounter();
  const next = current + 1;
  const ticketId = formatTicketId(next);
  const now = new Date().toISOString();

  const row = [ticketId, now, phone, name || '', area || '', category || '', details || '', 'Open', '', now, source];
  await sheets.spreadsheets.values.append({
    spreadsheetId: SPREADSHEET_ID,
    range: 'Tickets!A2:K',
    valueInputOption: 'RAW',
    requestBody: { values: [row] }
  }).catch((e)=>{console.error('Append ticket error', e && e.message);});

  await setCounter(next);
  return ticketId;
}

function classifyText(text) {
  if (!text) return 'General';
  const t = text.toLowerCase();
  if (t.includes('no internet') || t.includes('no net') || t.includes('down')) return 'No Internet';
  if (t.includes('slow') || t.includes('speed')) return 'Slow Speed';
  if (t.includes('bill') || t.includes('payment') || t.includes('invoice')) return 'Billing';
  if (t.includes('agent') || t.includes('human') || t.includes('help')) return 'Human Handover';
  return 'General';
}

const HANDOVER_KEYWORDS = ['agent','help','tech','human','operator','representative','support'];

app.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode && token) {
    if (token === process.env.WHATSAPP_VERIFY_TOKEN) {
      return res.status(200).send(challenge);
    } else {
      return res.sendStatus(403);
    }
  }
  res.sendStatus(400);
});

app.post('/webhook', async (req, res) => {
  try {
    const entry = req.body.entry?.[0];
    const change = entry?.changes?.[0];
    const message = change?.value?.messages?.[0];
    if (!message) return res.sendStatus(200);

    const from = message.from;
    const text = message.text?.body?.trim();
    const profileName = change?.value?.contacts?.[0]?.profile?.name || '';

    const menu = `Hi ${profileName || ''} 👋\nReply with:\n1 - No Internet\n2 - Slow Speed\n3 - Billing\nAGENT - talk to human`;

    let reply = menu;
    if (text === '1' || text === '2' || text === '3') {
      if (text === '1') reply = 'Please restart your router and reply DONE when complete.';
      if (text === '2') reply = 'Please run a speed test (speedtest.net) and send the upload/download numbers.';
      if (text === '3') reply = 'Send your account ID or installment number and we will check.';
      await sendWhatsApp(from, reply);
      return res.sendStatus(200);
    }

    const lower = (text||'').toLowerCase();
    if (HANDOVER_KEYWORDS.some(k => lower.includes(k))) {
      const ticketId = await createTicket({
        phone: from,
        name: profileName,
        area: '',
        category: 'Human Handover',
        details: text
      });
      if (STAFF_WEBHOOK) {
        axios.post(STAFF_WEBHOOK, {
          ticketId, phone: from, name: profileName, message: text
        }).catch(()=>{});
      }
      await sendWhatsApp(from, `Thanks — we've created a ticket ${ticketId}. A human will contact you shortly.`);
      return res.sendStatus(200);
    }

    const category = classifyText(text);
    const ticketId = await createTicket({
      phone: from, name: profileName, area: '', category, details: text
    });

    await sendWhatsApp(from, `Thanks — your ticket ${ticketId} has been created. Our team will update you here.`);
    res.sendStatus(200);

  } catch (err) {
    console.error('Webhook error', err?.response?.data || err.message || err);
    res.sendStatus(500);
  }
});

// area alert (simple)
setInterval(async () => {
  try {
    const threshold = parseInt(AREA_ALERT_THRESHOLD || '5');
    const windowMinutes = parseInt(AREA_ALERT_WINDOW_MINUTES || '120');

    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: SPREADSHEET_ID,
      range: 'Tickets!A2:K'
    }).catch(()=>({data:{values:[]}}));
    const rows = res.data.values || [];
    const now = Date.now();
    const areaMap = {};
    rows.forEach(r => {
      const createdAt = new Date(r[1]).getTime();
      const status = r[7] || '';
      const area = (r[4] || 'Unknown').trim();
      if (status.toLowerCase() === 'open' && ((now - createdAt) < windowMinutes * 60 * 1000)) {
        areaMap[area] = (areaMap[area] || 0) + 1;
      }
    });

    for (const area in areaMap) {
      if (areaMap[area] >= threshold) {
        const message = `Heads up — we have ${areaMap[area]} reports in ${area}. Our team is investigating. ETA ~2 hours.`;
        if (STAFF_WEBHOOK) {
          axios.post(STAFF_WEBHOOK, {type:'area_alert', area, count: areaMap[area], message}).catch(()=>{});
        }
      }
    }
  } catch (e) {
    console.error('Area alert error', e?.message || e);
  }
}, 1000 * 60 * 5);

const port = process.env.PORT || 3000;
app.listen(port, () => console.log('Server running on', port));
