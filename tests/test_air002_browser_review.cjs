/** Run against the fresh dedicated browser-review fixture; requires Playwright/Chromium. */
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.AIR002_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:5189/');
  await page.locator('#cash').filter({hasText:'$1,000,000,000.00'}).waitFor();
  await page.selectOption('#payment','credit');await page.selectOption('#term','12');
  await page.locator('#quote').filter({hasText:'$4,092,000.00'}).waitFor();
  await page.click('#order');await page.locator('#order-result').filter({hasText:'Confirmed YU-AAC'}).waitFor();
  await page.locator('#loan-status').filter({hasText:'awaiting delivery'}).waitFor();
  assert.equal(await page.locator('#cash').textContent(),'$995,908,000.00');
  await page.click('#deliver');await page.locator('#loan-status').filter({hasText:'active'}).waitFor();
  assert.equal(await page.locator('#cash').textContent(),'$995,908,000.00');
  await page.click('#next');await page.locator('#payments tr').first().waitFor();
  assert.equal(await page.locator('#payments tr').count(),1);
  await page.click('#payoff-quote');await page.locator('#payoff-info').filter({hasText:'Interest saved'}).waitFor();
  await page.click('#payoff');await page.locator('#loan-status').filter({hasText:'paid off early'}).waitFor();
  await page.locator('#loan-info').filter({hasText:'$0.00'}).waitFor();
  const after=await page.locator('#cash').textContent();await page.click('#cycle');await page.locator('#loan-result').filter({hasText:'No payment due'}).waitFor();assert.equal(await page.locator('#cash').textContent(),after);
  await page.selectOption('#payment','cash');await page.click('#order');await page.locator('#order-result').filter({hasText:'purchase'}).waitFor();
  await page.selectOption('#payment','lease');await page.click('#order');await page.locator('#order-result').filter({hasText:'lease'}).waitFor();
  await page.waitForFunction(()=>document.querySelectorAll('#fleet tr').length===4);assert.equal(await page.locator('#fleet').getByText('leased',{exact:true}).count(),1);
  await page.reload();await page.locator('#loan-status').filter({hasText:'paid off early'}).waitFor();
  assert.equal(await page.locator('#fleet tr').count(),4);assert.deepEqual(errors,[]);
  console.log('PASS: Chromium real HTTP + PostgreSQL: credit order, simulated delivery, repayment, full payoff, cash, lease, reload');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
