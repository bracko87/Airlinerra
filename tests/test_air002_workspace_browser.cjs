/** Real Chromium click-through of the original fleet workspace, isolated PostgreSQL only. */
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.AIR002_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const page=await browser.newPage();const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.log('pageerror:',e.message);});page.on('console',m=>{if(m.type()==='error')console.log('console:',m.text().slice(0,200));});
  await page.goto('http://localhost:5188');page.setDefaultTimeout(10000);console.log('page:',await page.title());
  await page.locator('#new-maker option[value="ATR"]').waitFor({state:'attached'});
  await page.selectOption('#new-maker','ATR');await page.selectOption('#new-family','ATR 42');await page.selectOption('#new-model','ATR 42-600');await page.selectOption('#new-configuration','Passenger');
  await page.locator('#market-acquire:enabled').waitFor();
  await page.click('#market-acquire');await page.locator('#market-feedback').filter({hasText:'purchased successfully'}).waitFor();
  await page.locator('#fleet-owned-count').filter({hasText:'2'}).waitFor();
  await page.selectOption('#new-payment','lease');await page.locator('#market-acquire:enabled').waitFor();await page.click('#market-acquire');
  await page.locator('#market-feedback').filter({hasText:'leased successfully'}).waitFor();await page.locator('#fleet-leased-count').filter({hasText:'1'}).waitFor();
  await page.selectOption('#new-payment','credit');await page.selectOption('#new-credit-term','12');await page.locator('#market-acquire:enabled').waitFor();await page.click('#market-acquire');
  await page.locator('#market-feedback').filter({hasText:'purchased on credit successfully'}).waitFor();await page.locator('#fleet-owned-count').filter({hasText:'3'}).waitFor();
  await page.locator('#review-loan').filter({hasText:'awaiting delivery'}).waitFor();
  await page.click('#review-deliver');await page.locator('#review-loan').filter({hasText:'active'}).waitFor();
  await page.click('#review-next');await page.locator('#review-message').filter({hasText:'paid'}).waitFor();
  await page.click('#review-quote');await page.locator('#review-message').filter({hasText:'Interest saved'}).waitFor();
  await page.click('#review-settle');await page.locator('#review-loan').filter({hasText:'paid off early'}).waitFor();
  await page.reload();await page.locator('#fleet-owned-count').filter({hasText:'3'}).waitFor();await page.locator('#fleet-leased-count').filter({hasText:'1'}).waitFor();await page.locator('#review-loan').filter({hasText:'paid off early'}).waitFor();
  const state=await page.evaluate(async()=>await (await fetch('/api/review-state')).json());
  assert.equal(state.fleet.length,4);assert.equal(state.loan.status,'paid_off_early');assert.equal(Number(state.loan.outstanding_cents),0);assert.equal(state.payments.length,1);assert.equal(Number(state.cashUsd),958745800);assert.deepEqual(errors,[]);
  console.log('PASS: localhost:5188 original fleet workspace Chromium click-through, cash, lease, credit, delivery fixture, installment, payoff, reload');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
