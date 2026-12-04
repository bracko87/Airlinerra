/**
 * SOURCE ONLY: browser UI for the invited-account pilot.
 * This script and prelaunch-invited-account.html are deliberately excluded
 * from the public website build. They are not a player signup launch.
 */
import {createInvitedTesterAuth,LOCAL_REAL_AUTH_ORIGIN} from './invited-tester-auth.mjs';
import {inspectInvitedTesterProvider} from './invited-tester-entry.mjs';
import {isLocalDemoOrigin} from './local-demo-session.mjs';
import {parseAuthCallback} from './auth-service.mjs';
import {isVerifiedInvitedUser,PRIVATE_TESTER_DASHBOARD_PATH} from './tester-dashboard-state.mjs';
import {
  consumeInvitedTesterEntry,openInvitedTesterEntry,
  TESTER_ORIGIN,TESTER_AUTH_URL
} from './invited-tester-entry.mjs';

const doc=window.document;
const feedback=doc.querySelector('#page-feedback');
const heading=doc.querySelector('#page-heading');
let activeAuth=null;
let otpAuthorizesPassword=false;
let currentPanel='';
const localPreview=isLocalDemoOrigin(window.location);

function feedbackMessage(message,error=false){
  feedback.textContent=message;
  feedback.dataset.error=error?'true':'false';
}
function showPanel(panel,message=''){
  currentPanel=panel;
  for(const view of doc.querySelectorAll('[data-private-panel]')){
    view.hidden=view.dataset.privatePanel!==panel;
  }
  const title={
    'sign-in':'Sign in to Airlinerra',
    'forgot':'Recover your account',
    'set-password':'Choose your password'
  };
  heading.textContent=title[panel]||'Private account access unavailable';
  feedbackMessage(message);
}
function getInput(id){return doc.getElementById(id).value;}
async function submitOnce(form,job){
  const button=form.querySelector('button[type="submit"]');
  button.disabled=true;
  try{await job();}
  catch{
    feedbackMessage('This request could not be completed. Check your details or request a new link.',true);
  }finally{
    button.disabled=false;
    for(const input of form.querySelectorAll('input[type="password"]'))input.value='';
  }
}
async function showAuthenticatedUser(){
  const user=await activeAuth.getUser();
  if(!isVerifiedInvitedUser(user)){
    await activeAuth.signOut().catch(()=>{});
    throw new Error('Invitation identity is not verified.');
  }
  otpAuthorizesPassword=false;
  // Open airline creation immediately after verification or sign-in. The player
  // app checks real server-owned airlines and redirects returning managers to Overview.
  window.location.replace('/player.html#onboarding');
}

