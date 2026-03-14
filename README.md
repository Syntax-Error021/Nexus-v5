# Nexus Dating App v5

**Date Mutuals, Not Strangers.** — Full production setup guide.

## Quick Start (no config needed)

```cmd
node server.js
```
App runs at http://localhost:3000 — OTP codes print to terminal.

---

## 1. Supabase (database + real-time)

```cmd
set SUPABASE_URL=https://xxx.supabase.co
set SUPABASE_ANON_KEY=eyJ...
set SUPABASE_SERVICE_KEY=eyJ...
node server.js
```

Run `supabase-schema.sql` in your Supabase SQL Editor first.
Enable Realtime: Supabase → Database → Replication → Add `messages` and `matches` tables.

---

## 2. Real SMS (pick one)

### Africa's Talking (recommended for SA/Africa)
1. Sign up at https://africastalking.com
2. Get your API Key + Username from the dashboard

```cmd
set SMS_PROVIDER=africastalking
set AT_API_KEY=your-api-key
set AT_USERNAME=your-username
```

### Twilio (global)
1. Sign up at https://twilio.com
2. Get SID, Auth Token, and a phone number

```cmd
set SMS_PROVIDER=twilio
set TWILIO_SID=ACxxxxxxx
set TWILIO_TOKEN=your-auth-token
set TWILIO_FROM=+1XXXXXXXXXX
```

---

## 3. Facebook & Instagram Login (real accounts)

### Facebook
1. Go to https://developers.facebook.com → My Apps → Create App
2. Add "Facebook Login" product
3. Settings → Basic → copy App ID and App Secret
4. Facebook Login → Settings → add Valid OAuth Redirect URI:
   `https://your-domain.com/auth/facebook/callback`

```cmd
set FB_APP_ID=123456789
set FB_APP_SECRET=abc123
```

### Instagram
1. Same Facebook App → add "Instagram Basic Display" product
2. Add redirect URI: `https://your-domain.com/auth/instagram/callback`

```cmd
set IG_APP_ID=123456789
set IG_APP_SECRET=abc123
```

---

## 4. Push Notifications (Web Push)

Generate VAPID keys (one time only):
```cmd
node -e "
const c=require('crypto');
const priv=c.generateKeyPairSync('ec',{namedCurve:'P-256'});
console.log('Generate VAPID keys — use a proper web-push library for production');
"
```
Or use: https://vapidkeys.com (free generator)

```cmd
set VAPID_PUBLIC_KEY=BExamplePublicKey...
set VAPID_PRIVATE_KEY=ExamplePrivateKey...
set VAPID_EMAIL=mailto:you@yourdomain.com
```

---

## 5. Deploy to Railway (go live)

1. Push to GitHub
2. Railway.app → New Project → Deploy from GitHub
3. Add all env vars in Railway Variables tab
4. Set `APP_URL` to your Railway domain:
   ```
   APP_URL=https://nexus-xxx.railway.app
   ```

---

## All env vars at once (Windows CMD)

```cmd
set SUPABASE_URL=https://xxx.supabase.co
set SUPABASE_ANON_KEY=eyJ...
set SUPABASE_SERVICE_KEY=eyJ...
set SMS_PROVIDER=africastalking
set AT_API_KEY=your-key
set AT_USERNAME=sandbox
set FB_APP_ID=your-fb-app-id
set FB_APP_SECRET=your-fb-secret
set VAPID_PUBLIC_KEY=your-vapid-public
set VAPID_PRIVATE_KEY=your-vapid-private
set VAPID_EMAIL=mailto:you@domain.com
set APP_URL=http://localhost:3000
set ADMIN_PASS=your-secure-password
node server.js
```

---

## Feature checklist

| Feature | Status | How to enable |
|---|---|---|
| Phone OTP | ✅ Always works | Console mode (free), or set SMS_PROVIDER |
| Real SMS | ⚙️ Optional | Set SMS_PROVIDER + keys |
| Facebook login | ⚙️ Optional | Set FB_APP_ID + FB_APP_SECRET |
| Instagram login | ⚙️ Optional | Set IG_APP_ID + IG_APP_SECRET |
| Supabase DB | ⚙️ Optional | Set SUPABASE_URL + key |
| Real-time chat | ⚙️ Optional | Requires Supabase + Realtime enabled |
| Push notifications | ⚙️ Optional | Set VAPID keys |
| PWA install | ✅ Always works | Served automatically |
| Persistent sessions | ✅ (localStorage) | + Supabase for cross-device |

Admin panel: http://localhost:3000 → Login → Admin button
Default password: `nexus_admin_2025`
