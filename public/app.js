import { createShop } from './shop.js';
const app = document.querySelector('#app');
let catalogue;
let token = '';
let routeVersion = 0;
const statuses = ['New', 'Contacted', 'Quote Sent', 'Closed'];
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

const shop = createShop({ app, api, escape, money, bindForm, getCatalogue: () => catalogue, render });

async function api(path, body) {
  const response = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(token && { Authorization: 'Bearer ' + token }),
      ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(Error(result.error), { status: response.status });
  return result;
}

function price(item) {
  if (item.price === null) return 'Request a quote';
  return (item.price_status === 'estimate' ? 'Estimated ' : '') + money.format(item.price);
}

function photo(item) {
  const attribution = item.photo.endsWith('/330px-Escali_digital_kitchen_scale.jpg')
    ? '<small><a href="https://commons.wikimedia.org/wiki/File:Escali_digital_kitchen_scale.jpg">Ser Amantio di Nicolao</a> · <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a></small>'
    : '';
  if (item.photo) return `<figure class="product-photo"><img src="${escape(item.photo)}" alt="${escape(item.categoryPhoto ? item.category + ' scale example' : item.name)}" loading="lazy">
    ${attribution ? '<figcaption>' + attribution + '</figcaption>' : ''}</figure>`;
  return '<div class="photo-missing">Photo pending</div>';
}

function card(item) {
  return `<article class="card">${photo(item)}<div class="card-body">
    <p class="muted">${escape(item.category)}</p><h3><a href="#product/${encodeURIComponent(item.slug)}">${escape(item.name)}</a></h3>
    ${item.capacity ? `<p>${escape(item.capacity)} kg capacity</p>` : ''}<p class="price">${price(item)}</p>
    <div class="purchase-actions"><a class="text-link" href="#product/${encodeURIComponent(item.slug)}">Details →</a>${shop.addButton(item)}</div>
  </div></article>`;
}

function home() {
  const selection = ['digital-tabletop-scale','digital-platform-scale','jewellery-scale','2-ton-crane-scale']
    .map(slug => catalogue.products.find(item=>item.slug===slug)).filter(Boolean);
  app.innerHTML = `<section class="wrap hero-store"><div class="hero-copy">
      <h1>Weighing scales for every job.</h1>
      <p>From a jeweller’s counter to a warehouse floor. Find the right scale for what you weigh.</p>
      <a class="button shop-cta" href="#catalogue">Shop scales →</a>
    </div><img class="store-image" src="/photos/shop-hero.jpg" alt="Precision weighing scale with calibration weights" fetchpriority="high">
  </section>
  <section class="wrap category-strip"><h2>Browse by use</h2>
    <div class="quick-links">${catalogue.categories.slice(0,4).map(category=>
      `<a href="#catalogue/${encodeURIComponent(category)}"><img src="${escape(catalogue.categoryPhotos[category])}" alt=""><span>${escape(category)}</span></a>`).join('')}</div>
    <details><summary>All ${catalogue.categories.length} categories</summary>
      <div class="category-links">${catalogue.categories.map(category=>`<a href="#catalogue/${encodeURIComponent(category)}">${escape(category)} →</a>`).join('')}</div>
    </details></section>
  ${selection.length?`<section class="wrap section picks"><div class="section-head"><h2>Featured scales</h2><a href="#catalogue">Shop all →</a></div><div class="grid product-grid">${selection.map(card).join('')}</div></section>`:''}
  <section class="wrap section"><div class="quote-panel"><div><h2>Need help choosing a scale?</h2>
    <p>Tell us what you weigh and the capacity you need.</p></div><a class="button" href="#quote">Request a quote →</a></div></section>`;
}

function options(items, current) {
  return items.map(item => `<option${item === current ? ' selected' : ''}>${escape(item)}</option>`).join('');
}

