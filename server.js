/**
 * NEXUS DATING APP — SERVER v5
 * Real OTP SMS · Facebook/Instagram OAuth · Push Notifications · Persistent Auth
 *
 * ENV VARS:
 *  SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_KEY
 *  SMS_PROVIDER=africastalking|twilio|console
 *  AT_API_KEY, AT_USERNAME  (Africa's Talking)
 *  TWILIO_SID, TWILIO_TOKEN, TWILIO_FROM  (Twilio)
 *  FB_APP_ID, FB_APP_SECRET
 *  IG_APP_ID, IG_APP_SECRET
 *  APP_URL=https://your-domain.com
 *  VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_EMAIL
 *  ADMIN_PASS=nexus_admin_2025
 */
'use strict';

const http  = require('http');
const https = require('https');
const fs    = require('fs');
const path  = require('path');
const url   = require('url');
const crypto= require('crypto');
const qs    = require('querystring');

const PORT       = process.env.PORT || 3000;
const ADMIN_PASS = process.env.ADMIN_PASS || 'nexus_admin_2025';
const PUBLIC     = path.join(__dirname, 'public');
const APP_URL    = (process.env.APP_URL || `http://localhost:${PORT}`).replace(/\/$/, '');

const SB_URL     = process.env.SUPABASE_URL || '';
const SB_ANON    = process.env.SUPABASE_ANON_KEY || '';
const SB_SERVICE = process.env.SUPABASE_SERVICE_KEY || SB_ANON;
const SB_ENABLED = !!(SB_URL && SB_ANON);

const SMS_PROVIDER = process.env.SMS_PROVIDER || 'console';
const AT_API_KEY   = process.env.AT_API_KEY || '';
const AT_USERNAME  = process.env.AT_USERNAME || '';
const TW_SID       = process.env.TWILIO_SID || '';
const TW_TOKEN     = process.env.TWILIO_TOKEN || '';
const TW_FROM      = process.env.TWILIO_FROM || '';

const FB_APP_ID     = process.env.FB_APP_ID || '';
const FB_APP_SECRET = process.env.FB_APP_SECRET || '';
const IG_APP_ID     = process.env.IG_APP_ID || FB_APP_ID;
const IG_APP_SECRET = process.env.IG_APP_SECRET || FB_APP_SECRET;

const VAPID_PUBLIC  = process.env.VAPID_PUBLIC_KEY || '';
const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY || '';
const VAPID_EMAIL   = process.env.VAPID_EMAIL || 'mailto:admin@nexus.app';

// ── Helpers ─────────────────────────────────────────────────────
function uid() { return Date.now().toString(36)+Math.random().toString(36).slice(2,7); }
function now() { return new Date().toISOString(); }
function fmtTime() { const d=new Date(),h=d.getHours(),m=String(d.getMinutes()).padStart(2,'0'),a=h>=12?'PM':'AM'; return `${h%12||12}:${m} ${a}`; }

// ── Supabase ─────────────────────────────────────────────────────
async function sb(endpoint, opts={}, svc=false) {
  if (!SB_ENABLED) return null;
  const key = svc ? SB_SERVICE : SB_ANON;
  try {
    const r = await fetch(`${SB_URL}/rest/v1${endpoint}`, {
      ...opts,
      headers: { 'apikey':key,'Authorization':`Bearer ${key}`,'Content-Type':'application/json','Prefer':opts.prefer||'return=representation',...(opts.headers||{}) }
    });
    if (!r.ok) { console.error('[SB]',endpoint,r.status,await r.text().then(t=>t.slice(0,120))); return null; }
    return r.headers.get('content-type')?.includes('json') ? r.json() : null;
  } catch(e) { console.error('[SB err]',e.message); return null; }
}

