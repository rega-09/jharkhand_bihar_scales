import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { commerce } from './commerce.mjs';
import { randomUUID, createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { categories, kitchenPhoto, starters } from './catalogue.mjs';

const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const publishable = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const secret = process.env.SUPABASE_SECRET_KEY;
if ((secret || process.env.NODE_ENV === 'production') && !(url && publishable && secret)) {
  throw Error('Set the Supabase project URL, publishable key and server-only SUPABASE_SECRET_KEY before starting the shared store.');
}
if (url && new URL(url).protocol !== 'https:') throw Error('Supabase URL must use HTTPS.');

async function rest(path, options = {}) {
  const { headers, ...init } = options;
  const response = await fetch(new URL(path, url), {
    ...init,
    headers: { apikey: secret, 'Content-Type': 'application/json', ...headers },
    signal: AbortSignal.timeout(10000)
  });
  if (response.status === 409) fail(409, path.includes('reviews') ? 'This order already has a review for this product.' : 'A product or price changed. Review your cart.');
  if (!response.ok) throw Error(`Database request failed (${response.status}).`);
  const body = await response.text();
  return body ? JSON.parse(body) : null;
}

let local;
if (secret) {
  await Promise.all([
    rest('/rest/v1/orders?select=reference&limit=0'),
    rest('/rest/v1/reviews?select=id&limit=0')
  ]);
  await rest('/rest/v1/products?on_conflict=slug', {
    method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
    body: JSON.stringify(starters)
  });
} else {
  mkdirSync('.data', { recursive: true, mode: 0o700 });
  local = new DatabaseSync('.data/jbs.sqlite');
  local.exec('CREATE TABLE IF NOT EXISTS records (kind TEXT, id TEXT, data TEXT, PRIMARY KEY(kind,id))');
  const seed = local.prepare('INSERT OR IGNORE INTO records VALUES (?, ?, ?)');
  for (const item of starters) seed.run('products', item.slug, JSON.stringify({ ...item, status: 'published' }));
}

async function rows(table) {
  if (!local) return rest(`/rest/v1/${table}?order=${table === 'products' ? 'name.asc' : 'created_at.desc'}`);
  return local.prepare('SELECT data FROM records WHERE kind = ? ORDER BY rowid DESC')
    .all(table).map(({ data }) => JSON.parse(data));
}

async function save(table, id, record, update = false) {
  if (local) {
    local.prepare('INSERT INTO records VALUES (?, ?, ?) ON CONFLICT(kind,id) DO UPDATE SET data=excluded.data')
      .run(table, id, JSON.stringify(record));
    return;
  }
  const field = table === 'products' ? 'slug' : 'reference';
  const suffix = update ? `?${field}=eq.${encodeURIComponent(id)}` : '';
  await rest(`/rest/v1/${table}${suffix}`, {
    method: update ? 'PATCH' : 'POST', headers: { Prefer: 'return=minimal' },
    body: JSON.stringify(record)
  });
}

async function staff(req) {
  if (local) return true;
  const token = req.headers.authorization;
  if (!token?.startsWith('Bearer ')) return false;
  const response = await fetch(new URL('/auth/v1/user', url), {
    headers: { apikey: publishable, Authorization: token }, signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) return false;
  const { id } = await response.json();
  return (await rest(`/rest/v1/staff?user_id=eq.${encodeURIComponent(id)}&select=user_id`)).length === 1;
}

function fail(status, message) {
  throw Object.assign(Error(message), { status });
}

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16000) fail(413, 'The form is too large.');
    chunks.push(chunk);
  }
  let data;
  try { data = JSON.parse(Buffer.concat(chunks).toString()); } catch { fail(400, 'Invalid form data.'); }
  if (!data || Array.isArray(data) || typeof data !== 'object') fail(400, 'Invalid form data.');
  return data;
}

function field(value, max) {
  if (typeof value !== 'string' || value.length > max) fail(400, 'Check the form fields and try again.');
  return value.trim();
}

function product(data, slug) {
  const name = field(data.name, 120);
  const category = field(data.category, 80);
  const price_status = data.price_status;
  const price = price_status === 'quote' ? null : Number(data.price);
  const capacity = data.capacity === '' ? null : Number(data.capacity);
  const photo = field(data.photo, 1000);
  if (!name || !Object.hasOwn(categories, category) || !['draft','published','archived'].includes(data.status)
      || !['estimate','confirmed','quote'].includes(price_status)
      || (price !== null && (!Number.isInteger(price) || price < 1 || price > 100000000))
      || (capacity !== null && (!Number.isFinite(capacity) || capacity <= 0))
      || (photo && !URL.canParse(photo)) || (photo && new URL(photo).protocol !== 'https:')) {
    fail(400, 'Check the category, price, capacity and HTTPS photo link.');
  }
  return { slug, name, category, capacity, price_status, price, photo,
    model: field(data.model, 80), increment: field(data.increment, 30),
    features: field(data.features, 250), illustrative: data.illustrative === true, status: data.status };
}

