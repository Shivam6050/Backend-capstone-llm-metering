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
  if (remaining < 35 && resetAt > Date.now()) {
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
  for (const box of await d.getByRole('checkbox').all()) await box.check();
  await button(d, 'Create Free Account').click();
  await button(p, 'Sign out').waitFor();
  await p.getByRole('combobox',{name:'Select workspace'}).getByText('Personal workspace').waitFor({state:'attached'});
}
async function run() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({viewport:{width:1440,height:960}, permissions:['clipboard-read','clipboard-write']});
  const p = await context.newPage();
  p.setDefaultTimeout(5500);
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
        await nav(p,name); const heading = await p.locator('h1').innerText();
        await p.reload(); assert.equal(await p.locator('h1').innerText(),heading);
      }
      await p.goBack(); assert.equal(await p.locator('h1').innerText(),'Team access'); await p.goForward();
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
    await check('sign-up, sign-out and sign-in',async()=>{
      await signup(p,email); await button(p,'Sign out').click(); await button(p,'Sign in').click();
      const d=dialog(p);
      assert.equal(await d.locator('input[type=password]').inputValue(),'');
      await d.locator('input[type=email]').fill(email); await d.locator('input[type=password]').fill('Fixture-Only-0917!');
      await d.locator('button[type=submit]').click(); await button(p,'Sign out').waitFor();
    });
    await check('create a team, invite and revoke a seat, rotate and revoke the collector key',async()=>{
      await nav(p,'Team access'); await p.getByPlaceholder('Workspace name').fill('QA workspace');
      await button(p,'Create workspace').click(); await p.getByPlaceholder('Department or team').fill('Engineering');
      await button(p,'Generate invite').click(); await waitText(p,/Pending invite/);
      await button(p,'Revoke access').click(); await button(p,'Revoke access').waitFor({state:'hidden'});
      await nav(p,'Data sources'); await button(p,'Generate replacement key').click();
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
      for (const name of ['Anthropic','Groq Cloud','DeepSeek AI','Google Gemini','Custom AI Provider','OpenAI']) await button(d,name).click();
      await d.locator('button[type=submit]').click();
      await button(p,'Sync OpenAI').click(); await button(p,'Sync providers').click(); await waitText(p,/Synced .* of .* providers/);
      const form=p.locator('form').filter({has:p.locator('#simulation-prompt')});
      for(const choice of await form.locator('button[type=button]').all()) await choice.click();
      await button(form,'OpenAI').click(); await form.locator('button[type=submit]').click();
      await waitText(p,/Simulation recorded/);
      await download(p,p.getByRole('link',{name:'Export events CSV'}),'time_utc');
      await menu(p); await p.locator('header select').selectOption('INR');
      await waitText(p,/₹/); await menu(p); await download(p,p.getByRole('link',{name:'Subscription CSV'}),'Subscription ID');
      await menu(p); await download(p,p.getByRole('link',{name:'Cost summary PDF'}),'%PDF');
      p.once('dialog',d=>d.accept()); await button(p,'Remove OpenAI').click(); await button(p,'Remove OpenAI').waitFor({state:'hidden'});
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
      for (const option of await d.locator('select option').evaluateAll(els=>els.map(e=>e.value))) {
        await d.locator('select').selectOption(option);
        const reply=p.waitForResponse(r=>r.url()===base+'/mcp' && r.request().method()==='POST');
        await button(d,'Run Call').click(); assert.equal((await reply).status(),200);
      }
      await button(d,'Close').click();
      for(const name of ['Privacy','Terms']) {await button(p.locator('footer'),name).click(); await dialog(p).waitFor(); await p.keyboard.press('Escape');}
    });
  } finally { await browser.close(); }
  assert.deepEqual(failures, [], 'Browser workflow failures');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