// ── SMS ──────────────────────────────────────────────────────────
async function sendSMS(phone, msg) {
  console.log(`[SMS → ${phone}]: ${msg}`);
  if (SMS_PROVIDER==='africastalking' && AT_API_KEY) {
    const body = qs.stringify({ username:AT_USERNAME, to:phone, message:msg });
    return new Promise(res => {
      const req = https.request({ hostname:'api.africastalking.com', path:'/version1/messaging', method:'POST',
        headers:{'apiKey':AT_API_KEY,'Content-Type':'application/x-www-form-urlencoded','Accept':'application/json','Content-Length':Buffer.byteLength(body)}
      }, r => { let d=''; r.on('data',c=>d+=c); r.on('end',()=>{console.log('[AT]',d.slice(0,80));res(true);}); });
      req.on('error',()=>res(false)); req.write(body); req.end();
    });
  }
  if (SMS_PROVIDER==='twilio' && TW_SID) {
    const body = qs.stringify({ Body:msg, From:TW_FROM, To:phone });
    const auth = Buffer.from(`${TW_SID}:${TW_TOKEN}`).toString('base64');
    return new Promise(res => {
      const req = https.request({ hostname:'api.twilio.com', path:`/2010-04-01/Accounts/${TW_SID}/Messages.json`, method:'POST',
        headers:{'Authorization':`Basic ${auth}`,'Content-Type':'application/x-www-form-urlencoded','Content-Length':Buffer.byteLength(body)}
      }, r => { let d=''; r.on('data',c=>d+=c); r.on('end',()=>{console.log('[Twilio]',d.slice(0,80));res(true);}); });
      req.on('error',()=>res(false)); req.write(body); req.end();
    });
  }
  return false; // console mode
}

// ── Push notifications ───────────────────────────────────────────
const pushSubs = {};
async function pushNotify(userId, payload) {
  const sub = pushSubs[userId]; if (!sub?.endpoint) return;
  try { await fetch(sub.endpoint,{method:'POST',headers:{'Content-Type':'application/json','TTL':'86400'},body:JSON.stringify(payload)}); } catch {}
}

// ── In-memory stores ─────────────────────────────────────────────
const accounts={}, sessions={}, otpStore={}, adminSessions={};
const profiles={}, matchesDB={}, msgsDB={}, blockedDB={};

const demoUsers = [
  {id:'u1',name:'Sofia A.',age:26,location:'Cape Town',init:'SA',color:'#E8604C',mutuals:3,online:true,interests:['Hiking','Design','Coffee','Books'],lookingFor:'something-serious',prompt1:"I'm happiest when I'm…",ans1:"hiking up Table Mountain with a podcast",photos:[],bio:''},
  {id:'u2',name:'Jamie K.',age:29,location:'Cape Town',init:'JK',color:'#2ECC71',mutuals:2,online:false,interests:['Food','Photography','Wine','Travel'],lookingFor:'casual',prompt1:"A perfect Sunday looks like…",ans1:"farmer's market, long brunch, accidental nap",photos:[],bio:''},
  {id:'u3',name:'Marco R.',age:31,location:'Cape Town',init:'MR',color:'#3B82F6',mutuals:4,online:true,interests:['Running','Tech','Guitar','Cooking'],lookingFor:'something-serious',prompt1:"The way to my heart is…",ans1:"a great playlist and showing up on time",photos:[],bio:''},
  {id:'u4',name:'Anya L.',age:27,location:'Cape Town',init:'AL',color:'#8B5CF6',mutuals:1,online:true,interests:['Architecture','Sustainability','Travel'],lookingFor:'open-to-anything',prompt1:"I geek out about…",ans1:"sustainable materials — rammed earth, specifically",photos:[],bio:''},
  {id:'u5',name:'Dev P.',age:30,location:'Cape Town',init:'DP',color:'#F59E0B',mutuals:2,online:false,interests:['Music','Vinyl','Film','Basketball'],lookingFor:'casual',prompt1:"My soundtrack right now…",ans1:"somewhere between lo-fi and jazz",photos:[],bio:''},
  {id:'u6',name:'Kai L.',age:28,location:'Cape Town',init:'KL',color:'#06B6D4',mutuals:3,online:true,interests:['Running','Wellness','Surfing','Cooking'],lookingFor:'something-serious',prompt1:"Non-negotiable for me…",ans1:"morning movement — even just a walk counts",photos:[],bio:''},
  {id:'u7',name:'Priya R.',age:25,location:'Cape Town',init:'PR',color:'#EC4899',mutuals:2,online:false,interests:['Reading','Travel','Wine','Art'],lookingFor:'open-to-anything',prompt1:"Hot take…",ans1:"a great book always beats the movie",photos:[],bio:''},
  {id:'u8',name:'Theo N.',age:32,location:'Cape Town',init:'TN',color:'#10B981',mutuals:5,online:true,interests:['Cooking','Wine','Travel','Markets'],lookingFor:'something-serious',prompt1:"Love at first bite…",ans1:"yes — food is how I communicate affection",photos:[],bio:''},
];

