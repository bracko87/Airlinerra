import test from 'node:test';
import assert from 'node:assert/strict';
import {factoryCreditQuote,FACTORY_CREDIT_TERMS} from '../website/factory-credit-calculator.mjs';
const offer=price=>({transactionType:'purchase',upfrontPriceUsd:price});
test('all five terms reconcile every cent and match independent annuity formula',()=>{
 for(const months of FACTORY_CREDIT_TERMS){
  const q=factoryCreditQuote(offer('10000000.00'),'2000000',months);
  assert.equal(q.downPaymentCents,200000000);assert.equal(q.principalCents,800000000);
  assert.equal(q.annualInterestPercent,5);assert.equal(q.schedule.length,months);
  assert.equal(q.monthlyPaymentCents,Math.round(q.principalCents*(.05/12)/(1-(1+.05/12)**(-months))));
  assert.equal(q.schedule[0].interestCents,3333333);
  assert.equal(q.schedule.at(-1).balanceCents,0);
  let balance=q.principalCents;
  for(const row of q.schedule){
   assert.equal(row.interestCents,Math.round(balance/240));
   assert.equal(row.paymentCents,row.interestCents+row.principalCents);
   balance-=row.principalCents;assert.equal(row.balanceCents,balance);
   if(row.month<months)assert.equal(row.paymentCents,q.monthlyPaymentCents);
  }
  assert.equal(q.schedule.reduce((sum,row)=>sum+row.principalCents,0),q.principalCents);
  assert.equal(q.schedule.reduce((sum,row)=>sum+row.paymentCents,0),q.totalRepaymentCents);
  assert.equal(q.totalCostCents,q.priceCents+q.totalInterestCents);
  assert.equal(q.totalCostCents,q.downPaymentCents+q.totalRepaymentCents);
  assert.equal(q.cashAfterOrderCents,0);assert.equal(q.affordableUpfront,true);
 }
});
test('longer terms lower monthly payment but increase total interest',()=>{
 const quotes=FACTORY_CREDIT_TERMS.map(n=>factoryCreditQuote(offer(5000000),1000000,n));
 for(let i=1;i<quotes.length;i++){
  assert.ok(quotes[i].monthlyPaymentCents<quotes[i-1].monthlyPaymentCents);
  assert.ok(quotes[i].totalInterestCents>quotes[i-1].totalInterestCents);
 }
});
test('cent rounding, insufficient and unknown cash, and extreme catalog price',()=>{
 const q=factoryCreditQuote(offer('935001.03'),'187000.20',12);
 assert.equal(q.downPaymentCents,18700021);assert.equal(q.principalCents,74800082);
 assert.equal(q.cashAfterOrderCents,-1);assert.equal(q.affordableUpfront,false);
 assert.equal(factoryCreditQuote(offer('935001.03'),null,12).affordableUpfront,null);
 assert.equal(factoryCreditQuote(offer('935001.03'),-1,12).cashAfterOrderCents,null);
 assert.equal(factoryCreditQuote(offer('999999999999.99'),'0',120).schedule.at(-1).balanceCents,0);
});
test('invalid amounts, payment type and terms are unavailable',()=>{
 for(const p of [null,undefined,'',0,-1,'1.001','1e8','1000000000000',NaN,Infinity,'0.01'])assert.equal(factoryCreditQuote(offer(p),1,12),null);
 for(const n of [0,6,13,121,'60',NaN])assert.equal(factoryCreditQuote(offer(1000000),1000000,n),null);
 assert.equal(factoryCreditQuote({transactionType:'lease',upfrontPriceUsd:1000000},1000000,60),null);
});

import {readFile} from 'node:fs/promises';
test('credit preview is packaged and private credit is explicitly gated',async()=>{
 const read=p=>readFile(new URL(p,import.meta.url),'utf8');
 const [ui,overlay,pkg]=await Promise.all([read('../website/airline-workspace.mjs'),read('../website/dev-scripts/invited-overlay.mjs'),read('../website/package.json')]);
 assert.ok(overlay.includes("'factory-credit-calculator.mjs'"));
 assert.ok(JSON.parse(pkg).scripts.test.includes('test_air002_factory_credit.mjs'));
 assert.ok(ui.includes("newAircraftChoice.payment==='cash'&&isReleasedFactoryOffer(offer)"));
 assert.ok(ui.includes('marketSnapshot?.creditAvailable===true'));
 assert.ok(ui.includes('privateFactoryCreditAvailable()&&isReleasedFactoryOffer(offer)'));
 assert.ok(ui.includes("const quantity=cashOrderQuantity();"));
 assert.ok(ui.includes("factoryCreditQuote(offer,cash,term)"));
});