const attempts = new Map();
const trustedProxies = new Set((process.env.TRUSTED_PROXY_IPS || '').split(',').map(ip => ip.trim()).filter(Boolean));
const sweep = setInterval(() => {
  const now = Date.now();
  for (const [id, entry] of attempts) if (entry.until <= now) attempts.delete(id);
}, 60000);
sweep.unref();
function limit(req, key, max) {
  const now = Date.now();
  const peer = req.socket.remoteAddress;
  const forwarded = req.headers['x-real-ip'];
  const client = trustedProxies.has(peer) && typeof forwarded === 'string' && isIP(forwarded) ? forwarded : peer;
  const id = key + '/' + client;
  let entry = attempts.get(id);
  if (!entry || entry.until <= now) entry = { count: 0, until: now + 60000 };
  if (entry.count >= max) fail(429, 'Too many requests. Try again in a minute.');
  entry.count++;
  attempts.set(id, entry);
}

const productPhotos = new Map(starters.map(({ slug }) => [slug, '/photos/products/' + slug + '.jpg']));

const categoryPhotos = {
  'Retail & Shop': '/photos/categories/retail.jpg',
  'Platform & Industrial': '/photos/categories/platform.jpg',
  'Poultry, Livestock & Agriculture': '/photos/categories/agriculture.jpg',
  'Jewellery & Precision': '/photos/categories/precision.jpg',
  'Counting & Packing': '/photos/categories/counting.jpg',
  'Hanging & Crane': '/photos/categories/crane.jpg',
  'Warehouse & Logistics': '/photos/categories/warehouse.jpg',
  'Kitchen & Food': '/photos/categories/kitchen.jpg',
  'Personal & Medical': '/photos/categories/medical.jpg',
  'Weighbridges & Vehicle': '/photos/categories/weighbridge.jpg',
  'Industrial Process': '/photos/categories/process.jpg',
  'Mechanical': '/photos/categories/mechanical.jpg'
};

const pages = {
  ...Object.fromEntries(Object.values(categoryPhotos).map(path =>
    [path, [path.slice(1), 'image/jpeg']])),
  ...Object.fromEntries(Array.from(productPhotos.values(), path =>
    [path, [path.slice(1), 'image/jpeg']])),
  '/photos/shop-hero.jpg': ['photos/shop-hero.jpg','image/jpeg'],
  '/shop.js': ['shop.js','text/javascript'],
  '/': ['index.html','text/html'],
  '/app.js': ['app.js','text/javascript'],
  '/style.css': ['style.css','text/css']
};

const assets = new Map(Object.entries(pages).map(([path, [file,type]]) => {
  const bytes = readFileSync(new URL('./public/' + file, import.meta.url));
  return [path, { bytes, type, etag: '"' + createHash('sha256').update(bytes).digest('base64url') + '"' }];
}));
const handleCommerce = commerce({ local, rest, readBody, limit, staff });
let catalogueCache;
async function loadCatalogue() {
  const source = local ? await rows('products') : await rest('/rest/v1/products?status=eq.published&order=name.asc');
  const products = source.filter(item => item.status === 'published').map(item => {
    const buyable = item.price > 0 && (item.price_status === 'confirmed' || Boolean(local));
    if (item.photo && (item.slug !== 'digital-kitchen-scale' || item.photo !== kitchenPhoto)) return { ...item, buyable };
    const photo = productPhotos.get(item.slug);
    return { ...item, buyable, photo: photo || categoryPhotos[item.category], illustrative: true, categoryPhoto: !photo };
  });
  return JSON.stringify({ products, categoryPhotos, categories: Object.keys(categories), demo: Boolean(local) });
}

