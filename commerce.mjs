import { createHash, randomUUID } from 'node:crypto';

const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const transitions = { Placed: ['Confirmed','Cancelled'], Confirmed: ['Dispatched','Cancelled'], Dispatched: ['Delivered','Cancelled'], Delivered: [], Cancelled: [] };
function reject(status, message) { throw Object.assign(new Error(message), { status }); }
function string(value, max) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) reject(400, 'Check the required fields.');
  return value.trim();
}
function receipt(order) {
  return { reference: order.reference, created_at: order.created_at, lines: order.lines, total: order.total, status: order.status, payment: 'COD' };
}

export function commerce({ local, rest, readBody, limit, staff }) {
  if (local) local.exec(`
    pragma journal_mode=WAL;
    pragma busy_timeout=5000;
    create table if not exists orders(reference text primary key, request_key text unique not null, fingerprint text not null,
      customer text not null, lines text not null, total integer not null, status text not null, created_at text not null);
    create index if not exists orders_date on orders(created_at desc, reference desc);
    create table if not exists reviews(id text primary key, reference text not null, product text not null, author text not null,
      rating integer not null, body text not null, created_at text not null, unique(reference, product));
    create index if not exists reviews_product on reviews(product, created_at desc, id desc);
  `);
  function decode(row) {
    return row && { ...row, customer: JSON.parse(row.customer), lines: JSON.parse(row.lines) };
  }
  async function oneOrder(column, value) {
    if (local) return decode(local.prepare('select * from orders where ' + column + '=?').get(value));
    return (await rest('/rest/v1/orders?' + column + '=eq.' + value))[0];
  }
  function repeated(order, fingerprint) {
    if (order.fingerprint !== fingerprint) reject(409, 'The checkout details changed. Review your cart and try again.');
    return receipt(order);
  }
  async function checkout(input) {
    if (!uuid.test(input.key) || input.payment !== 'COD') reject(400, 'Choose cash on delivery and retry checkout.');
    const customer = {};
    for (const [key, max] of Object.entries({ name: 100, phone: 10, address: 240, city: 80, state: 80, pin: 6 })) {
      customer[key] = string(input.customer?.[key], max);
    }
    if (!/^[6-9]\d{9}$/.test(customer.phone) || !/^[1-9]\d{5}$/.test(customer.pin)) reject(400, 'Enter a valid Indian mobile number and PIN code.');
    if (!Array.isArray(input.items) || !input.items.length || input.items.length > 50) reject(400,'Check your cart items.');
    const slugs = new Set();
    const items = input.items.map(item => {
      const slug = string(item?.slug, 160);
      if (!/^[a-z0-9-]+$/.test(slug) || slugs.has(slug) || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 99 ||
        !Number.isSafeInteger(item.price) || item.price <= 0) reject(400,'Invalid item, price or quantity.');
      slugs.add(slug);
      return { slug, quantity: item.quantity, price: item.price };
    }).sort((a,b) => a.slug.localeCompare(b.slug));
    const fingerprint = createHash('sha256').update(JSON.stringify({customer,items})).digest('hex');
    const prior = await oneOrder('request_key', input.key);
    if (prior) return repeated(prior, fingerprint);
    const reference = randomUUID();
    if (!local) {
      const row = await rest('/rest/v1/rpc/place_cod_order', { method: 'POST',
        body: JSON.stringify({ p_key: input.key, p_fingerprint: fingerprint, p_customer: customer, p_items: items, p_reference: reference }) });
      return repeated(row, fingerprint);
    }
    local.exec('begin immediate');
    try {
      const winner = decode(local.prepare('select * from orders where request_key=?').get(input.key));
      if (winner) {
        local.exec('commit');
        return repeated(winner, fingerprint);
      }
      const find = local.prepare("select data from records where kind='products' and id=?");
      const lines = items.map(item => {
        const product = JSON.parse(find.get(item.slug)?.data ?? 'null');
        if (product?.status !== 'published' || product.price !== item.price || product.price_status === 'quote') {
          reject(409,'A product or price changed. Review your cart before ordering.');
        }
        return { ...item, name: product.name };
      });
      const order = { reference, lines, total: lines.reduce((sum,i)=>sum+i.price*i.quantity,0), status: 'Placed', created_at: new Date().toISOString() };
      local.prepare('insert into orders values(?,?,?,?,?,?,?,?)').run(reference,input.key,fingerprint,JSON.stringify(customer),JSON.stringify(lines),order.total,order.status,order.created_at);
      local.exec('commit');
      return receipt(order);
    } catch (error) { if (local.isTransaction) local.exec('rollback'); throw error; }
  }

  return async function handle(req, path, send) {
    const params = new URL(req.url,'http://localhost').searchParams;
    const page = Number(params.get('page') || 0);
    if (!Number.isSafeInteger(page) || page < 0 || page > 10000) reject(400, 'Invalid page.');
    if (path === '/api/orders' && req.method === 'POST') {
      limit(req,'checkout',30);
      return send(201, await checkout(await readBody(req)));
    }
    if (path === '/api/receipt' && req.method === 'POST') {
      limit(req,'receipt',60);
      const {reference} = await readBody(req);
      if (!uuid.test(reference)) reject(400,'Invalid order reference.');
      const order = await oneOrder('reference', reference);
      if (!order) reject(404,'Order not found.');
      return send(200, receipt(order));
    }
    if (path === '/api/reviews' && req.method === 'GET') {
      const slug = string(params.get('product'),160);
      if (!/^[a-z0-9-]+$/.test(slug)) reject(400,'Invalid product.');
      let list, summary;
      if (local) {
        list = local.prepare('select author,rating,body,created_at from reviews where product=? order by created_at desc,id desc limit 10 offset ?').all(slug,page*10);
        summary = local.prepare('select count(*) as count, avg(rating) as average from reviews where product=?').get(slug);
      } else {
        [list, summary] = await Promise.all([
          rest('/rest/v1/reviews?select=author,rating,body,created_at&product=eq.'+slug+'&order=created_at.desc,id.desc&limit=10&offset='+page*10),
          rest('/rest/v1/rpc/review_summary',{method:'POST',body:JSON.stringify({p_product:slug})})
        ]);
      }
      return send(200, { list, ...summary });
    }
    if (path === '/api/reviews' && req.method === 'POST') {
      limit(req,'review',12);
      const input = await readBody(req);
      if (!uuid.test(input.reference) || !Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) reject(400,'Check your order reference and rating.');
      const order = await oneOrder('reference',input.reference);
      if (order?.status !== 'Delivered' || !order.lines.some(line => line.slug === input.product)) reject(403,'Use the order reference for a delivered purchase of this product.');
      const review = {id:randomUUID(),reference:order.reference,product:input.product,author:string(input.author,60),rating:input.rating,body:string(input.body,1500),created_at:new Date().toISOString()};
      if (local) {
        const result=local.prepare('insert into reviews values(?,?,?,?,?,?,?) on conflict(reference,product) do nothing').run(...Object.values(review));
        if (!result.changes) reject(409,'This order already has a review for this product.');
      } else await rest('/rest/v1/reviews',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify(review)});
      return send(201,{saved:true});
    }
    if (path === '/api/admin/orders') {
      if (!await staff(req)) reject(401,'Staff sign-in is required.');
      if (req.method === 'GET') {
        const rows = local ? local.prepare('select * from orders order by created_at desc,reference desc limit 26 offset ?').all(page*25).map(decode)
          : await rest('/rest/v1/orders?order=created_at.desc,reference.desc&limit=26&offset='+page*25);
        return send(200,{ orders:rows.slice(0,25).map(row=>({...receipt(row),customer:row.customer})), more:rows.length>25 });
      }
      if (req.method === 'POST') {
        const {reference,from,status}=await readBody(req);
        if (!uuid.test(reference) || !Object.hasOwn(transitions,from) || !transitions[from].includes(status)) reject(400,'Invalid order status change.');
        const changed=local ? local.prepare('update orders set status=? where reference=? and status=?').run(status,reference,from).changes
          : (await rest('/rest/v1/orders?reference=eq.'+reference+'&status=eq.'+from,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({status})})).length;
        if (!changed) reject(409,'The order changed. Refresh the order list.');
        return send(200,{status});
      }
    }
    reject(404,'Page not found.');
  };
}