doc.getElementById('sign-in').addEventListener('submit',e=>{
  e.preventDefault();
  if(!activeAuth)return;
  void submitOnce(e.currentTarget,async()=>{
    await activeAuth.signIn({
      email:getInput('sign-in-email'),
      password:getInput('sign-in-password')
    });
    await showAuthenticatedUser();
  });
});
doc.getElementById('forgot').addEventListener('submit',e=>{
  e.preventDefault();
  if(localPreview){
    feedbackMessage('Password recovery links must be handled on airlinerra.com. Real password sign-in works on localhost.');
    return;
  }
  if(!activeAuth)return;
  void submitOnce(e.currentTarget,async()=>{
    await activeAuth.requestPasswordReset(getInput('forgot-email'));
    // Avoid account enumeration regardless of whether an identity exists.
    feedbackMessage('If the address belongs to an Airlinerra account, a recovery email will be sent.');
  });
});
doc.getElementById('set-password').addEventListener('submit',e=>{
  e.preventDefault();
  if(!activeAuth||!otpAuthorizesPassword)return;
  void submitOnce(e.currentTarget,async()=>{
    const password=getInput('new-password');
    if(password!==getInput('confirm-password')||password.length<8||password.length>128){
      feedbackMessage('Choose matching passwords containing 8 to 128 characters.',true);
      return;
    }
    await activeAuth.updatePassword(password);
    otpAuthorizesPassword=false;
    showPanel('sign-in','Password updated. Sign in with your new password.');
  });
});
doc.getElementById('forgot-link').addEventListener('click',()=>{
  otpAuthorizesPassword=false;showPanel('forgot');
});
doc.getElementById('back-to-login').addEventListener('click',()=>{
  otpAuthorizesPassword=false;showPanel('sign-in');
});
async function initialize(){
  if(localPreview){
    // Scrub OTP or PKCE code synchronously before any network request.
    const current=new URL(window.location.href);
    const wanted=current.searchParams.get('screen');
    const screen=['verify','reset','sign-in'].includes(wanted)?wanted:'sign-in';
    const query=current.search;
    const hasFragment=Boolean(current.hash);
    window.history.replaceState({},'','/account.html?screen='+screen);
    if(hasFragment){
      heading.textContent='Invalid account link';
      feedbackMessage('Request a new confirmation or recovery email.',true);
      return;
    }
    let callback=null;
    try{callback=parseAuthCallback(query,screen);}
    catch{heading.textContent='Invalid account link';feedbackMessage('Request a new confirmation link.',true);return}
    const config=window.__AIRLINERRA_INVITED_TESTER_CONFIG__;
    try{
      if(config?.operatorPrelaunchApproved!==true||
        config.supabaseUrl!==TESTER_AUTH_URL||
        typeof config.publishableKey!=='string')throw Error('Invalid config');
      await inspectInvitedTesterProvider({publishableKey:config.publishableKey});
      activeAuth=await createInvitedTesterAuth({
        origin:LOCAL_REAL_AUTH_ORIGIN,supabaseUrl:config.supabaseUrl,
        publishableKey:config.publishableKey
      });
      if(callback){
        const outcome=await activeAuth.completeCallback(callback);
        otpAuthorizesPassword=outcome.purpose==='invite'||outcome.purpose==='reset';
        if(otpAuthorizesPassword){showPanel('set-password',outcome.purpose==='invite'?
          'Invitation confirmed. Choose your password.':'Recovery confirmed. Choose a new password.');return}
      }
      try{await showAuthenticatedUser();}
      catch{showPanel('sign-in','Sign in with your confirmed Airlinerra account.');}
    }catch{
      heading.textContent='Live account service unavailable';
      feedbackMessage('The real Supabase account service could not verify this request.',true);
    }
    return;
  }
  // Scrub OTP/hash from browser history before network, SDK, config or awaits.
  const originalHref=window.location.href;
  const cleanSignInHref=TESTER_ORIGIN+'/account.html?screen=sign-in';
  let entry;
  let openHref=originalHref;
  let invalidAccountLink=false;
  try{
    entry=consumeInvitedTesterEntry({
      href:originalHref,
      replaceState:(...args)=>window.history.replaceState(...args)
    });
  }catch{
    // A stale, malformed or legacy email link must not permanently hide the
    // password sign-in form from already registered testers. Never reuse its
    // token or fragment. Only permit fallback on the canonical official page.
    const current=new URL(window.location.href);
    if(current.origin!==TESTER_ORIGIN||!['/account','/account.html'].includes(current.pathname)){
      heading.textContent='Private account access unavailable';
      feedbackMessage('Open the official Airlinerra account page.',true);
      return;
    }
    window.history.replaceState({},'','/account.html?screen=sign-in');
    openHref=cleanSignInHref;
    entry={screen:'sign-in',callback:null,needsRecoveryLink:false};
    invalidAccountLink=true;
  }
  const config=window.__AIRLINERRA_INVITED_TESTER_CONFIG__;
  if(window.location.origin!==TESTER_ORIGIN||
    config?.operatorPrelaunchApproved!==true||
    config?.supabaseUrl!==TESTER_AUTH_URL||
    typeof config?.publishableKey!=='string'){
    heading.textContent='Private accounts are not available yet';
    feedbackMessage('The invited-account pilot is not open on this site.');
    return;
  }
  try{
    const openAccount=href=>openInvitedTesterEntry({
      href,
      // The address bar has already been scrubbed; never restore a token URL.
      replaceState:()=>{},
      publishableKey:config.publishableKey,
      createAuth:createInvitedTesterAuth
    });
    let opened;
    try{
      opened=await openAccount(openHref);
    }catch(error){
      if(!entry.callback)throw error;
      // Invalid/expired one-use token: try ONLY the clean sign-in entry.
      // No password or callback privileges are inferred from a failed token.
      opened=await openAccount(cleanSignInHref);
      invalidAccountLink=true;
    }
    activeAuth=opened.auth;
    otpAuthorizesPassword=opened.screen==='set-password';
    if(invalidAccountLink){
      otpAuthorizesPassword=false;
      showPanel('sign-in','That account link is invalid or expired. You can still sign in with your existing account or use Forgot password.');
    }else if(otpAuthorizesPassword){
      showPanel('set-password',opened.message);
    }else if(entry.screen==='verify'&&!entry.callback){
      showPanel('sign-in','Confirm your email address using the link we sent.');
    }else if(opened.screen==='forgot'){
      showPanel('forgot',opened.message);
    }else{
      try{
        await showAuthenticatedUser();
      }catch{
        showPanel('sign-in',opened.message||'Sign in with your registered email address.');
      }
    }
  }catch{
    heading.textContent='Private account access unavailable';
    feedbackMessage('The invitation-only identity service could not be verified.',true);
  }
}
void initialize();