function browse(category, search) {
  app.innerHTML = `<section class="wrap section"><h1>${escape(category || 'Weighing scales')}</h1>
    <form id="filters" class="filters">
      <label>Search<input name="query" type="search" placeholder="Name, model, or feature" value="${escape(search)}"></label>
      <label>Category<select name="category"><option value="">All categories</option>${options(catalogue.categories, category)}</select></label>
      <label>Minimum capacity (kg)<input name="min" type="number" min="0" step="any"></label>
      <label>Display increment<input name="increment" placeholder="e.g. 10 g"></label>
    </form>
    <div class="results-bar"><p id="count" aria-live="polite"></p>
      <label>Sort by <select name="sort" form="filters"><option value="">Catalogue order</option>
        <option value="name">Name A–Z</option><option value="low">Price low to high</option><option value="high">Price high to low</option>
      </select></label></div>
    <div id="results" class="grid product-grid"></div>
    <div class="more-products"><button id="show-more" type="button" hidden>Show more products</button></div></section>`;
  const filters = document.querySelector('#filters');
  const pageSize = 12;
  let visible = pageSize;
  const more = document.querySelector('#show-more');
  const filter = () => {
    const { query, category: selected, min, increment, sort } = Object.fromEntries(new FormData(filters));
    const matches = catalogue.products.filter(item =>
      (!selected || item.category === selected) &&
      (!min || (item.capacity !== null && item.capacity >= Number(min))) &&
      [item.name, item.model, item.features].join(' ').toLowerCase().includes(query.trim().toLowerCase()) &&
      item.increment.toLowerCase().includes(increment.trim().toLowerCase()));
    if (sort === 'name') matches.sort((a, b) => a.name.localeCompare(b.name));
    if (sort === 'low' || sort === 'high') {
      const direction = sort === 'low' ? 1 : -1;
      matches.sort((a, b) => {
        if (a.price === null || b.price === null) return Number(a.price === null) - Number(b.price === null);
        return direction * (a.price - b.price);
      });
    }
    document.querySelector('#count').textContent = `${matches.length} ${matches.length === 1 ? 'product' : 'products'}`;
    document.querySelector('#results').innerHTML = matches.slice(0, visible).map(card).join('') || '<p>Try a different search or filter.</p>';
    more.hidden = matches.length <= visible;
  };
  const reset = () => {
    visible = pageSize;
    filter();
  };
  filters.addEventListener('input', reset);
  document.querySelector('[name=sort]').addEventListener('change', reset);
  more.addEventListener('click', () => {
    const firstNew = visible;
    visible += pageSize;
    filter();
    document.querySelectorAll('#results .card h3 a')[firstNew]?.focus();
  });
  filters.addEventListener('submit', event => event.preventDefault());
  filter();
}

function details(slug) {
  const item = catalogue.products.find(product => product.slug === slug);
  if (!item) {
    app.innerHTML = '<section class="wrap section"><h1>Product unavailable</h1><a href="#catalogue">Browse available products</a></section>';
    return;
  }
  const specs = [['Model', item.model], ['Capacity', item.capacity ? item.capacity + ' kg' : ''],
    ['Display increment', item.increment], ['Features', item.features]].filter(([, value]) => value);
  app.innerHTML = `<section class="wrap section"><a href="#catalogue">← Catalogue</a>
    <div class="details">${photo(item)}<div><p class="muted">${escape(item.category)}</p><h1>${escape(item.name)}</h1>
    <p class="price">${price(item)}</p><dl>${specs.map(([label,value]) => `<dt>${label}</dt><dd>${escape(value)}</dd>`).join('')}</dl>
    <div class="actions">${shop.addButton(item)}<a class="button secondary" href="#quote/${encodeURIComponent(item.slug)}">Request a quote</a></div></div></div><section class="reviews surface" id="reviews"></section></section>`;
  shop.loadReviews(slug,document.querySelector('#reviews'));
}

function bindForm(form, action) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const notice = form.querySelector('[role="status"]');
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    notice.textContent = '';
    try { await action(Object.fromEntries(new FormData(form)), notice); }
    catch (error) { notice.textContent = error.message; }
    finally { button.disabled = false; }
  });
}

function quote(slug) {
  const item = catalogue.products.find(product => product.slug === slug);
  app.innerHTML = `<section class="wrap section narrow"><h1>Request a quote</h1>
    <p>${item ? escape(item.name) : 'Tell us what you need to weigh and we’ll follow up.'}</p>
    <form class="stack" id="quote">
      <label>Name<input name="name" required maxlength="100" autocomplete="name"></label>
      <label>Phone or email<input name="contact" required maxlength="160"></label>
      <label>Quantity<input name="quantity" required type="number" min="1" max="100000" value="1"></label>
      <label>Requirements<textarea name="requirements" maxlength="1500"></textarea></label>
      <p role="status"></p><button type="submit">Send enquiry</button>
    </form></section>`;
  bindForm(document.querySelector('#quote'), async (data, notice) => {
    const result = await api('/api/enquiries', { ...data, product: item?.slug ?? '' });
    notice.textContent = 'Enquiry saved. Your reference is ' + result.reference;
    const form = notice.closest('form');
    form.querySelector('button').remove();
    form.querySelectorAll('input, textarea').forEach(input => { input.disabled = true; });
  });
}

function productForm(item = {}) {
  return `<form class="stack product-form" data-slug="${escape(item.slug)}">
    <label>Product name<input name="name" value="${escape(item.name)}" required></label>
    <label>Category<select name="category">${options(catalogue.categories, item.category)}</select></label>
    <label>Model<input name="model" value="${escape(item.model)}"></label>
    <label>Capacity (kg)<input type="number" min="0" step="any" name="capacity" value="${escape(item.capacity)}"></label>
    <label>Display increment<input name="increment" value="${escape(item.increment)}"></label>
    <label>Features<input name="features" value="${escape(item.features)}"></label>
    <label>Price (₹)<input type="number" min="1" name="price" value="${escape(item.price)}"></label>
    <label>Price status<select name="price_status">${options(['quote','estimate','confirmed'], item.price_status)}</select></label>
    <label>Photo URL<input type="url" name="photo" value="${escape(item.photo)}" placeholder="https://…"></label>
    <label class="checkbox"><input type="checkbox" name="illustrative"${item.illustrative ? ' checked' : ''}> Illustrative photo</label>
    <label>Visibility<select name="status">${options(['draft','published','archived'], item.status)}</select></label>
    <p role="status"></p><button type="submit">Save product</button>
  </form>`;
}

