/** AIR-002: deterministic, read-only factory credit quote.
 * All calculations use integer USD cents; no balance, stock or loan is mutated.
 * Fixed nominal annual interest 5%, monthly rate exactly 1/240.
 */
export const FACTORY_CREDIT_TERMS=Object.freeze([12,24,36,60,120]);
const roundDiv=(n,d)=>(n+d/2n)/d;
function cents(value){
 if(typeof value!=='string'&&typeof value!=='number')return null;
 const s=String(value);
 if(!/^\d{1,12}(?:\.\d{1,2})?$/.test(s))return null;
 const [whole,fraction='']=s.split('.');
 return BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));
}
export function factoryCreditQuote(offer,cashUsd,months=60){
 if(offer?.transactionType!=='purchase'||!FACTORY_CREDIT_TERMS.includes(months))return null;
 const price=cents(offer.upfrontPriceUsd),cash=cents(cashUsd);
 if(price===null||price<=0n)return null;
 const down=roundDiv(price,5n),principal=price-down;
 if(down<=0n||principal<=0n)return null;
 const a=241n**BigInt(months),b=240n**BigInt(months);
 const monthly=roundDiv(principal*a,240n*(a-b));
 if(monthly<=0n)return null;
 let balance=principal,totalInterest=0n,totalRepayment=0n;
 const schedule=[];
 for(let month=1;month<=months;month++){
  const interest=roundDiv(balance,240n);
  const payment=month===months?balance+interest:monthly;
  const repaid=payment-interest;
  // Reject unrepresentable tiny loans instead of advertising an impossible term.
  if(repaid<=0n||repaid>balance||(month<months&&repaid===balance))return null;
  balance-=repaid;totalInterest+=interest;totalRepayment+=payment;
  schedule.push(Object.freeze({month,paymentCents:Number(payment),interestCents:Number(interest),principalCents:Number(repaid),balanceCents:Number(balance)}));
 }
 const total=down+totalRepayment;
 if(balance!==0n||total>BigInt(Number.MAX_SAFE_INTEGER))return null;
 return Object.freeze({months,annualInterestPercent:5,priceCents:Number(price),downPaymentCents:Number(down),
  principalCents:Number(principal),monthlyPaymentCents:Number(monthly),finalPaymentCents:schedule.at(-1).paymentCents,
  totalInterestCents:Number(totalInterest),totalRepaymentCents:Number(totalRepayment),totalCostCents:Number(total),
  cashAfterOrderCents:cash===null?null:Number(cash-down),affordableUpfront:cash===null?null:cash>=down,
  schedule:Object.freeze(schedule)});
}
