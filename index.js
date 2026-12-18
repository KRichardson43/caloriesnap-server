import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';

const db = new Database(process.env.DB_PATH || './data.db');
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE, hash TEXT, goal INTEGER DEFAULT 2000);
CREATE TABLE IF NOT EXISTS entries(id INTEGER PRIMARY KEY, user_id INTEGER, date TEXT, meal TEXT, name TEXT,
  kcal REAL, p REAL, c REAL, f REAL, source TEXT);
CREATE TABLE IF NOT EXISTS exercise(id INTEGER PRIMARY KEY, user_id INTEGER, date TEXT, name TEXT, kcal REAL, minutes REAL);
CREATE INDEX IF NOT EXISTS e1 ON entries(user_id,date);
CREATE INDEX IF NOT EXISTS x1 ON exercise(user_id,date);`);

const app = express();
app.use(cors());
app.use(express.json({ limit: '8mb' }));
app.use(rateLimit({ windowMs: 60_000, max: 120 }));
const SECRET = process.env.JWT_SECRET;
if (!SECRET) throw new Error('JWT_SECRET required');

const auth = (req, res, next) => {
  try { req.uid = jwt.verify((req.headers.authorization || '').slice(7), SECRET).uid; next(); }
  catch { res.status(401).json({ error: 'unauthorized' }); }
};
const token = uid => jwt.sign({ uid }, SECRET, { expiresIn: '60d' });

app.post('/auth/register', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password || password.length < 8) return res.status(400).json({ error: 'email and 8+ char password required' });
  try {
    const r = db.prepare('INSERT INTO users(email,hash) VALUES(?,?)').run(email.toLowerCase(), bcrypt.hashSync(password, 10));
    res.json({ token: token(r.lastInsertRowid) });
  } catch { res.status(409).json({ error: 'email already registered' }); }
});
app.post('/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  const u = db.prepare('SELECT * FROM users WHERE email=?').get((email || '').toLowerCase());
  if (!u || !bcrypt.compareSync(password || '', u.hash)) return res.status(401).json({ error: 'invalid credentials' });
  res.json({ token: token(u.id) });
});
app.get('/me', auth, (req, res) => res.json(db.prepare('SELECT id,email,goal FROM users WHERE id=?').get(req.uid)));
app.put('/me/goal', auth, (req, res) => { db.prepare('UPDATE users SET goal=? WHERE id=?').run(+req.body.goal || 2000, req.uid); res.json({ ok: true }); });
app.delete('/me', auth, (req, res) => {
  for (const t of ['entries', 'exercise']) db.prepare(`DELETE FROM ${t} WHERE user_id=?`).run(req.uid);
  db.prepare('DELETE FROM users WHERE id=?').run(req.uid); res.json({ ok: true });
});

app.get('/day/:date', auth, (req, res) => {
  const entries = db.prepare('SELECT * FROM entries WHERE user_id=? AND date=? ORDER BY id').all(req.uid, req.params.date);
  const exercise = db.prepare('SELECT * FROM exercise WHERE user_id=? AND date=? ORDER BY id').all(req.uid, req.params.date);
  const goal = db.prepare('SELECT goal FROM users WHERE id=?').get(req.uid).goal;
  res.json({ entries, exercise, goal });
});
app.post('/entries', auth, (req, res) => {
  const { date, meal = 'snack', name, kcal, p = 0, c = 0, f = 0, source = 'manual' } = req.body;
  if (!date || !name || !(kcal >= 0)) return res.status(400).json({ error: 'bad entry' });
  const r = db.prepare('INSERT INTO entries(user_id,date,meal,name,kcal,p,c,f,source) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(req.uid, date, meal, name, kcal, p, c, f, source);
  res.json({ id: r.lastInsertRowid });
});
app.delete('/entries/:id', auth, (req, res) => { db.prepare('DELETE FROM entries WHERE id=? AND user_id=?').run(req.params.id, req.uid); res.json({ ok: true }); });
app.post('/exercise', auth, (req, res) => {
  const { date, name, kcal, minutes = 0 } = req.body;
  if (!date || !name || !(kcal >= 0)) return res.status(400).json({ error: 'bad exercise' });
  const r = db.prepare('INSERT INTO exercise(user_id,date,name,kcal,minutes) VALUES(?,?,?,?,?)').run(req.uid, date, name, kcal, minutes);
  res.json({ id: r.lastInsertRowid });
});
app.delete('/exercise/:id', auth, (req, res) => { db.prepare('DELETE FROM exercise WHERE id=? AND user_id=?').run(req.params.id, req.uid); res.json({ ok: true }); });

app.get('/history', auth, (req, res) => {
  const days = Math.min(+req.query.days || 14, 90);
  const rows = db.prepare(`SELECT date, SUM(kcal) kcal, SUM(p) p, SUM(c) c, SUM(f) f FROM entries
    WHERE user_id=? AND date>=date('now',?) GROUP BY date ORDER BY date`).all(req.uid, `-${days} day`);
  res.json(rows);
});

const num = v => (Number.isFinite(+v) ? +v : 0);
async function offLookup(code) {
  const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,brands,nutriments,serving_size,serving_quantity`);
  const j = await r.json();
  if (j.status !== 1) return null;
  const p = j.product, n = p.nutriments || {}, k = (+p.serving_quantity || 100) / 100;
  const kc = n['energy-kcal_100g'] ?? (n.energy_100g ? n.energy_100g / 4.184 : 0);
  return { name: `${p.brands ? p.brands + ' ' : ''}${p.product_name || code}`, serving: p.serving_size || '100 g',
    kcal: num(kc) * k, p: num(n.proteins_100g) * k, c: num(n.carbohydrates_100g) * k, f: num(n.fat_100g) * k, source: 'openfoodfacts' };
}
function usdaMap(x) {
  const g = id => num((x.foodNutrients || []).find(n => n.nutrientId === id || n.nutrientNumber == id)?.value);
  const k = x.servingSize && /g/i.test(x.servingSizeUnit || '') ? x.servingSize / 100 : 1;
  return { name: `${x.brandOwner || x.brandName || ''} ${x.description}`.trim(), serving: x.householdServingFullText || (x.servingSize ? `${x.servingSize} ${x.servingSizeUnit}` : '100 g'),
    kcal: g(1008) * k, p: g(1003) * k, c: g(1005) * k, f: g(1004) * k, source: 'usda' };
}
async function usdaSearch(q, brandedOnly) {
  if (!process.env.USDA_API_KEY) return [];
  const u = new URL('https://api.nal.usda.gov/fdc/v1/foods/search');
  u.searchParams.set('api_key', process.env.USDA_API_KEY); u.searchParams.set('query', q); u.searchParams.set('pageSize', '15');
  if (brandedOnly) u.searchParams.set('dataType', 'Branded');
  const j = await (await fetch(u)).json();
  return (j.foods || []).map(usdaMap);
}
app.get('/food/barcode/:code', auth, async (req, res) => {
  try {
    const code = req.params.code.replace(/\D/g, '');
    let hit = await offLookup(code);
    if (!hit) {
      const alts = new Set([code, code.replace(/^0+/, ''), code.padStart(13, '0'), code.padStart(12, '0')]);
      for (const a of alts) { const f = (await usdaSearch(a, true))[0]; if (f) { hit = f; break; } }
    }
    hit ? res.json(hit) : res.status(404).json({ error: 'not found' });
  } catch (e) { res.status(502).json({ error: 'lookup failed' }); }
});
app.get('/food/search', auth, async (req, res) => {
  try { res.json(await usdaSearch(String(req.query.q || ''), false)); } catch { res.status(502).json({ error: 'search failed' }); }
});

app.post('/ai/estimate', auth, async (req, res) => {
  const { imageBase64, hint } = req.body || {};
  if (!imageBase64) return res.status(400).json({ error: 'image required' });
  try {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.OPENAI_API_KEY },
      body: JSON.stringify({ model: process.env.OPENAI_MODEL || 'gpt-4o-mini', response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: 'You are a nutrition estimator. Identify each distinct food in the photo, estimate portion weight in grams using visual cues (plate, utensils), and return JSON {"items":[{"name":str,"grams":num,"kcal":num,"p":num,"c":num,"f":num,"confidence":"low|medium|high"}]}. kcal/p/c/f are totals for the whole portion.' },
          { role: 'user', content: [{ type: 'text', text: 'Estimate this meal.' + (hint ? ' Hint: ' + hint : '') },
            { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${imageBase64}` } }] }] }) });
    const j = await r.json();
    if (j.error) throw new Error(j.error.message);
    res.json(JSON.parse(j.choices[0].message.content));
  } catch (e) { res.status(502).json({ error: 'estimate failed' }); }
});

app.listen(process.env.PORT || 8080, () => console.log('API up'));
