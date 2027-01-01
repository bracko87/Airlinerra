import {createAirlineWorkspace} from '/airline-workspace.mjs';
import {createLocalOwnerFleetReaders} from '/local-owner-fleet-reader.mjs';
const $=id=>document.getElementById(id);
const session=await (await fetch('/api/workspace-session')).json();
const {fleetClient}=createLocalOwnerFleetReaders({auth:{getAccessToken:async()=>session.token},origin:location.origin});
const workspace=createAirlineWorkspace({doc:document,identity:'air002-local-review',storage:localStorage,goTo:()=>{},readLocalReviewClock:async()=>new Response(null,{status:503})});
let loan,quote,busy=false;
async function refresh(){
 const snapshot=await fleetClient.list(session.airlineId);loan=snapshot.creditLoan;
 $('review-loan').textContent=loan?'Loan: '+loan.status.replaceAll('_',' ')+' · Outstanding principal $'+(Number(loan.outstandingCents)/100).toFixed(2):'No credit contract';
 $('review-deliver').disabled=busy||loan?.status!=='awaiting_delivery';
 $('review-next').disabled=busy||!['active','arrears'].includes(loan?.status);
 $('review-quote').disabled=busy||!['active','arrears'].includes(loan?.status);
 $('review-settle').disabled=busy||!quote?.affordable;
 return snapshot;
}
const snapshot=await refresh();
workspace.updateData({connected:true,airline:{id:session.airlineId,name:'Local test airline',cashUsd:snapshot.cashUsd,worldId:1},fleetClient:{list:fleetClient.list,leaseAvailability:fleetClient.leaseAvailability,acquireAutomatic:fleetClient.acquireAutomatic,acquireLease:fleetClient.acquireLease,acquireCredit:fleetClient.acquireCredit}});
async function control(action){const r=await fetch('/api/review-control',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action})});const result=await r.json();if(!r.ok)throw Error(result.error||'Fixture control failed');return result;}
async function act(fn){if(busy)return;busy=true;try{await fn();}catch(e){$('review-message').textContent=e.message;}finally{busy=false;await refresh();await workspace.refreshFleetMarket();}}
$('review-deliver').onclick=()=>act(async()=>{quote=null;const r=await control('verify-test-delivery');$('review-message').textContent=r.results[0]?.status||'No delivery';});
$('review-next').onclick=()=>act(async()=>{quote=null;const r=await control('next-due');$('review-message').textContent=r.results[0]?.status||'No payment';});
$('review-quote').onclick=()=>act(async()=>{quote=await fleetClient.quoteCreditPayoff({airlineId:session.airlineId,orderId:loan.orderId});$('review-message').textContent='Payoff $'+(quote.paymentCents/100).toFixed(2)+' · Interest saved $'+(quote.interestSavedCents/100).toFixed(2);});
$('review-settle').onclick=()=>act(async()=>{const r=await fleetClient.settleCredit({airlineId:session.airlineId,orderId:loan.orderId,expectedPaymentCents:quote.paymentCents,expectedPaidMonths:quote.paidMonths});quote=null;$('review-message').textContent=r.status;});
document.addEventListener('airlinerra:factory-order-confirmed',()=>{void refresh();});
