import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { build } from 'vite'

const browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL || 'chrome'})
const email = 'staff@example.test'
const user = {id:'10000000-0000-4000-8000-000000000001', email, factors:[], aud:'authenticated'}
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
let context = {assignments:[]}
let expired = false
let otp
let failLogout = false

  const {output} = await build({
    envFile:false, logLevel:'error',
    define:{
      'import.meta.env.VITE_SUPABASE_URL':JSON.stringify('https://api.test'),
      'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY':JSON.stringify('sb_publishable_fixture')
    },
    build:{write:false,minify:false}
  })
async function open(configured) {
  const page = await browser.newPage({viewport:{width:360,height:760}})
  page.setDefaultTimeout(4500)
  page.on('pageerror',e=>console.error(e.message))
  await page.route('**/*',async route=>{
    const request = route.request()
    const {hostname,pathname} = new URL(request.url())
    if(hostname === 'ams.test'){
      const file = output.find(f=>f.fileName === (pathname==='/'?'index.html':pathname.slice(1)))
      return file ? route.fulfill({body:file.code ? (configured ? file.code : file.code.replaceAll('https://api.test','')) : file.source, contentType:pathname==='/'?'text/html':pathname.endsWith('.js')?'text/javascript':'text/css'})
        : route.fulfill({path:'public'+pathname})
    }
    const reply = (json,status=200)=>route.fulfill({json,status,headers:{'access-control-allow-origin':'*'}})
    if(hostname !== 'api.test') return route.abort()
    if(pathname==='/auth/v1/otp'){otp=request.postDataJSON();return reply({})}
    if(pathname==='/auth/v1/token' || pathname==='/auth/v1/verify'){
      if(request.postDataJSON().password==='bad') return reply({message:'invalid'},400)
      const exp=Math.floor(Date.now()/1000)+(expired?600:3600)
      const access_token=[encode({alg:'HS256'}),encode({sub:user.id,aal:'aal1',exp}),encode('fixture')].join('.')
      return reply({user,access_token,refresh_token:'fixture',expires_in:3600,expires_at:exp,token_type:'bearer'})
    }
    if(pathname==='/auth/v1/user') return reply(user)
    if(pathname==='/auth/v1/logout') return reply({},failLogout?400:200)
    if(pathname==='/rest/v1/rpc/get_workspace_context') return reply(context)
    return route.abort()
  })
  await page.goto('https://ams.test/')
  return page
}
try {
  const missing = await open(false)
  await missing.getByText(/not configured/).waitFor()
  await missing.close()
  const page = await open(true)
  const click = name=>page.getByRole('button',{name,exact:true}).click()
  const see = text=>page.getByText(text,{exact:true}).first().waitFor()
  const signIn = async password=>{
    await page.getByLabel('Staff email').fill(email)
    await page.getByLabel('Password',{exact:true}).fill(password)
    await click('Sign in')
  }
  await signIn('bad')
  await page.getByRole('alert').waitFor()
  await click('Use an email code')
  await click('Send email code')
  await page.getByLabel('Email code',{exact:true}).fill('123456')
  assert.equal(otp.create_user,false)
  await click('Verify email code')
  await see('Connect to your organization')
  await click('Open navigation')
  await page.keyboard.press('Escape')
  assert(await page.getByLabel('Open navigation').evaluate(el=>el===document.activeElement))
  await page.keyboard.press('Enter')
  await click('Getting started')
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await page.setViewportSize({width:1200,height:800})
  await click('Toggle sidebar')
  await page.locator('input[type=date]').fill('2023-09-11')
  const selects = page.locator('.preferences select')
  await selects.nth(1).selectOption('ethiopic')
  await page.locator('.ethiopian-picker-trigger').click()
  await page.getByLabel('Previous month').waitFor()
  await page.keyboard.press('Escape')
  await selects.first().selectOption('am')
  await see('ቋንቋ እና የቀን አቆጣጠር')
  assert.match(await page.locator('.ethiopian-picker-trigger').innerText(),/ጳጉ/)
  await selects.nth(1).selectOption('gregory')
  assert.equal(await page.locator('input[type=date]').inputValue(),'2023-09-11')
  await selects.first().selectOption('en')
  await click('Assessments')
  for(const icon of JSON.parse(readFileSync('public/manifest.webmanifest')).icons){
    const png=readFileSync('public'+icon.src)
    assert.equal(png.readUInt32BE(16)+'x'+png.readUInt32BE(20),icon.sizes)
  }
  console.log('Keyboard, drawer, sidebar, icons and four calendar/language combinations passed')
  failLogout=true
  await click('Sign out everywhere')
  await page.getByText(/Sign-out failed/).waitFor()
  assert.equal(await page.locator('aside').count(),0)
  failLogout=false
  await click('Sign out everywhere')
  await see('Staff sign-in')
  await page.clock.install()
  expired=true
  await signIn('synthetic')
  await see('Connect to your organization')
  await page.clock.fastForward(601000)
  await see('Staff sign-in')
  assert.equal(await page.locator('aside').count(),0)
  console.log('Configuration, login failure, email OTP, logout retry and expiry passed')
} finally { await browser.close() }
