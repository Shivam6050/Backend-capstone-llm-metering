// Runs only against an isolated, locally served build and database.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { chromium } = require('playwright-core');
const base = 'http://127.0.0.1:3000';
const failures = [];
let remaining = Infinity, resetAt = 0;
const button = (scope, name) => scope.getByRole('button', { name, exact: typeof name === 'string' });
const nav = (p, name) => button(p.getByRole('navigation', { name: 'Workspace' }), name).click();
const dialog = p => p.locator('dialog[open]').last();
const waitText = (scope, text) => scope.getByText(text, { exact: typeof text === 'string' }).first().waitFor();
async function check(name, action) {
  if (remaining < 60 && resetAt > Date.now()) {
    await new Promise(resolve => setTimeout(resolve, resetAt - Date.now() + 1000));
  }
  try { await action(); console.log('PASS', name); }
  catch (e) { failures.push(name); console.error('FAIL', name, e.message.slice(0, 1050)); }
}
async function download(p, control, signature) {
  const [file] = await Promise.all([p.waitForEvent('download'), control.click()]);
  const bytes = await readFile(await file.path());
  assert.ok(bytes.subarray(0, 250).toString().includes(signature), file.suggestedFilename());
}
async function submit(p, path, control, expectedStatus) {
  const [response] = await Promise.all([
    p.waitForResponse(r => new URL(r.url()).pathname.endsWith(path) && r.request().method() === 'POST'),
    control.click(),
  ]);
  if (response.status() !== expectedStatus) {
    const error = await response.json().catch(() => ({}));
    throw Error(path + ' returned ' + response.status() + ' (' + (error.error || 'request failed') + ')');
  }
}
async function menu(p) {
  const element = p.locator('header details');
  if (!(await element.evaluate(e => e.open))) await element.locator('summary').click();
}
async function signup(p, email) {
  await p.goto(base); await button(p, 'Sign in').click();
  const d = dialog(p);
  await button(d, 'Sign Up').click();
  await d.getByPlaceholder('John Doe').fill('UI Tester');
  await d.locator('input[type=email]').fill(email);
  await d.locator('input[type=password]').fill('Fixture-Only-0917!');
  for(const name of ['Terms of Service','Privacy Policy']) {
    await button(d,name).click(); await button(dialog(p),'Close').click();
  }
  for (const box of await d.getByRole('checkbox').all()) await box.check();
  await button(d, 'Create Free Account').click();
  await button(p, 'Sign out').waitFor();
  await p.getByRole('combobox',{name:'Select workspace'}).getByText('Personal workspace').waitFor({state:'attached'});
}
async function run() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({viewport:{width:1440,height:960}, permissions:['clipboard-read','clipboard-write']});
  const p = await context.newPage();
  p.setDefaultTimeout(10000);
  p.on('response', response => {
    const headers = response.headers();
    if (headers['ratelimit-remaining'] !== undefined) {
      remaining = Number(headers['ratelimit-remaining']);
      resetAt = Date.now() + Number(headers['ratelimit-reset'] || 0) * 1000;
    }
  });
  p.on('pageerror', e => { failures.push('Browser exception: ' + e.message); });
  const email = randomUUID() + '@example.test';
  try {
    await check('all workspace destinations, deep links, back and forward', async () => {
      await p.goto(base);
      for (const name of ['Attribution','Prompt coach','Runtime usage','Personal history','Data sources','Team access','Overview']) {
        const heading = p.getByRole('heading', { level: 1, name: name === 'Overview' ? 'Usage overview' : name, exact: true });
        await nav(p,name); await heading.waitFor();
        await p.reload(); await heading.waitFor();
      }
      await nav(p,'Team access'); await nav(p,'Overview');
      await p.goBack(); await p.waitForURL('**/?view=team-access');
      await p.getByRole('heading',{level:1,name:'Team access',exact:true}).waitFor();
      await p.goForward(); await p.waitForURL(base+'/');
      await p.getByRole('heading',{level:1,name:'Usage overview',exact:true}).waitFor();
    });
    await check('period, every chart bar, date arrows, ranked filters, dimensions and ledger pages',async()=>{
      await p.goto(base);
      for (const period of ['Hour','Day','Month','Year']) {
        await button(p,period).click();
        const bars = p.getByRole('button',{name:/ UTC, .* input, .* output tokens/});
        assert.ok(await bars.count() >= 12);
        for(const bar of await bars.all()) await bar.click();
        assert.match(await p.locator('.plot-note').first().innerText(),/UTC ·/);
      }
      const date = p.getByLabel('Jump to UTC date or hour');
      const value=await date.inputValue(); await button(p,'Previous period').click();
      await button(p,'Next period').click();
      await date.fill(value); await button(p,'Month').click();
      await nav(p,'Attribution');
      const dim = p.locator('select').filter({has:p.locator('option[value=actorId]')});
      for (const value of ['actorId','team','model','provider','task']) {
        await dim.selectOption(value); await p.locator('.rank-row').first().click();
        await p.locator('.filter-chips button').first().click();
      }
      await button(p,'Next page').click(); await button(p,'Previous page').click();
    });
    await check('device usage import, template and connector downloads',async()=>{
      await p.goto(base+'/?view=data-sources');
      await p.getByLabel('Select workspace').selectOption('device');
      await download(p,p.getByRole('link',{name:'Download plugin and setup guide'}),'PK');
      await download(p,p.getByRole('link',{name:'Download the desktop connector'}),'PK');
      await p.getByText('File locations and export format',{exact:true}).click();
      await download(p,button(p,'Download JSON template'),'provider');
      const row = {id:'ui-test',time:new Date().toISOString(),model:'fixture-model',provider:'Fixture',input:123,output:45,task:'QA'};
      await p.locator('input[type=file]').setInputFiles({name:'usage.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify([row]))});
      await button(p,'Save activity').click();
      await p.getByRole('heading',{name:'Usage overview',exact:true}).waitFor();
      await waitText(p,'1 event added. 0 already imported.');
      await nav(p,'Attribution'); await waitText(p,'fixture-model');
    });
    await check('personal exchange preview, discard, save, source selection and delete',async()=>{
      const params = new URLSearchParams({exchange:randomUUID(),provider:'ChatGPT',time:new Date().toISOString(),input:'23',output:'9'});
      const url=base+'/?view=personal-history#'+params;
      await p.goto(url); await button(p,'Discard').click(); await p.goto(url); await p.reload();
      await button(p,'Save to this browser').click();
      await p.getByLabel('History source').selectOption('exchange');
      await button(p,'Clear imported history').click(); await button(p,'Keep history').click();
      await button(p,'Clear imported history').click(); await button(p,'Delete personal history').click();
      await button(p,'Clear imported history').waitFor({state:'hidden'});
    });
    await check('mobile navigation, all destinations and page width',async()=>{
      await p.setViewportSize({width:390,height:844}); await p.goto(base);
      for(const name of ['Attribution','Prompt coach','Runtime usage','Personal history','Data sources','Team access','Overview']) {
        await button(p,'Toggle navigation').click(); await nav(p,name);
        const width=await p.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]);
        assert.ok(width[0] <= width[1]+1, name+' '+width);
      }
      await p.setViewportSize({width:1440,height:960});
    });
    await p.setViewportSize({width:1440,height:960});
    await check('keyboard menu stays usable on narrow and short screens', async () => {
      await p.goto(base);
      try {
        for (const [width,height] of [[320,568],[568,320],[768,500],[1024,768]]) {
          await p.setViewportSize({width,height});
          const toggle = button(p,'Toggle navigation');
          if (width <= 640) {
            await toggle.focus(); await p.keyboard.press('Enter');
            const drawer = p.getByRole('dialog',{name:'Workspace navigation'});
            await drawer.waitFor();
            await p.keyboard.press('Tab');
            assert.ok(await drawer.evaluate(el=>el.contains(document.activeElement)));
            await button(drawer,'Sign in').scrollIntoViewIfNeeded();
            const bounds = await button(drawer,'Sign in').boundingBox();
            assert.ok(bounds && bounds.y >= 0 && bounds.y + bounds.height <= height + 1);
            await p.keyboard.press('Escape'); await drawer.waitFor({state:'hidden'});
            assert.ok(await toggle.evaluate(el=>el===document.activeElement));
          }
          assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));
        }
      } finally { await p.setViewportSize({width:1440,height:960}); }
    });
    await check('session recovery, billing history and unavailable 3D asset',async()=>{
      await p.route('**/api/v1/auth/me', route => route.fulfill({status:503,body:'Unavailable'}));
      await p.goto(base+'/?view=attribution'); await button(p,'Retry connection').waitFor();
      await p.unroute('**/api/v1/auth/me');
      await button(p,'Retry connection').click();
      await button(p,'Retry connection').waitFor({state:'hidden'});
      await p.route('**/assets/TokenScene-*.js',route=>route.abort());
      try {
        const failedAsset=p.waitForEvent('requestfailed',{predicate:r=>r.url().includes('/assets/TokenScene-')});
        await button(p,'Billing tools').click(); await failedAsset;
        await button(p,'Open workspace').waitFor();
        assert.equal(new URL(p.url()).searchParams.get('panel'),'billing');
        await p.reload(); await button(p,'Open workspace').waitFor();
        await p.goBack(); await p.getByRole('heading',{name:'Attribution',exact:true}).first().waitFor();
        await p.goForward(); await button(p,'Open workspace').waitFor();
        await button(p,/Usage analytics/).click();
        await p.getByRole('heading',{name:'Attribution',exact:true}).first().waitFor();
      } finally { await p.unroute('**/assets/TokenScene-*.js'); }
    });
    await check('sign-up, sign-out and sign-in',async()=>{
      await signup(p,email);
      await p.route('**/api/v1/auth/logout',route=>route.fulfill({status:503,body:'Unavailable'}));
      await button(p,'Sign out').click(); await p.getByRole('alert').getByText('Sign-out could not be confirmed.').waitFor();
      await p.unroute('**/api/v1/auth/logout');
      await button(p,'Retry sign-out').click(); await button(p,'Sign in').click();
      const d=dialog(p);
      assert.equal(await d.locator('input[type=password]').inputValue(),'');
      await d.locator('input[type=email]').fill(email); await d.locator('input[type=password]').fill('Fixture-Only-0917!');
      await d.locator('button[type=submit]').click(); await button(p,'Sign out').waitFor();
    });
    await check('create a team, invite and revoke a seat, rotate and revoke the collector key',async()=>{
      await nav(p,'Team access'); await p.getByPlaceholder('Workspace name').fill('QA workspace');
      await button(p,'Create workspace').click(); await p.getByPlaceholder('Department or team').fill('Engineering');
      await button(p,'Generate invite').click(); await waitText(p,/Pending invite/);
      const invitation = await p.getByLabel(/Share privately/).inputValue();
      const memberContext=await browser.newContext();
      try {
        const member=await memberContext.newPage(); member.setDefaultTimeout(5500);
        await signup(member,randomUUID()+'@example.test'); await nav(member,'Team access');
        await member.getByPlaceholder('Single-use invite code').fill(invitation); await button(member,'Join team').click();
        await member.getByLabel('Select workspace').locator('option:checked').filter({hasText:'QA workspace'}).waitFor({state:'attached'});
      } finally { await memberContext.close(); }
      await button(p,'Revoke access').click(); await button(p,'Revoke access').waitFor({state:'hidden'});
      await nav(p,'Data sources'); await submit(p,'/collector',button(p,'Generate replacement key'),201);
      assert.match(await p.getByLabel('Copy your key now').inputValue(),/^lmw_/);
      await button(p,'Revoke key').click(); await p.getByLabel('Copy your key now').waitFor({state:'hidden'});
    });
    await check('selected team survives a refresh and returning from billing', async()=>{
      const space=p.getByLabel('Select workspace');
      await space.selectOption({label:'QA workspace'}); const team=await space.inputValue();
      await p.reload(); await space.locator('option').filter({hasText:'QA workspace'}).waitFor({state:'attached'});
      assert.equal(await space.inputValue(),team,'refresh changed the selected team');
      await button(p,'Billing tools').click(); await button(p,/Usage analytics/).click();
      await space.locator('option').filter({hasText:'QA workspace'}).waitFor({state:'attached'}); assert.equal(await space.inputValue(),team);
    });
    await check('billing guide provider tabs, selected preset and currency',async()=>{
      await p.goto(base); await button(p,'Billing tools').click(); await menu(p);
      await button(p.locator('header'),'API key guide').click(); const d=dialog(p);
      for(const name of ['OpenAI','Anthropic Claude','Groq Cloud','DeepSeek AI','Google Gemini','OpenRouter']) {
        await button(d,name).click(); await waitText(d,name+' API Key Setup');
      }
      await button(d,/Connect OpenRouter Now/).click();
      assert.equal(await dialog(p).getByPlaceholder('e.g., Pay-as-you-go').inputValue(),'Pay-as-you-go');
      await p.keyboard.press('Escape');
    });
    await check('provider setup, single and bulk sync, simulator, CSV/PDF downloads and removal',async()=>{
      await p.goto(base); await button(p,'Billing tools').click();
      await button(p.locator('header'),'Track provider').click();
      const d=dialog(p);
      await d.getByPlaceholder('e.g., Pay-as-you-go').fill('Unfinished plan');
      await d.getByRole('button',{name:/guide|how to get/i}).click();
      await p.keyboard.press('Escape');
      assert.equal(await d.getByPlaceholder('e.g., Pay-as-you-go').inputValue(),'Unfinished plan');
      for (const name of ['Anthropic','Groq Cloud','DeepSeek AI','Google Gemini','Custom AI Provider','OpenAI']) await button(d,name).click();
      await d.getByPlaceholder('Enter a provider API key').fill('test-provider-fixture');
      await submit(p,'/user/subscriptions',d.locator('button[type=submit]'),201);
      await d.waitFor({state:'hidden'});
      await p.getByPlaceholder('resp_…').fill('resp_browserfixture'); await submit(p,'/usage-events/openai',button(p,'Import usage'),200);
      await waitText(p,'OpenAI usage recorded.');
      await button(p,'Sync OpenAI').click(); await button(p,'Sync providers').click(); await waitText(p,/Synced .* of .* providers/);
      const form=p.locator('form').filter({has:p.locator('#simulation-prompt')});
      for(const choice of await form.locator('button[type=button]').all()) await choice.click();
      await button(form,'OpenAI').click(); await form.locator('button[type=submit]').click();
      await waitText(p,/Simulation recorded .*1,800 Tokens Metered/);
      await download(p,p.getByRole('link',{name:'Export events CSV'}),'time_utc');
      await menu(p); await p.locator('header select').selectOption('INR');
      await waitText(p,'Total Monthly Cost (INR)'); await p.locator('main').getByText('₹1,664.00',{exact:true}).first().waitFor(); await menu(p); await download(p,p.getByRole('link',{name:'Subscription CSV'}),'Subscription ID');
      await menu(p); await download(p,p.getByRole('link',{name:'Cost summary PDF'}),'%PDF');
      p.once('dialog',d=>d.accept()); await button(p,'Remove OpenAI').click(); await button(p,'Remove OpenAI').waitFor({state:'hidden'});
    });
    await check('signed-in connector setup, missing extension feedback and access revocation',async()=>{
      await p.goto(base+'/?view=runtime'); await button(p,'Open data sources').click();
      await button(p,'Connect this browser').click(); await waitText(p,/Install the connector in this browser/);
      await button(p,'Revoke uploads').click(); await waitText(p,/uploads .* revoked/);
      await p.getByText('Install the LLM Meter plugin in a supported AI app',{exact:true}).click();
      await download(p,p.getByRole('link',{name:'Download the native plugin ZIP'}),'PK');
      await button(p,'Revoke all plugin access to this workspace').click(); await waitText(p,'Plugin report access revoked.');
    });
    await check('verify, replace and disconnect an enterprise reporting key and browse two report pages',async()=>{
      await p.goto(base+'/?view=data-sources');
      await p.getByLabel('Reporting source').selectOption('chatgpt');
      await p.getByLabel('ChatGPT workspace ID').fill('fixture');
      const key=p.getByLabel(/Workspace admin key/);
      await key.fill('test-reporting-fixture'); await button(p,'Verify and connect').click();
      await button(p,'Verify replacement key').waitFor();
      await key.fill('test-reporting-replacement'); await button(p,'Verify replacement key').click();
      await waitText(p,/Reporting access verified/);
      await nav(p,'Overview'); await button(p,'Next people').click(); await button(p,'Previous people').click();
      await nav(p,'Data sources'); await button(p,'Disconnect provider').click(); await waitText(p,'Provider disconnected.');
    });
    await check('personal export file selection, preview, save, sort and list expansion',async()=>{
      await p.goto(base+'/?view=personal-history');
      const when = new Date().toISOString();
      const chats = Array.from({length:12},(_,i)=>({uuid:'chat-'+i,name:'Fixture conversation '+i,
        chat_messages:[{uuid:'msg-'+i,sender:'human',created_at:when,text:'Example prompt.'}]}));
      await p.getByLabel('Choose chat export files').setInputFiles({name:'conversations.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(chats))});
      await button(p,'Save to this browser').click(); await p.getByLabel('Provider',{exact:true}).selectOption('Claude');
      for(const order of ['input','output','total']) await p.getByLabel('Sort conversations').selectOption(order);
      await button(p,'Show more conversations').click(); await waitText(p,'Fixture conversation 11');
      await p.getByText('How to get your export',{exact:true}).click();
      await button(p,'Clear imported history').click(); await button(p,'Delete personal history').click();
    });
    await check('overview shortcuts and prompt coach cost assumptions',async()=>{
      await p.goto(base); await p.getByLabel('Select workspace').selectOption('demo');
      await button(p,'Explore').click(); await nav(p,'Overview'); await button(p,'Review').click();
      await p.getByPlaceholder('Your rate').fill('2'); await p.getByLabel('Input reduction').selectOption('50');
      assert.match(await p.locator('.scenario-result').innerText(),/fewer tokens/);
      await button(p,'Get the browser connector').click(); await button(p,'Import personal chat history').click();
      assert.match(p.url(),/view=personal-history/);
    });
    await check('MCP copy controls, four tool calls and modal close',async()=>{
      await p.goto(base); await button(p,'Billing tools').click(); await menu(p); await button(p,'MCP server').click();
      const d=dialog(p);
      const controls = d.locator('button');
      const labels = await controls.allInnerTexts();
      const indexes = labels.flatMap((label, index) => /^Copy( JSON)?$/i.test(label.trim()) ? [index] : []);
      assert.equal(indexes.length, 3);
      for(const index of indexes) {
        await controls.nth(index).click(); await controls.nth(index).getByText('Copied').waitFor();
        assert.ok((await p.evaluate(()=>navigator.clipboard.readText())).includes('/mcp'));
      }
      await p.evaluate(() => {
        Object.defineProperty(navigator.clipboard, 'writeText', { configurable:true, value: () => Promise.reject(new DOMException('Denied','NotAllowedError')) });
      });
      await controls.nth(indexes[0]).click();
      await waitText(d,/Clipboard access is unavailable/);
      await p.evaluate(() => { delete navigator.clipboard.writeText; });
      for (const option of await d.locator('select option').evaluateAll(els=>els.map(e=>e.value))) {
        await d.locator('select').selectOption(option);
        const reply=p.waitForResponse(r=>r.url()===base+'/mcp' && r.request().method()==='POST');
        await button(d,'Run Call').click(); assert.equal((await reply).status(),200);
      }
      await button(d,'Close').click();
      for(const name of ['Privacy','Terms']) {await button(p.locator('footer'),name).click(); await dialog(p).waitFor(); await p.keyboard.press('Escape');}
    });
    await check('cancel and approve plugin workspace consent with a local callback fixture',async()=>{
      const redirect='https://claude.ai/api/mcp/auth_callback';
      const registered=await p.request.post(base+'/api/v1/native/register',{data:{redirect_uris:[redirect]}});
      assert.equal(registered.status(),201);
      const params=new URLSearchParams({native_consent:'1',client_id:(await registered.json()).client_id,redirect_uri:redirect,
        response_type:'code',code_challenge:'A'.repeat(43),code_challenge_method:'S256',state:'ui-test'});
      const consent=base+'/?'+params;
      await p.goto(consent); await p.getByRole('link',{name:'Cancel and return to dashboard'}).click();
      await p.goto(consent);
      await p.route(redirect+'*',route=>route.fulfill({contentType:'text/plain',body:'Test callback received'}));
      await button(p,'Allow read access').click(); await waitText(p,'Test callback received');
      assert.equal(new URL(p.url()).searchParams.get('state'),'ui-test');
      assert.ok(new URL(p.url()).searchParams.get('code')); await p.unroute(redirect+'*');
    });
    await check('mobile billing menu, currency selector and return to analytics',async()=>{
      await p.goto(base); await p.setViewportSize({width:390,height:844});
      try {
        await button(p,'Toggle navigation').click(); await button(p,'Billing tools').click(); await menu(p);
        await p.locator('header select').selectOption('JPY'); await waitText(p,'Total Monthly Cost (JPY)');
        await p.keyboard.press('Escape'); await button(p,/Usage analytics/).click();
        assert.ok(await button(p,'Toggle navigation').isVisible());
      } finally { await p.setViewportSize({width:1440,height:960}); }
    });
    await check('password recovery form, retry, reset and sign-in with the new password', async()=>{
      await p.goto(base); await button(p,'Sign out').click(); await button(p,'Sign in').click();
      let d=dialog(p); await button(d,'Forgot Password?').click();
      const requestLink=async()=>{
        await d.getByPlaceholder('name@company.com').fill(email); await button(d,'Send Password Reset Link').click();
        await d.getByPlaceholder('Paste token from email...').waitFor();
      };
      async function deliveredLink() {
        const response = await fetch('http://127.0.0.1:8025/api/v1/message/latest');
        assert.ok(response.ok, 'Test SMTP inbox did not receive the reset message');
        const mail = await response.json();
        assert.equal(mail.To[0].Address, email);
        assert.equal(mail.Subject, 'Reset your LLM Meter password');
        const link = mail.Text.match(/http:\/\/[^\s]+\/reset-password\?token=[a-f0-9]{64}/)?.[0];
        assert.ok(link && new URL(link).origin === base, 'Missing reset link on the dashboard origin');
        assert.ok(mail.HTML.includes(link), 'HTML version is missing the reset link');
        return link;
      }
      await requestLink();
      const first = await deliveredLink();
      await button(d,/Request a new token/).click(); await requestLink();
      const link = await deliveredLink();
      assert.ok(link !== first, 'Second email must contain a new reset link');
      const expired = await p.request.post(base+'/api/v1/auth/reset-password',{
        data:{token:new URL(first).searchParams.get('token'),newPassword:'Rejected-Only-For-QA!'},
      });
      assert.equal(expired.status(),400);
      await p.goto(link);
      await d.getByText('Choose a new password for your LLM Meter account.').waitFor();
      await d.getByPlaceholder('At least 6 characters').fill('Changed-Only-For-QA-0917!');
      await button(d,'Update Password').click(); await button(d,'Sign in').click();
      const replay = await p.request.post(base+'/api/v1/auth/reset-password',{
        data:{token:new URL(link).searchParams.get('token'),newPassword:'Rejected-Only-For-QA!'},
      });
      assert.equal(replay.status(),400);
      await d.locator('input[type=email]').fill(email); await d.locator('input[type=password]').fill('Changed-Only-For-QA-0917!');
      await d.locator('button[type=submit]').click(); await button(p,'Sign out').waitFor();
    });
  } finally { await browser.close(); }
  assert.deepEqual(failures, [], 'Browser workflow failures');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
