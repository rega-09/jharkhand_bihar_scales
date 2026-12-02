import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('COD retries, order fulfilment, buyer reviews and concurrent catalogue reads', async () => {
  const cwd=await mkdtemp(join(tmpdir(),'jbs-orders-'));
  const server=spawn(process.execPath,[fileURLToPath(new URL('../server.mjs',import.meta.url))],{
    cwd,env:{...process.env,PORT:'0',NODE_ENV:'test',SUPABASE_URL:'',SUPABASE_SECRET_KEY:'',SUPABASE_PUBLISHABLE_KEY:'',
      NEXT_PUBLIC_SUPABASE_URL:'https://example.supabase.co',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test'}
  });
  try {
    const [message]=await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('Server did not start');})]);
    const base=message.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0];
    const request=async (path,body,status=200)=>{
      const response=await fetch(base+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
      const result=await response.json();
      assert.equal(response.status,status,JSON.stringify(result));
      return result;
    };
    const catalogue=await request('/api/catalogue');
    assert.equal(catalogue.demo,true);
    const product=catalogue.products.find(item=>item.buyable);
    const quoteOnly=catalogue.products.find(item=>!item.buyable);
    const customer={name:'Demo Buyer',phone:'9000000000',address:'Sample address',city:'Ranchi',state:'Jharkhand',pin:'834001'};
    const input={customer,key:randomUUID(),payment:'COD',items:[{slug:product.slug,price:product.price,quantity:2}]};
    const retries=await Promise.all(Array.from({length:8},()=>request('/api/orders',input,201)));
    const {reference,total}=retries[0];
    assert.ok(retries.every(item=>item.reference===reference));
    assert.equal(total,product.price*2);
    await request('/api/orders',{...input,customer:{...customer,city:'Changed'}},409);
    await request('/api/orders',{...input,key:randomUUID(),items:[{...input.items[0],price:1}]},409);
    await request('/api/orders',{...input,key:randomUUID(),items:[{...input.items[0],slug:quoteOnly.slug}]},409);
    const review={reference,product:product.slug,rating:4,author:'Demo',body:'Easy to read the display.'};
    await request('/api/reviews',review,403);
    let from='Placed';
    for(const status of ['Confirmed','Dispatched','Delivered']){
      await request('/api/admin/orders',{reference,from,status}); from=status;
    }
    await request('/api/admin/orders',{reference,from:'Placed',status:'Cancelled'},409);
    await request('/api/reviews',review,201);
    await request('/api/reviews',review,409);
    const reviews=await request('/api/reviews?product='+product.slug);
    assert.equal(reviews.count,1); assert.equal(reviews.average,4);
    assert.ok(!JSON.stringify(reviews).includes(reference));
    assert.equal((await request('/api/admin/orders')).orders.length,1);
    const receipt=await request('/api/receipt',{reference});
    assert.equal(receipt.status,'Delivered'); assert.equal(receipt.customer,undefined);
    const separate = await Promise.all(Array.from({length:12}, () =>
      request('/api/orders', {...input, key:randomUUID()}, 201)));
    assert.equal(new Set(separate.map(order => order.reference)).size,12);
    assert.equal((await request('/api/admin/orders')).orders.length,13);
    // Exercise a short burst through both the catalogue and image endpoints.
    const start=performance.now();
    for(let batch=0;batch<5;batch++){
      await Promise.all(Array.from({length:100},async (_,i)=>{
        const res=await fetch(base+(i%2?'/api/catalogue':product.photo));
        assert.equal(res.status,200); assert.ok((await res.arrayBuffer()).byteLength>0);
      }));
    }
    console.log('500 local catalogue/image reads with 100 in flight in '+Math.round(performance.now()-start)+' ms.');
    const image=await fetch(base+product.photo);
    await image.arrayBuffer();
    const cached=await fetch(base+product.photo,{headers:{'If-None-Match':image.headers.get('etag')}});
    assert.equal(cached.status,304);
  } finally {
    if (server.exitCode===null) { server.kill(); await once(server,'exit'); }
    await rm(cwd,{recursive:true,force:true});
  }
});