createServer(async (req, res) => {
  const send = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff' });
    res.end(JSON.stringify(data));
  };

  try {
    if (!URL.canParse(req.url,'http://localhost')) fail(400,'Invalid request URL.');
    const path = new URL(req.url, 'http://localhost').pathname;
    if (local && !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '')) {
      fail(403, 'Local preview requires a localhost address.');
    }
    const origin = req.headers.origin;
    if (req.method === 'POST' && origin && new URL(origin).host !== req.headers.host) {
      fail(403, 'Submit the form from the JBS site.');
    }
    if (req.method === 'GET' && Object.hasOwn(pages, path)) {
      const { bytes, type, etag } = assets.get(path);
      const headers = { ETag: etag, 'Cache-Control': type === 'image/jpeg' ? 'public, max-age=3600' : 'no-cache' };
      if (req.headers['if-none-match'] === etag) { res.writeHead(304,headers); return res.end(); }
      res.writeHead(200, { ...headers, 'Content-Type': type.startsWith('text/') ? type + '; charset=utf-8' : type,
        'Content-Security-Policy': "default-src 'self'; img-src 'self' https:; frame-ancestors 'none'; base-uri 'none'",
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
      return res.end(bytes);
    }

    if (path === '/api/catalogue' && req.method === 'GET') {
      if (!catalogueCache || catalogueCache.until <= Date.now()) {
        catalogueCache = { until: Date.now() + 5000, body: loadCatalogue() };
      }
      const entry = catalogueCache;
      let body;
      try { body = await entry.body; } catch (error) {
        if (catalogueCache === entry) catalogueCache = null;
        throw error;
      }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=0, s-maxage=5' });
      return res.end(body);
    }

    if (['/api/orders','/api/receipt','/api/reviews','/api/admin/orders'].includes(path)) {
      return await handleCommerce(req,path,send);
    }

    if (path === '/api/enquiries' && req.method === 'POST') {
      limit(req, 'quote', 8);
      const input = await readBody(req);
      const name = field(input.name, 100);
      const contact = field(input.contact, 160);
      const quantity = Number(input.quantity);
      const requirements = field(input.requirements, 1500);
      const productId = field(input.product, 160) || null;
      if (!name || !(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) || /^\+?[\d ()-]{7,20}$/.test(contact))
          || !Number.isInteger(quantity) || quantity < 1 || quantity > 100000) {
        fail(400, 'Enter a name, a valid phone or email and a quantity from 1 to 100,000.');
      }
      if (productId && !(await rows('products')).some(item => item.slug === productId && item.status === 'published')) {
        fail(400, 'That model is unavailable. Submit a general enquiry instead.');
      }
      const reference = randomUUID();
      await save('enquiries', reference, { reference, product: productId, name, contact, quantity, requirements,
        status: 'New', notes: '', created_at: new Date().toISOString() });
      return send(201, { reference });
    }

    if (path === '/api/login' && req.method === 'POST' && !local) {
      limit(req, 'login', 10);
      const data = await readBody(req);
      const response = await fetch(new URL('/auth/v1/token?grant_type=password', url), {
        method: 'POST', headers: { apikey: publishable, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: field(data.email, 160), password: field(data.password, 200) }),
        signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) fail(401, 'Sign-in failed.');
      const { access_token: token } = await response.json();
      if (!(await staff({ headers: { authorization: 'Bearer ' + token } }))) fail(403, 'Staff access is required.');
      return send(200, { token });
    }

    if (path.startsWith('/api/admin/')) {
      if (!(await staff(req))) fail(401, 'Staff sign-in is required.');
      if (path === '/api/admin/data' && req.method === 'GET') {
        const [products, enquiries] = await Promise.all([rows('products'), rows('enquiries')]);
        return send(200, { products, enquiries });
      }
      if (path === '/api/admin/products' && req.method === 'POST') {
        const data = await readBody(req);
        const update = Boolean(data.slug);
        const slug = update ? field(data.slug, 160) : randomUUID();
        if (update && !(await rows('products')).some(item => item.slug === slug)) fail(404, 'Product not found.');
        await save('products', slug, product(data, slug), update);
        catalogueCache = null;
        return send(200, { slug });
      }
      if (path === '/api/admin/enquiries' && req.method === 'POST') {
        const data = await readBody(req);
        const reference = field(data.reference, 40);
        const existing = (await rows('enquiries')).find(item => item.reference === reference);
        if (!existing) fail(404, 'Enquiry not found.');
        if (!['New','Contacted','Quote Sent','Closed'].includes(data.status)) fail(400, 'Choose a valid status.');
        await save('enquiries', reference, { ...existing, status: data.status, notes: field(data.notes, 2000) }, true);
        return send(200, { reference });
      }
    }
    send(404, { error: 'Page not found.' });
  } catch (error) {
    if (!error.status) console.error(error.message);
    send(error.status ?? 500, { error: error.status ? error.message : 'The server could not complete your request.' });
  }
}).listen(Number(process.env.PORT || 3000), local ? '127.0.0.1' : (process.env.HOST || '127.0.0.1'), function () {
  console.log(`JBS running at http://127.0.0.1:${this.address().port} (${local ? 'local preview' : 'Supabase'})`);
});
