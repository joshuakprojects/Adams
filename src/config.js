const fs = require('node:fs');
const path = require('node:path');

const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const env = process.env;

module.exports = {
  port: Number(env.PORT || 3000),
  // Public URL of this app, used for links in texts and Twilio signature checks.
  publicUrl: (env.PUBLIC_URL || `http://localhost:${env.PORT || 3000}`).replace(/\/$/, ''),
  dbPath: env.DB_PATH || path.join(__dirname, '..', 'data', 'dispatch.db'),
  // PostgreSQL: DISPATCH_DATABASE_URL (a database you chose, e.g. Neon) wins over Replit's own DATABASE_URL.
  // channel_binding is dropped from the link (Neon adds it; the database driver here doesn't need it).
  databaseUrl: String(env.DISPATCH_DATABASE_URL || env.DATABASE_URL || '').trim()
    .replace(/([?&])channel_binding=[^&]*&?/, '$1').replace(/[?&]$/, ''),
  databaseSource: env.DISPATCH_DATABASE_URL ? 'DISPATCH_DATABASE_URL' : env.DATABASE_URL ? 'DATABASE_URL' : '',
  timeZone: env.TZ_NAME || 'America/Toronto',
  // Where scale ticket photos are stored.
  uploadDir: env.UPLOAD_DIR || path.join(__dirname, '..', 'data', 'uploads'),
  // Default time to text drivers tomorrow's jobs (HH:MM, blank = off). Can be changed on the Setup tab.
  lineupTime: env.LINEUP_TIME ?? '17:00',
  companyName: env.COMPANY_NAME || 'ADAMS BROS',
  // Printed on work orders, as on the paper forms.
  company: {
    legalName: env.COMPANY_LEGAL_NAME || 'Adams Bros. Construction Ltd.',
    address: env.COMPANY_ADDRESS || '116 William St., Parry Sound, ON  P2A 1V8',
    phone: env.COMPANY_PHONE || '(705) 746-2962',
    email: env.COMPANY_EMAIL || 'info@adamsbros.ca',
    website: env.COMPANY_WEBSITE || 'www.adamsbros.ca',
    hst: env.COMPANY_HST || 'R100046929',
  },
  // Map view: a Google Maps browser key (Maps JavaScript API + Geocoding API), restricted to this site's address.
  maps: {
    key: env.GOOGLE_MAPS_API_KEY || '',
    // A second key used by the server for driving distances (Geocoding API + Routes API). Google doesn't accept
    // website-restricted keys from a server, so this one is restricted by API instead.
    serverKey: env.GOOGLE_MAPS_SERVER_KEY || '',
    mapId: env.GOOGLE_MAPS_MAP_ID || 'DEMO_MAP_ID',
    yard: env.YARD_ADDRESS || '116 William St, Parry Sound, ON P2A 1V8',
  },
  dispatchPhone: env.DISPATCH_PHONE || '+17057462962',
  twilio: {
    accountSid: env.TWILIO_ACCOUNT_SID || '',
    authToken: env.TWILIO_AUTH_TOKEN || '',
    fromNumber: env.TWILIO_FROM_NUMBER || '',
  },
  admin: {
    email: env.ADMIN_EMAIL || '',
    password: env.ADMIN_PASSWORD || '',
  },
  // Which company sends the texts: 'twilio' (default) or 'sunwire' (SolSwitch, from the office number).
  smsProvider: String(env.SMS_PROVIDER || 'twilio').toLowerCase() === 'sunwire' ? 'sunwire' : 'twilio',
  sunwire: {
    smsUrl: env.SUNWIRE_SMS_URL || '',
    mmsUrl: env.SUNWIRE_MMS_URL || '',
    fromNumber: env.SUNWIRE_FROM_NUMBER || '',
    key: env.SUNWIRE_KEY || '', // sent with each text, if Sunwire set one up
    inboundKey: env.SUNWIRE_INBOUND_KEY || env.SUNWIRE_KEY || '', // Sunwire includes it with incoming texts
  },
  // A fixed-IP relay for providers that only accept known IP addresses (http://user:pass@host:port). Blank = direct.
  outboundProxy: env.OUTBOUND_PROXY_URL || '',
  // QuickBooks Online (an Intuit developer app). Nothing is sent until an admin connects and switches it on.
  qbo: {
    clientId: env.QBO_CLIENT_ID || '',
    clientSecret: env.QBO_CLIENT_SECRET || '',
    environment: env.QBO_ENVIRONMENT === 'production' ? 'production' : 'sandbox',
  },
  // Email (Sign-offs), through Resend (the same account as the website). Blank = no email: copy or text the link instead.
  email: {
    resendKey: env.RESEND_API_KEY || '',
    from: env.EMAIL_FROM || '', // e.g. "Adams Bros <office@adamsbros.ca>" on a domain verified in Resend
    replyTo: env.EMAIL_REPLY_TO || '',
  },
  // The one login allowed to add, change and remove logins.
  ownerEmail: String(env.OWNER_EMAIL || 'josh@adamsbros.ca').trim().toLowerCase(),
  cookieSecure: env.COOKIE_SECURE === 'true',
  // Shared secret the website sends with each order (Authorization: Bearer <key>). Blank = intake off.
  intakeKey: env.INTAKE_KEY || '',
};

module.exports.smsEnabled = module.exports.smsProvider === 'sunwire'
  ? Boolean(module.exports.sunwire.smsUrl && module.exports.sunwire.fromNumber)
  : Boolean(module.exports.twilio.accountSid && module.exports.twilio.authToken && module.exports.twilio.fromNumber);