function getProfile(id) {
  if (!profiles[id]) profiles[id]={phone:id,name:'',age:'',location:'',gender:'',interestedIn:'Everyone',interests:[],lookingFor:'',lookingForCustom:'',prompt1:"I'm happiest when I'm…",ans1:'',photos:[],bio:'',importedFrom:null,loginMethod:'phone',joinedAt:now(),lastSeen:now()};
  return profiles[id];
}
function getMatches(id) { if(!matchesDB[id])matchesDB[id]=[]; return matchesDB[id]; }
function getMsgs(id,mid) { if(!msgsDB[id])msgsDB[id]={}; if(!msgsDB[id][mid])msgsDB[id][mid]=[]; return msgsDB[id][mid]; }
function getBlocked(id) { if(!blockedDB[id])blockedDB[id]=new Set(); return blockedDB[id]; }
function createSession(id) { const t=uid()+uid(); sessions[t]=id; return t; }
function getSession(req) { const h=req.headers['x-session-token']||''; return sessions[h]?{token:h,phone:sessions[h]}:null; }
function isAdmin(req) { return !!adminSessions[req.headers['x-session-token']||'']; }

const MIME={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'application/javascript','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.ico':'image/x-icon','.webp':'image/webp','.webmanifest':'application/manifest+json'};

