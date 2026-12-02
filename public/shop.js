export function createShop({ app, api, escape, money, bindForm, getCatalogue, render }) {
  const basketKey = 'jbs.cart.v1';
  const orderKey = 'jbs.recent-order';
  const retryKey = 'jbs.checkout-attempt';
  function basket() {
    try {
      const lines = JSON.parse(localStorage.getItem(basketKey) || '[]');
      return lines.filter(i => typeof i.slug === 'string' && Number.isInteger(i.quantity) && i.quantity >= 1 && i.quantity <= 99);
    } catch { return []; }
  }
  function count() {
    document.querySelector('#cart-count').textContent = basket().reduce((sum,i)=>sum+i.quantity,0);
  }
  function save(lines) {
    localStorage.setItem(basketKey,JSON.stringify(lines));
    count();
  }
  function setQuantity(slug, quantity) {
    const lines = basket();
    const found = lines.find(i => i.slug === slug);
    if (found) found.quantity = quantity;
    else lines.push({slug,quantity});
    save(lines.filter(i=>i.quantity>0));
  }
  function addButton(item) {
    return item.buyable ? `<button type="button" class="add-button" data-add="${escape(item.slug)}">Add to cart</button>` : '';
  }
  let toastTimer;
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-add]');
    if (!button) return;
    const slug = button.dataset.add;
    const current = basket().find(i=>i.slug===slug)?.quantity || 0;
    const notice = document.querySelector('#cart-notice');
    if (current >= 99) notice.firstElementChild.textContent = 'Maximum quantity is 99.';
    else {
      setQuantity(slug,current+1);
      notice.firstElementChild.textContent = 'Added to cart';
    }
    notice.hidden=false;
    clearTimeout(toastTimer);
    toastTimer=setTimeout(()=>{notice.hidden=true;},3500);
  });
  window.addEventListener('storage',event=>{
    if (event.key !== basketKey && event.key !== null) return;
    count();
    if (location.hash==='#cart' || location.hash==='#checkout') render();
  });
  count();

  function cart(checkout=false) {
    const data = getCatalogue();
    const lines = basket().map(line=>({...line, item:data.products.find(p=>p.slug===line.slug)}));
    const unavailable = lines.some(line=>!line.item?.buyable);
    const total = lines.reduce((sum,line)=>sum+(line.item?.buyable ? line.item.price*line.quantity : 0),0);
    const rows = lines.map(({slug,quantity,item})=>`<article class="cart-line">
      ${item ? `<img src="${escape(item.photo)}" alt="">` : ''}
      <div><h3>${item ? `<a href="#product/${encodeURIComponent(slug)}">${escape(item.name)}</a>` : 'Unavailable product'}</h3>
        <p>${item?.buyable ? money.format(item.price)+' each' : 'Unavailable for checkout'}</p>
        ${checkout ? `<p>Quantity ${quantity}</p>` : `<label class="quantity">Qty <input data-qty="${escape(slug)}" type="number" min="1" max="99" value="${quantity}"></label>
        <button class="plain" data-remove="${escape(slug)}" type="button">Remove</button>`}</div>
        ${item?.buyable ? `<strong>${money.format(quantity*item.price)}</strong>` : ''}</article>`).join('');
    app.innerHTML=`<section class="wrap section"><a class="back" href="#${checkout?'cart':'catalogue'}">← ${checkout?'Your cart':'Continue shopping'}</a>
      <h1>${checkout?'Checkout':'Your cart'}</h1>
      ${!lines.length ? '<p>Your cart is empty.</p><a class="button" href="#catalogue">Shop scales →</a>' : `
      <div class="shop-columns"><div class="surface">${rows}</div>
      <aside class="surface summary"><h2>Order summary</h2><p class="total"><span>Pay on delivery</span><strong>${money.format(total)}</strong></p>
      ${data.demo ? '<p class="muted">Local preview · Sample orders only.</p>' : ''}
      ${unavailable ? '<p>Remove unavailable items from your cart before checkout.</p><a href="#cart">Edit cart</a>' :
        checkout ? `<form class="stack" id="shipping">
          <h3>Delivery details</h3>
          <label>Full name<input name="name" autocomplete="shipping name" maxlength="100" required></label>
          <label>Mobile number<input name="phone" type="tel" inputmode="numeric" pattern="[6-9][0-9]{9}" maxlength="10" autocomplete="shipping tel-national" required></label>
          <label>Street address<textarea name="address" maxlength="240" autocomplete="shipping street-address" required></textarea></label>
          <label>City<input name="city" maxlength="80" autocomplete="shipping address-level2" required></label>
          <label>State or union territory<input name="state" maxlength="80" autocomplete="shipping address-level1" required></label>
          <label>PIN code<input name="pin" inputmode="numeric" pattern="[1-9][0-9]{5}" maxlength="6" autocomplete="shipping postal-code" required></label>
          <p>Payment method · Cash on delivery</p><p role="status"></p><button type="submit">Place COD order · ${money.format(total)}</button>
        </form>` : '<a class="button" href="#checkout">Continue to checkout →</a>'}</aside></div>`}
      <p class="order-lookup"><a href="#order">Track an order</a></p></section>`;
    for (const input of app.querySelectorAll('[data-qty]')) input.onchange=()=>{
      if (!Number.isInteger(input.valueAsNumber) || !input.checkValidity() || !input.value) {
        input.value=basket().find(i=>i.slug===input.dataset.qty)?.quantity||1; return;
      }
      setQuantity(input.dataset.qty,input.valueAsNumber); cart();
    };
    for (const button of app.querySelectorAll('[data-remove]')) button.onclick=()=>{setQuantity(button.dataset.remove,0);cart();};
    const form=app.querySelector('#shipping');
    if (!form) return;
    bindForm(form,async (customer, notice)=>{
      const items=lines.map(({slug,quantity,item})=>({slug,quantity,price:item.price}));
      const payload={customer,items,payment:'COD'};
      const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(payload)));
      const signature=Array.from(new Uint8Array(bytes)).join('.');
      let attempt=JSON.parse(localStorage.getItem(retryKey)||'null');
      if (attempt?.signature!==signature) {
        attempt={key:crypto.randomUUID(),signature};
        localStorage.setItem(retryKey,JSON.stringify(attempt));
      }
      let order;
      try {
        order=await api('/api/orders',{...payload,key:attempt.key});
      } catch (error) {
        if (error.status !== 409) throw error;
        notice.textContent = error.message + ' ';
        const link = document.createElement('a');
        link.href = '#cart';
        link.textContent = 'Return to your cart';
        notice.append(link);
        return;
      }
      localStorage.setItem(orderKey,order.reference);
      save([]); localStorage.removeItem(retryKey);
      location.hash='#order';
    });
  }

  function order() {
    app.innerHTML=`<section class="wrap section narrow"><h1>Your order</h1><form class="stack surface" id="lookup">
      <label>Private order reference<input name="reference" maxlength="36" required value="${escape(localStorage.getItem(orderKey))}"></label>
      <p role="status"></p><button type="submit">View order</button></form><div id="receipt"></div></section>`;
    const form=app.querySelector('#lookup'), output=app.querySelector('#receipt');
    bindForm(form,async ({reference})=>{
      output.innerHTML='';
      const result=await api('/api/receipt',{reference:reference.trim()});
      output.innerHTML=`<article class="surface receipt"><h2>Order ${escape(result.status.toLowerCase())}</h2>
        <p>Keep your reference for order updates and product reviews.</p>
        ${result.lines.map(i=>`<p>${i.quantity} × <a href="#product/${encodeURIComponent(i.slug)}">${escape(i.name)}</a> · ${money.format(i.price*i.quantity)}</p>`).join('')}
        <strong>Cash on delivery · ${money.format(result.total)}</strong></article>`;
    });
    if (form.elements.reference.value) form.requestSubmit();
  }

  async function reviews(slug, section, page=0) {
    section.innerHTML='<p>Loading reviews…</p>';
    const result=await api('/api/reviews?product='+encodeURIComponent(slug)+'&page='+page);
    section.innerHTML=`<div class="section-head"><h2>Customer reviews</h2>
      <strong>${result.count ? '★ '+Number(result.average).toFixed(1)+' / 5 · '+result.count+' reviews' : 'No reviews yet'}</strong></div>
      ${result.list.map(r=>`<article class="review"><strong>${escape(r.author)}</strong> · Verified buyer
        <p class="stars" aria-label="${r.rating} out of 5 stars">${'★'.repeat(r.rating)}${'☆'.repeat(5-r.rating)}</p><p>${escape(r.body)}</p></article>`).join('')}
      <div class="actions">${page>0?'<button data-page="prev">Previous reviews</button>':''}
      ${(page+1)*10<result.count?'<button data-page="next">More reviews</button>':''}</div>
      <details><summary>Write a review</summary><form class="stack" id="review-form">
        <label>Delivered order reference<input name="reference" maxlength="36" required></label>
        <label>Public display name<input name="author" maxlength="60" required></label>
        <label>Rating<select name="rating" required><option value="">Choose a rating</option>${[5,4,3,2,1].map(i=>`<option value="${i}">${i} / 5</option>`).join('')}</select></label>
        <label>Your review<textarea name="body" maxlength="1500" required></textarea></label>
        <p role="status"></p><button type="submit">Publish review</button></form></details>`;
    for(const b of section.querySelectorAll('[data-page]')) b.onclick=()=>loadReviews(slug,section,page+(b.dataset.page==='next'?1:-1));
    bindForm(section.querySelector('form'),async data=>{
      await api('/api/reviews',{...data,reference:data.reference.trim(),product:slug,rating:Number(data.rating)});
      await loadReviews(slug,section);
    });
  }
  async function loadReviews(slug,section,page=0) {
    try { await reviews(slug,section,page); } catch(error) {section.textContent=error.message;}
  }

  async function orders(section,page=0) {
    const {orders:list,more}=await api('/api/admin/orders?page='+page);
    const next={Placed:['Confirmed','Cancelled'],Confirmed:['Dispatched','Cancelled'],Dispatched:['Delivered','Cancelled']};
    section.innerHTML=`<h2>COD orders</h2>${list.map(o=>`<details><summary>${escape(o.customer.name)} · ${escape(o.status)} · ${money.format(o.total)}</summary>
      <p>${escape(o.reference)}</p><p>${escape(o.customer.phone)}</p><p>${[o.customer.address,o.customer.city,o.customer.state,o.customer.pin].map(escape).join(', ')}</p>
      ${o.lines.map(i=>`<p>${i.quantity} × ${escape(i.name)} · ${money.format(i.price*i.quantity)}</p>`).join('')}
      ${next[o.status]?`<form data-ref="${o.reference}" data-from="${o.status}" class="stack"><label>Update order<select name="status">${next[o.status].map(s=>`<option>${s}</option>`).join('')}</select></label>
      <p role="status"></p><button type="submit">Save order status</button></form>`:''}</details>`).join('')||'<p>No orders yet.</p>'}
      ${page?'<button data-move="-1">Previous orders</button>':''} ${more?'<button data-move="1">More orders</button>':''}`;
    for(const form of section.querySelectorAll('form')) bindForm(form,async data=>{
      await api('/api/admin/orders',{...data,reference:form.dataset.ref,from:form.dataset.from});
      await orders(section,page);
    });
    for(const b of section.querySelectorAll('[data-move]')) b.onclick=()=>orders(section,page+Number(b.dataset.move)).catch(e=>section.textContent=e.message);
  }
  return {cart,order,addButton,loadReviews,orders};
}