async function admin(version) {
  if (!catalogue.demo && !token) {
    app.innerHTML = `<section class="wrap section narrow"><h1>Staff sign-in</h1><form class="stack" id="login">
      <label>Email<input type="email" name="email" autocomplete="username" required></label>
      <label>Password<input type="password" name="password" autocomplete="current-password" required></label>
      <p role="status"></p><button type="submit">Sign in</button></form></section>`;
    bindForm(document.querySelector('#login'), async data => {
      token = (await api('/api/login', data)).token;
      await render();
    });
    return;
  }
  const { products, enquiries } = await api('/api/admin/data');
  if (version !== routeVersion) return;
  app.innerHTML = `<section class="wrap section"><div class="section-head"><h1>Staff dashboard</h1>
    ${catalogue.demo ? '<span>Local preview</span>' : '<button type="button" id="logout">Sign out</button>'}</div>
    <section id="admin-orders" class="surface"></section>
    <div class="admin-columns"><div><h2>Products</h2>
      <details><summary>Add a product</summary>${productForm()}</details>
      ${products.map(item => `<details><summary>${escape(item.name)} · <span class="muted">${escape(item.status)}</span></summary>${productForm(item)}</details>`).join('')}
    </div><div><h2>Enquiries</h2>
      ${enquiries.map(item => `<details><summary>${escape(item.name)} · ${escape(item.status)}</summary>
        <p>${escape(item.reference)}</p><p>${escape(item.contact)} · Qty ${escape(item.quantity)}</p>
        <p>${escape(products.find(product => product.slug === item.product)?.name ?? 'General enquiry')}</p>
        <p>${escape(item.requirements)}</p><form class="stack enquiry-form">
          <input type="hidden" name="reference" value="${escape(item.reference)}">
          <label>Status<select name="status">${options(statuses, item.status)}</select></label>
          <label>Notes<textarea name="notes" maxlength="2000">${escape(item.notes)}</textarea></label>
          <p role="status"></p><button type="submit">Save enquiry</button></form></details>`).join('') || '<p>No enquiries yet.</p>'}
    </div></div></section>`;
  const orderSection=document.querySelector('#admin-orders');
  shop.orders(orderSection).catch(error=>orderSection.textContent=error.message);
  document.querySelector('#logout')?.addEventListener('click', () => { token = ''; render(); });
  for (const form of document.querySelectorAll('.product-form')) {
    bindForm(form, async (data, notice) => {
      const { slug } = await api('/api/admin/products', { ...data, slug: form.dataset.slug, illustrative: data.illustrative === 'on' });
      form.dataset.slug = slug;
      if (form.closest('details').querySelector('summary').textContent === 'Add a product') {
        await render();
        return;
      }
      form.closest('details').querySelector('summary').textContent = data.name + ' · ' + data.status;
      notice.textContent = 'Product saved.';
    });
  }
  for (const form of document.querySelectorAll('.enquiry-form')) {
    bindForm(form, async (data, notice) => {
      await api('/api/admin/enquiries', data);
      const summary = form.closest('details').querySelector('summary');
      summary.textContent = summary.textContent.slice(0, summary.textContent.lastIndexOf(' · ')) + ' · ' + data.status;
      notice.textContent = 'Enquiry saved.';
    });
  }
}

async function render() {
  const version = ++routeVersion;
  try {
    const [path, query = ''] = location.hash.slice(1).split('?');
    const [page, value = ''] = path.split('/');
    const selection = decodeURIComponent(value);
    const data = await api('/api/catalogue');
    if (version !== routeVersion) return;
    catalogue = data;
    if (page === 'catalogue') browse(selection, new URLSearchParams(query).get('q') ?? '');
    else if (page === 'product') details(selection);
    else if (page === 'cart' || page === 'checkout') shop.cart(page === 'checkout');
    else if (page === 'order') shop.order();
    else if (page === 'quote') quote(selection);
    else if (page === 'admin') await admin(version);
    else home();
    if (version === routeVersion) {
      window.scrollTo(0, 0);
      app.focus({ preventScroll: true });
    }
  } catch (error) {
    if (version !== routeVersion) return;
    if (error.status === 401 && token) {
      token = '';
      return render();
    }
    app.innerHTML = `<section class="wrap section"><h1>Unable to load this page</h1><p>${escape(error.message)}</p><a href="/">Try again</a></section>`;
  }
}
document.querySelector('#site-search').addEventListener('submit', event => {
  event.preventDefault();
  const query = new FormData(event.currentTarget).get('query').trim();
  const target = query ? '#catalogue?' + new URLSearchParams({ q: query }) : '#catalogue';
  if (location.hash === target) render();
  else location.hash = target;
});
window.addEventListener('hashchange', render);
render();