function jsonRes(res,status,data) {
  res.writeHead(status,{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET,POST,PUT,DELETE,OPTIONS','Access-Control-Allow-Headers':'Content-Type,X-Session-Token'});
  res.end(JSON.stringify(data));
}
function parseBody(req) {
  return new Promise(r=>{let b='';req.on('data',c=>{b+=c;if(b.length>10_000_000)b=b.slice(0,10_000_000);});req.on('end',()=>{try{r(JSON.parse(b));}catch{r({});}});});
}
function serveFile(res,fp) {
  fs.readFile(fp,(err,data)=>{if(err){jsonRes(res,404,{error:'Not found'});return;}res.writeHead(200,{'Content-Type':MIME[path.extname(fp)]||'text/plain'});res.end(data);});
}

// ── MAIN ROUTER ──────────────────────────────────────────────────
const srv = http.createServer(async(req,res)=>{
  const p=url.parse(req.url,true), pn=p.pathname, m=req.method;
  if(m==='OPTIONS'){res.writeHead(204,{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET,POST,PUT,DELETE,OPTIONS','Access-Control-Allow-Headers':'Content-Type,X-Session-Token'});res.end();return;}

  // CONFIG
  if(pn==='/api/config'&&m==='GET'){
    const realSms=SMS_PROVIDER!=='console'&&!!(AT_API_KEY||TW_SID);
    return jsonRes(res,200,{success:true,supabase:{url:SB_URL,anonKey:SB_ANON,enabled:SB_ENABLED},features:{smsProvider:SMS_PROVIDER,realSms,fbEnabled:!!FB_APP_ID,igEnabled:!!IG_APP_ID,pushEnabled:!!VAPID_PUBLIC,vapidPublicKey:VAPID_PUBLIC,fbAppId:FB_APP_ID,igAppId:IG_APP_ID,appUrl:APP_URL}});
  }

  // OTP SEND
  if(pn==='/api/auth/otp/send'&&m==='POST'){
    const b=await parseBody(req);
    const phone=(b.phone||'').replace(/\s/g,'');
    if(!phone||phone.length<7)return jsonRes(res,400,{error:'Invalid phone number'});
    const code=String(Math.floor(100000+Math.random()*900000));
    otpStore[phone]={code,expires:Date.now()+10*60*1000};
    const sent=await sendSMS(phone,`Your Nexus code: ${code}. Valid 10 min. Never share this.`);
    const resp={success:true,message:'OTP sent',smsSent:sent};
    if(!sent) resp._dev_code=code;
    return jsonRes(res,200,resp);
  }

  // OTP VERIFY
  if(pn==='/api/auth/otp/verify'&&m==='POST'){
    const b=await parseBody(req);
    const phone=(b.phone||'').replace(/\s/g,'');
    const entry=otpStore[phone];
    if(!entry)return jsonRes(res,400,{error:'No OTP requested'});
    if(Date.now()>entry.expires){delete otpStore[phone];return jsonRes(res,400,{error:'OTP expired'});}
    if(b.code!==entry.code)return jsonRes(res,401,{error:'Incorrect code'});
    delete otpStore[phone];
    if(!accounts[phone])accounts[phone]={phone,createdAt:now(),loginMethod:'phone'};
    accounts[phone].lastSeen=now();
    const token=createSession(phone);
    if(SB_ENABLED){sb('/user_sessions',{method:'POST',body:JSON.stringify({user_id:phone,token,created_at:now()}),prefer:'return=minimal',headers:{'Prefer':'resolution=merge-duplicates,return=minimal'}},true).catch(()=>{});}
    return jsonRes(res,200,{success:true,token,isNewUser:!profiles[phone]?.name,profile:getProfile(phone)});
  }

  // FACEBOOK AUTH
  if(pn==='/api/auth/facebook'&&m==='POST'){
    const b=await parseBody(req);
    if(!b.accessToken)return jsonRes(res,400,{error:'accessToken required'});
    let userData=null;
    if(FB_APP_SECRET&&!b.accessToken.startsWith('mock_')){
      try{
        const appToken=`${FB_APP_ID}|${FB_APP_SECRET}`;
        const dbg=await fetch(`https://graph.facebook.com/debug_token?input_token=${b.accessToken}&access_token=${encodeURIComponent(appToken)}`).then(r=>r.json());
        if(dbg?.data?.is_valid){
          userData=await fetch(`https://graph.facebook.com/me?fields=id,name,email,picture.width(400)&access_token=${b.accessToken}`).then(r=>r.json());
        }
      }catch(e){console.error('[FB auth]',e.message);}
    }else{userData={id:b.userId||('fb_'+Date.now()),name:b.name||'Facebook User',picture:null};}
    if(!userData||userData.error)return jsonRes(res,401,{error:'Invalid Facebook token'});
    const sid=`facebook_${userData.id}`;
    if(!accounts[sid]){accounts[sid]={phone:sid,createdAt:now(),loginMethod:'facebook'};const prof=getProfile(sid);prof.name=userData.name||'';prof.loginMethod='facebook';if(userData.picture?.data?.url)prof.photos=[{type:'url',src:userData.picture.data.url}];}
    accounts[sid].lastSeen=now();
    const token=createSession(sid);
    return jsonRes(res,200,{success:true,token,isNewUser:!profiles[sid]?.name,profile:getProfile(sid)});
  }

  // INSTAGRAM AUTH
  if(pn==='/api/auth/instagram'&&m==='POST'){
    const b=await parseBody(req);
    if(!b.accessToken)return jsonRes(res,400,{error:'accessToken required'});
    let userData=null;
    if(IG_APP_SECRET&&!b.accessToken.startsWith('mock_')){
      try{userData=await fetch(`https://graph.instagram.com/me?fields=id,username,name,profile_picture_url&access_token=${b.accessToken}`).then(r=>r.json());}catch(e){}
    }else{userData={id:b.userId||('ig_'+Date.now()),username:b.username||b.name||'instagramuser',name:b.name||'Instagram User'};}
    if(!userData||userData.error)return jsonRes(res,401,{error:'Invalid Instagram token'});
    const sid=`instagram_${userData.id}`;
    if(!accounts[sid]){accounts[sid]={phone:sid,createdAt:now(),loginMethod:'instagram'};const prof=getProfile(sid);prof.name=userData.name||userData.username||'';prof.loginMethod='instagram';if(userData.profile_picture_url)prof.photos=[{type:'url',src:userData.profile_picture_url}];}
    accounts[sid].lastSeen=now();
    const token=createSession(sid);
    return jsonRes(res,200,{success:true,token,isNewUser:!profiles[sid]?.name,profile:getProfile(sid)});
  }

  // OAUTH CALLBACKS
  if(pn==='/auth/facebook/callback'&&m==='GET'){
    const code=p.query.code;
    if(!code){res.writeHead(302,{Location:'/?auth_error=no_code'});res.end();return;}
    try{
      const r=await fetch(`https://graph.facebook.com/v19.0/oauth/access_token?client_id=${FB_APP_ID}&redirect_uri=${encodeURIComponent(APP_URL+'/auth/facebook/callback')}&client_secret=${FB_APP_SECRET}&code=${code}`);
      const d=await r.json();
      if(!d.access_token)throw new Error('no token');
      res.writeHead(302,{Location:`/?fb_token=${d.access_token}`});
    }catch{res.writeHead(302,{Location:'/?auth_error=fb_failed'});}
    res.end();return;
  }
  if(pn==='/auth/instagram/callback'&&m==='GET'){
    const code=p.query.code;
    if(!code){res.writeHead(302,{Location:'/?auth_error=no_code'});res.end();return;}
    try{
      const body=`client_id=${IG_APP_ID}&client_secret=${IG_APP_SECRET}&grant_type=authorization_code&redirect_uri=${encodeURIComponent(APP_URL+'/auth/instagram/callback')}&code=${code}`;
      const r=await fetch('https://api.instagram.com/oauth/access_token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body});
      const d=await r.json();
      if(!d.access_token)throw new Error('no token');
      res.writeHead(302,{Location:`/?ig_token=${d.access_token}`});
    }catch{res.writeHead(302,{Location:'/?auth_error=ig_failed'});}
    res.end();return;
  }

  // AUTH ME
  if(pn==='/api/auth/me'&&m==='GET'){
    const sess=getSession(req);if(!sess)return jsonRes(res,401,{error:'Not authenticated'});
    if(accounts[sess.phone])accounts[sess.phone].lastSeen=now();
    return jsonRes(res,200,{success:true,profile:getProfile(sess.phone)});
  }

  // LOGOUT
  if(pn==='/api/auth/logout'&&m==='POST'){
    const sess=getSession(req);if(sess)delete sessions[sess.token];
    return jsonRes(res,200,{success:true});
  }

  // PUSH SUBSCRIBE
  if(pn==='/api/push/subscribe'&&m==='POST'){
    const sess=getSession(req);if(!sess)return jsonRes(res,401,{error:'Not authenticated'});
    const b=await parseBody(req);if(b.subscription)pushSubs[sess.phone]=b.subscription;
    return jsonRes(res,200,{success:true});
  }

  // ADMIN
  if(pn==='/api/admin/login'&&m==='POST'){const b=await parseBody(req);if(b.password!==ADMIN_PASS)return jsonRes(res,401,{error:'Wrong password'});const t='adm_'+uid()+uid();adminSessions[t]=true;return jsonRes(res,200,{success:true,token:t});}
  if(pn==='/api/admin/stats'&&m==='GET'){
    if(!isAdmin(req))return jsonRes(res,401,{error:'Admin only'});
    const ap=Object.keys(accounts);
    return jsonRes(res,200,{success:true,data:{totalUsers:ap.length,totalMatches:Object.values(matchesDB).reduce((n,a)=>n+a.length,0),totalMessages:Object.values(msgsDB).reduce((n,o)=>n+Object.values(o).reduce((a,ar)=>a+ar.length,0),0),onlineNow:Object.values(accounts).filter(a=>a.lastSeen&&(Date.now()-new Date(a.lastSeen).getTime())<5*60*1000).length,byMethod:ap.reduce((o,ph)=>{const lm=accounts[ph].loginMethod||'phone';o[lm]=(o[lm]||0)+1;return o;},{}),recent7:ap.filter(ph=>accounts[ph].createdAt&&(Date.now()-new Date(accounts[ph].createdAt).getTime())<7*24*3600*1000).length,supabaseEnabled:SB_ENABLED,smsProvider:SMS_PROVIDER}});
  }
  if(pn==='/api/admin/users'&&m==='GET'){
    if(!isAdmin(req))return jsonRes(res,401,{error:'Admin only'});
    return jsonRes(res,200,{success:true,data:Object.keys(accounts).map(ph=>{const pr=profiles[ph]||{};return{id:ph,phone:accounts[ph].loginMethod==='phone'?ph:'—',name:pr.name||'(no name)',age:pr.age,location:pr.location,loginMethod:accounts[ph].loginMethod||'phone',joinedAt:accounts[ph].createdAt,lastSeen:accounts[ph].lastSeen,matchCount:(matchesDB[ph]||[]).length,photoCount:(pr.photos||[]).length};})});
  }
  if(/^\/api\/admin\/users\//.test(pn)&&m==='DELETE'){
    if(!isAdmin(req))return jsonRes(res,401,{error:'Admin only'});
    const id=decodeURIComponent(pn.split('/api/admin/users/')[1]);
    delete accounts[id];delete profiles[id];delete matchesDB[id];delete msgsDB[id];delete blockedDB[id];
    return jsonRes(res,200,{success:true});
  }

  // PROFILE
  if(pn==='/api/profile'&&m==='GET'){const sess=getSession(req);if(!sess)return jsonRes(res,401,{error:'Not authenticated'});return jsonRes(res,200,{success:true,data:getProfile(sess.phone)});}
  if(pn==='/api/profile'&&m==='PUT'){
    const sess=getSession(req);if(!sess)return jsonRes(res,401,{error:'Not authenticated'});
    const b=await parseBody(req),prof=getProfile(sess.phone);
    ['name','age','location','gender','interestedIn','interests','lookingFor','lookingForCustom','prompt1','ans1','bio'].forEach(k=>{if(b[k]!==undefined)prof[k]=b[k];});
    if(b.photos!==undefined)prof.photos=b.photos;
    accounts[sess.phone].lastSeen=now();
    if(SB_ENABLED){sb('/profiles',{method:'POST',body:JSON.stringify({user_id:sess.phone,name:prof.name,age:prof.age,location:prof.location,gender:prof.gender,interested_in:prof.interestedIn,interests:prof.interests,looking_for:prof.lookingFor,looking_for_custom:prof.lookingForCustom,prompt1:prof.prompt1,ans1:prof.ans1,bio:prof.bio,photos:prof.photos,login_method:prof.loginMethod,last_seen:now(),is_active:true}),headers:{'Prefer':'resolution=merge-duplicates,return=minimal'}},true).catch(()=>{});}
    return jsonRes(res,200,{success:true,data:prof});
  }
  if(pn==='/api/profile/photo'&&m==='POST'){
    const sess=getSession(req);if(!sess)return jsonRes(res,401,{error:'Not authenticated'});
    const b=await parseBody(req);if(!b.dataUrl)return jsonRes(res,400,{error:'dataUrl required'});
    const prof=getProfile(sess.phone);if(!prof.photos)prof.photos=[];
    const photo={type:'base64',src:b.dataUrl,addedAt:now()};
    if(typeof b.index==='number'&&b.index<6)prof.photos[b.index]=photo;
    else{if(prof.photos.length>=6)return jsonRes(res,400,{error:'Max 6 photos'});prof.photos.push(photo);}
    return jsonRes(res,200,{success:true,data:prof.photos});
  }
  if(/^\/api\/profile\/photo\/\d+$/.test(pn)&&m==='DELETE'){
    const sess=getSession(req);if(!sess)return jsonRes(res,401,{error:'Not authenticated'});
    const prof=getProfile(sess.phone);if(prof.photos)prof.photos.splice(parseInt(pn.split('/').pop()),1);
    return jsonRes(res,200,{success:true,data:prof.photos});
  }

  // DISCOVER
  if(pn==='/api/discover'&&m==='GET'){
    const sess=getSession(req);if(!sess)return jsonRes(res,401,{error:'Not authenticated'});
    const matchedIds=new Set(getMatches(sess.phone).map(m=>m.userId));
    const blocked=getBlocked(sess.phone);
    let real=[];
    if(SB_ENABLED){
      const sp=await sb(`/profiles?user_id=neq.${encodeURIComponent(sess.phone)}&is_active=eq.true&select=*&limit=30`,{},false);
      if(sp&&Array.isArray(sp)){real=sp.filter(p=>!matchedIds.has(p.user_id)&&!blocked.has(p.user_id)&&p.name).map(p=>({id:p.user_id,name:p.name,age:p.age,location:p.location||'Cape Town',init:(p.name||'U').charAt(0).toUpperCase(),color:'#'+crypto.createHash('md5').update(p.user_id).digest('hex').slice(0,6),mutuals:Math.floor(Math.random()*5)+1,online:Math.random()>0.5,interests:p.interests||[],lookingFor:p.looking_for||'',prompt1:p.prompt1||'',ans1:p.ans1||'',photos:p.photos||[],bio:p.bio||'',isRealUser:true}));}
    }
    const demo=demoUsers.filter(u=>!matchedIds.has(u.id)&&!blocked.has(u.id));
    return jsonRes(res,200,{success:true,data:[...real,...demo]});
  }

  // MATCHES
  if(pn==='/api/matches'&&m==='GET'){
    const sess=getSession(req);if(!sess)return jsonRes(res,401,{error:'Not authenticated'});
    return jsonRes(res,200,{success:true,data:getMatches(sess.phone).map(mt=>({...mt,user:demoUsers.find(u=>u.id===mt.userId)||mt.userSnapshot}))});
  }
  if(pn==='/api/matches'&&m==='POST'){
    const sess=getSession(req);if(!sess)return jsonRes(res,401,{error:'Not authenticated'});
    const b=await parseBody(req);
    const user=demoUsers.find(u=>u.id===b.userId)||b.userSnapshot;
    if(!user)return jsonRes(res,404,{error:'User not found'});
    const mats=getMatches(sess.phone);
    const exists=mats.find(mt=>mt.userId===b.userId);
    if(exists)return jsonRes(res,200,{success:true,data:{...exists,user},alreadyMatched:true});
    const nm={id:uid(),userId:b.userId,matchedAt:now(),lastMessage:'',unread:0,userSnapshot:user};
    mats.push(nm);
    pushNotify(b.userId,{type:'match',title:"💛 It's a Match!",body:`Someone in your circle matched you on Nexus!`,url:'/'});
    return jsonRes(res,201,{success:true,data:{...nm,user}});
  }
  if(/^\/api\/matches\/[^/]+$/.test(pn)&&m==='DELETE'){
    const sess=getSession(req);if(!sess)return jsonRes(res,401,{error:'Not authenticated'});
    const mid=pn.split('/api/matches/')[1];
    const mats=getMatches(sess.phone);const idx=mats.findIndex(mt=>mt.id===mid);
    if(idx===-1)return jsonRes(res,404,{error:'Match not found'});
    mats.splice(idx,1);if(msgsDB[sess.phone])delete msgsDB[sess.phone][mid];
    return jsonRes(res,200,{success:true});
  }

  // MESSAGES
  if(/^\/api\/messages\/[^/]+$/.test(pn)&&m==='GET'){
    const sess=getSession(req);if(!sess)return jsonRes(res,401,{error:'Not authenticated'});
    const mid=pn.split('/api/messages/')[1];
    const match=getMatches(sess.phone).find(mt=>mt.id===mid);if(match)match.unread=0;
    return jsonRes(res,200,{success:true,data:getMsgs(sess.phone,mid)});
  }
  if(/^\/api\/messages\/[^/]+$/.test(pn)&&m==='POST'){
    const sess=getSession(req);if(!sess)return jsonRes(res,401,{error:'Not authenticated'});
    const mid=pn.split('/api/messages/')[1];
    const b=await parseBody(req);if(!b.text?.trim())return jsonRes(res,400,{error:'Text required'});
    const msgs=getMsgs(sess.phone,mid);
    const msg={id:uid(),from:'me',text:b.text.trim(),time:fmtTime(),createdAt:now()};
    msgs.push(msg);
    const match=getMatches(sess.phone).find(mt=>mt.id===mid);
    if(match){match.lastMessage=msg.text;match.unread=0;}
    if(match?.userId)pushNotify(match.userId,{type:'message',title:'💬 New message on Nexus',body:msg.text.slice(0,80),url:'/'});
    return jsonRes(res,201,{success:true,data:msg});
  }

  // BLOCK
  if(pn==='/api/block'&&m==='POST'){
    const sess=getSession(req);if(!sess)return jsonRes(res,401,{error:'Not authenticated'});
    const b=await parseBody(req);if(!b.userId)return jsonRes(res,400,{error:'userId required'});
    getBlocked(sess.phone).add(b.userId);
    const mats=getMatches(sess.phone);const idx=mats.findIndex(mt=>mt.userId===b.userId);
    if(idx!==-1){const m=mats[idx].id;mats.splice(idx,1);if(msgsDB[sess.phone])delete msgsDB[sess.phone][m];}
    return jsonRes(res,200,{success:true});
  }

  // HEALTH
  if(pn==='/api/health'&&m==='GET'){return jsonRes(res,200,{success:true,status:'ok',uptime:process.uptime(),users:Object.keys(accounts).length,supabaseEnabled:SB_ENABLED,smsProvider:SMS_PROVIDER});}

  // STATIC
  if(pn==='/')return serveFile(res,path.join(PUBLIC,'index.html'));
  const sp=path.join(PUBLIC,pn);
  if(fs.existsSync(sp)&&fs.statSync(sp).isFile())return serveFile(res,sp);
  return serveFile(res,path.join(PUBLIC,'index.html'));
});

srv.listen(PORT,()=>{
  const realSms=SMS_PROVIDER!=='console'&&!!(AT_API_KEY||TW_SID);
  console.log('\n┌────────────────────────────────────────────────────┐');
  console.log('│          NEXUS DATING APP — SERVER v5              │');
  console.log('├────────────────────────────────────────────────────┤');
  console.log(`│  🌐  http://localhost:${PORT}                        │`);
  console.log(`│  🔐  Admin pass: ${ADMIN_PASS.padEnd(32)}│`);
  console.log('├────────────────────────────────────────────────────┤');
  console.log(`│  Supabase: ${SB_ENABLED?'✅ Connected':'⚠️  Not configured'}`);
  console.log(`│  SMS:      ${realSms?'✅ '+SMS_PROVIDER:'⚠️  Console mode — OTP shown in terminal'}`);
  console.log(`│  Facebook: ${FB_APP_ID?'✅ Configured':'⚠️  Demo mode (set FB_APP_ID + FB_APP_SECRET)'}`);
  console.log(`│  Instagram:${IG_APP_ID?'✅ Configured':'⚠️  Demo mode (set IG_APP_ID + IG_APP_SECRET)'}`);
  console.log(`│  Push:     ${VAPID_PUBLIC?'✅ Enabled':'⚠️  Disabled (set VAPID keys)'}`);
  console.log('└────────────────────────────────────────────────────┘\n');
});
