import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,access} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const repoRoot=new URL('../',import.meta.url);
const rootPath=fileURLToPath(repoRoot);
const output=name=>new URL('../dist/'+name,import.meta.url);
const read=name=>readFile(output(name),'utf8');
const exists=async name=>{try{await access(output(name));return true;}catch{return false;}};

test('ordinary main build includes invite-only account, without registering players',async()=>{
  execFileSync(process.execPath,['website/dev-scripts/build.mjs'],{
    cwd:rootPath,stdio:'pipe',timeout:25000
  });
  const [html,js,publicRules,configuration]=await Promise.all([
    read('account.html'),read('invited-tester-page.mjs'),
    read('auth-rules.mjs'),read('invited-tester-config.js')
  ]);
  assert.match(html,/SECURE AIRLINERRA ACCOUNT/);
  assert.match(html,/id="sign-in"/);
  assert.match(html,/id="set-password"/);
  assert.match(html,/invited-tester-config\.js/);
  // Explicit homepage navigation is visible on the sign-in, invite and recovery views.
  assert.match(html,/<nav class="header-actions" aria-label="Account page navigation">/);
  assert.match(html,/<a class="public-home-link" href="\/">Home page<\/a>/);
  assert.match(html,/<a class="public-home-link" href="\/register.html">Registration closed<\/a>/);
  assert.match(html,/New account registration is closed; existing approved testers can sign in/);
  assert.doesNotMatch(html,/Create an account<\/a>/);

  assert.doesNotMatch(html,/id="register"|id="airline-onboarding"/);
  assert.match(configuration,/operatorPrelaunchApproved":true/);
  assert.match(configuration,/sb_publishable_[A-Za-z0-9_-]{16,128}/);
  assert.doesNotMatch(configuration,/sb_secret_|service_role|postgres:|postgresql:/);
  assert.match(js,/Sign in with your confirmed Airlinerra account/);
  assert.match(js,/config\?\.operatorPrelaunchApproved!==true/);
  assert.match(js,/const cleanSignInHref=TESTER_ORIGIN\+'\/account\.html\?screen=sign-in'/);
  assert.match(js,/invalidAccountLink=true/);
  assert.match(js,/showPanel\('sign-in','That account link is invalid or expired/);
  assert.doesNotMatch(js,/\.signUp\(/);
  assert.match(publicRules,/export const PUBLIC_AUTH_ENABLED = false;/);
  const [dashboardHtml,dashboardScript,accountPage]=await Promise.all([
    read('tester.html'),read('tester-dashboard.mjs'),read('invited-tester-page.mjs')
  ]);
  assert.match(dashboardHtml,/id="tester-dashboard" hidden/);
  const playerHtml=await read('player.html');
  assert.match(playerHtml,/id="player-app" hidden/);
  assert.match(playerHtml,/invited-tester-config\.js/);
  assert.match(playerHtml,/data-player-view="onboarding" hidden/);
  assert.match(playerHtml,/id="setup-confirm-dialog"/);
  assert.match(playerHtml,/id="setup-create-airline" disabled/);
  assert.match(playerHtml,/AIRLINE REGISTRATION/);
  assert.match(playerHtml,/disabled>Create my airline/);
  assert.doesNotMatch(playerHtml,/id="register"|service_role|sb_secret_/);

  assert.match(dashboardHtml,/invited-tester-config\.js/);
  assert.match(dashboardHtml,/PRIVATE PRELAUNCH ACCESS/);
  assert.doesNotMatch(dashboardHtml,/id="register"|id="airline-onboarding"/);
  assert.match(dashboardScript,/Local visual preview|LOCAL VISUAL PREVIEW|local preview|Local preview/i);
  assert.match(dashboardScript,/openPrivateTesterDashboard/);
  assert.match(accountPage,/window\.location\.replace\('\/player\.html#onboarding'\)/);
  for(const name of [
    'index.html','invited-tester-entry.mjs','invited-tester-auth.mjs',
    'invited-tester-page.css','tester-dashboard.css','tester-dashboard-state.mjs','player-app.mjs','airline-workspace.mjs','aircraft-weekly-timeline.mjs','player-app-model.mjs','player-app.css','local-demo-session.mjs','assets/airlinerra-logo.png'
  ])assert.equal(await exists(name),true,name+' missing from normal build');
  for(const name of ['server','netlify/functions','apply-hosted-auth-templates.mjs']){
    assert.equal(await exists(name),false,name+' must not be published');
  }
});

test('build remains distinct from automatic Netlify deployment and local UI needs no live Auth',async()=>{
  const [netlify,packageJson,dev,source]=await Promise.all([
    readFile(new URL('../netlify.toml',import.meta.url),'utf8'),
    readFile(new URL('../website/package.json',import.meta.url),'utf8'),
    readFile(new URL('../website/dev-scripts/dev.mjs',import.meta.url),'utf8'),
    readFile(new URL('../website/invited-tester-page.mjs',import.meta.url),'utf8')
  ]);
  assert.match(netlify,/command = "npm run build"/);
  assert.match(netlify,/base = "website"/);
  assert.match(netlify,/\[functions\]/);
  assert.match(netlify,/directory = "netlify\/functions"/);
  const commands=JSON.parse(packageJson).scripts;
  assert.equal(commands.preview,
    'npm run build && node dev-scripts/dev.mjs --built');
  // One player-facing build: dev/start and preview cannot diverge into
  // the disabled raw-source account mockup on port 5187.
  assert.equal(commands.dev,'npm run build && node dev-scripts/dev.mjs --built --owner-dev');
  assert.equal(commands.start,'npm run dev');
  assert.match(commands['dev:backend'],/start-local-fleet-backend\.ps1/);
  assert.equal(commands['dev:source'],'node dev-scripts/dev.mjs');
  assert.match(netlify,/publish = "\.\.\/dist"/);
  assert.match(dev,/process\.argv\.includes\('--built'\)/);
  assert.match(dev,/--built'\) \? 5188 : 5187/);
  assert.match(dev,/process\.env\.PORT/);
  assert.match(source,/isLocalDemoOrigin\(window\.location\)/);
  assert.match(source,/if\(localPreview\)/);
  assert.match(source,/await activeAuth\.signIn|activeAuth\.signIn/);
  assert.doesNotMatch(source,/input\.disabled=true/);
  assert.match(source,/await inspectInvitedTesterProvider/);
  assert.doesNotMatch(source,/beginLocalDemo\(/);
  assert.match(source,/Sign in with your confirmed Airlinerra account/);
});

test('build checks protected onboarding controls instead of the old display heading',async()=>{
  const [overlay,html]=await Promise.all([
    readFile(new URL('../website/dev-scripts/invited-overlay.mjs',import.meta.url),'utf8'),
    readFile(new URL('../website/private-player-app.html',import.meta.url),'utf8')
  ]);
  assert.match(overlay,/playerSource\.includes\('data-player-view="onboarding" hidden'\)/);
  assert.match(overlay,/playerSource\.includes\('id="setup-confirm-dialog"'\)/);
  assert.match(overlay,/playerSource\.includes\('id="setup-create-airline" disabled'\)/);
  assert.doesNotMatch(overlay,/!playerSource\.includes\('YOUR NEW AIRLINE'\)/);
  assert.match(html,/AIRLINE REGISTRATION/);
});
