import {factoryCreditQuote} from '/factory-credit-calculator.mjs';
const $=id=>document.getElementById(id);
const money=usd=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(usd));
const cents=value=>money(value/100);
const date=value=>value?new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Berlin',dateStyle:'medium',timeStyle:'short'}).format(new Date(value)):'—';
let state,busy=false,payoff=null,pendingOrder=null,pendingPayoff=null;
async function api(path,body){
 const r=await fetch(path,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'});
 const x=await r.json();if(!r.ok)throw Error(x.status||x.reason||x.error||'Request refused');return x;
}
function details(target,rows){const el=$(target);el.replaceChildren();for(const [k,v] of rows){const a=document.createElement('dt'),b=document.createElement('dd');a.textContent=k;b.textContent=v;el.append(a,b);}}
function table(target,rows){const el=$(target);el.replaceChildren();for(const values of rows){const tr=document.createElement('tr');for(const v of values){const td=document.createElement('td');td.textContent=v;tr.append(td);}el.append(tr);}}
function preview(){return factoryCreditQuote({transactionType:'purchase',upfrontPriceUsd:state.priceUsd},state.cashUsd,Number($('term').value));}
function render(){
 if(!state)return;
 const payment=$('payment').value,loan=state.loan,open=loan&&['active','arrears'].includes(loan.status);
 $('cash').textContent=money(state.cashUsd);$('stock').textContent=state.stock;$('clock').textContent=date(state.gameNow);
 $('term-label').hidden=payment!=='credit';
 const q=preview();
 details('quote',payment==='credit'?[['Price',money(state.priceUsd)],['Down payment (20%)',cents(q.downPaymentCents)],['Financed principal',cents(q.principalCents)],['Annual interest','5%'],['Monthly repayment',cents(q.monthlyPaymentCents)],['Total interest',cents(q.totalInterestCents)],['Final repayment',cents(q.finalPaymentCents)]]:payment==='lease'?[['Upfront',money(266000)],['Monthly rent',money(133000)],['Term','12 months']]:[['Purchase price',money(state.priceUsd)]]);
 $('order').disabled=busy||(payment==='credit'&&(!!loan||!q.affordableUpfront))||(payment==='cash'&&Number(state.cashUsd)<Number(state.priceUsd))||(payment==='lease'&&(Number(state.cashUsd)<266000||state.fleet.some(x=>x.ownership==='leased')));
 $('loan-status').textContent=loan?loan.status.replaceAll('_',' '):'No contract';
 details('loan-info',loan?[['Outstanding principal',cents(loan.outstanding_cents)],['Months paid',loan.paid_months+' / '+loan.months],['First due',date(loan.first_due_at)],['Next due',date(loan.next_due_at)]]:[]);
 $('deliver').disabled=busy||loan?.status!=='awaiting_delivery';$('next').disabled=busy||!open;$('cycle').disabled=busy||!loan;$('payoff-quote').disabled=busy||!open;$('payoff').disabled=busy||!open||!payoff?.affordable;
 details('payoff-info',payoff?[['Outstanding principal',cents(payoff.principalCents)],['Unpaid due interest',cents(payoff.interestCents)],['Total payoff',cents(payoff.paymentCents)],['Interest saved',cents(payoff.interestSavedCents)]]:[]);
 table('fleet',state.fleet.map(x=>[x.registration,x.ownership,x.status]));
 table('payments',state.payments.map(x=>[x.month,cents(x.principalCents),cents(x.interestCents),cents(x.paymentCents)]));
}
async function refresh(){state=await api('/api/review-state');render();}
async function run(target,fn){if(busy)return;busy=true;render();$(target).textContent='Checking…';try{await fn();await refresh();}catch(e){$(target).textContent=e.message;try{await refresh();}catch{}}finally{busy=false;render();}}
$('payment').addEventListener('change',render);$('term').addEventListener('change',render);
$('order').addEventListener('click',()=>run('order-result',async()=>{
 const payment=$('payment').value,q=preview(),key=payment+'|'+$('term').value;
 if(!pendingOrder||pendingOrder.key!==key)pendingOrder={key,id:crypto.randomUUID()};
 const r=payment==='credit'?await api('/api/v1/player/factory-credit',{action:'acquire-credit',airlineId:state.airlineId,offerId:state.offerId,requestId:pendingOrder.id,months:q.months,expectedPriceCents:q.priceCents}):await api('/api/review-control',{action:payment,requestId:pendingOrder.id});
 pendingOrder=null;$('order-result').textContent='Confirmed '+r.registration+' · '+r.transactionType;
}));
for(const [id,action] of [['deliver','verify-test-delivery'],['next','next-due'],['cycle','billing-cycle']])$(id).addEventListener('click',()=>run('loan-result',async()=>{payoff=null;pendingPayoff=null;const r=await api('/api/review-control',{action});$('loan-result').textContent=r.results[0]?.status||'No payment due';}));
$('payoff-quote').addEventListener('click',()=>run('loan-result',async()=>{payoff=await api('/api/v1/player/factory-credit',{action:'quote-payoff',airlineId:state.airlineId,orderId:state.loan.order_id});pendingPayoff=null;$('loan-result').textContent='Payoff quote ready';}));
$('payoff').addEventListener('click',()=>run('loan-result',async()=>{pendingPayoff??=crypto.randomUUID();const r=await api('/api/v1/player/factory-credit',{action:'settle-credit',airlineId:state.airlineId,orderId:state.loan.order_id,requestId:pendingPayoff,expectedPaymentCents:payoff.paymentCents,expectedPaidMonths:payoff.paidMonths});$('loan-result').textContent='Loan '+r.status;payoff=null;pendingPayoff=null;}));
refresh().catch(e=>{$('order-result').textContent=e.message;});
