import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { build } from 'vite'

const browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL || 'chrome'})
const email = 'staff@example.test'
const user = {id:'10000000-0000-4000-8000-000000000001', email, factors:[], aud:'authenticated'}
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
const fixtures=JSON.parse(readFileSync('../contracts/staff-access.json'))
const [issue,list,resend,revoke,accept]=fixtures['staff-invitations']
let invites=[]
let acceptance='denied'
let issueRetry
let attempts=0
let platform={roles:[]}
let required=false
let verified=false
let context = {assignments:[]}
let expired = false
let otp
let failLogout = false

  const {output} = await build({
    envFile:false, logLevel:'error',
    resolve:{alias:{'./notice-source':resolve('tests/notice-fixture.ts')}},
    define:{
      'import.meta.env.VITE_SUPABASE_URL':JSON.stringify('https://api.test'),
      'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY':JSON.stringify('sb_publishable_fixture')
    },
    build:{write:false,minify:false}
  })
async function open(configured) {
  const page = await browser.newPage({viewport:{width:360,height:760}})
  page.setDefaultTimeout(10000)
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
    if(pathname==='/auth/v1/authorize'){
      assert.equal(new URL(request.url()).searchParams.get('provider'),'google')
      return route.fulfill({status:302,headers:{location:'https://ams.test/?code=fixture'}})
    }
    if(pathname==='/auth/v1/otp'){otp=request.postDataJSON();return reply({})}
    if(pathname==='/functions/v1/staff-invitations'){
      const body=request.postDataJSON()
      const {operation,request_id}=body
      assert.match(request_id,/^[a-f0-9-]{36}$/)
      const example=fixtures['staff-invitations'].find(item=>item.request.operation===operation)
      assert.deepEqual({...body,request_id:example.request.request_id},example.request)
      if(operation==='list') return reply({invitations:invites})
      if(operation==='accept'){
        attempts++
        if(acceptance==='denied') return reply(fixtures.error,404)
        context=fixtures.get_workspace_context
        if(acceptance==='lost') return reply({},503)
        return reply(accept.response)
      }
      if(operation==='issue'){
        if(!issueRetry){issueRetry=request_id;return reply({},503)}
        assert.equal(request_id,issueRetry)
        invites=[{...list.response.invitations[0],delivery_status:'failed'},
          {...issue.response,invitation_id:crypto.randomUUID(),state:'expired',delivery_status:'cancelled'},
          {...issue.response,branch_id:crypto.randomUUID(),email:'hidden@example.invalid'}]
      }else invites=[example.response]
      return reply(example.response)
    }
    if(pathname==='/rest/v1/rpc/get_platform_context') return required && !verified ? reply({message:'mfa_required'},403) : reply(platform)
    if(pathname==='/auth/v1/factors') return reply({id:'factor',type:'totp',totp:{qr_code:'<svg xmlns="http://www.w3.org/2000/svg"/>'}})
    if(pathname.endsWith('/challenge')) return reply({id:'challenge'})
    if(pathname.endsWith('/factor/verify')) {
      verified=true
      user.factors=[{id:'factor',status:'verified',factor_type:'totp'}]
    }
    if(pathname.endsWith('/factor/verify') || pathname==='/auth/v1/token' || pathname==='/auth/v1/verify'){
      if(request.postDataJSON().password==='bad') return reply({message:'invalid'},400)
      const exp=Math.floor(Date.now()/1000)+(expired?600:3600)
      const access_token=[encode({alg:'HS256'}),encode({sub:user.id,aal:verified?'aal2':'aal1',exp}),encode('fixture')].join('.')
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
  const profile=async name=>{
    await page.getByLabel('Organization name').fill(name)
    await page.getByLabel('Organization type').selectOption('Gym')
    await page.getByLabel('Location').fill('Bole')
    await page.getByLabel('Contact email').fill('contact@example.invalid')
    await page.getByLabel('Primary administrator').fill('Test Admin')
    await page.getByLabel('Administrator email').fill('admin@example.invalid')
  }
  await click('Apply for an organization')
  await profile('Sample Gym')
  await click('Submit application')
  await see('Application pending review')
  await click('Back to sign-in')
  await click('Continue with Google')
  await see('Connect to your organization')
  await click('Open navigation')
  await click('Sign out everywhere')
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
  const yeka=fixtures.get_workspace_context.assignments[0]
  const bole={...yeka,assignment_id:crypto.randomUUID(),branch_id:crypto.randomUUID(),actions:['finalize'],role:'head_coach'}
  const other={...yeka,assignment_id:crypto.randomUUID(),organization_id:crypto.randomUUID(),organization_name:'Gym B',role:'organization_administrator',actions:[]}
  context={assignments:[bole,yeka,other]}
  await signIn('synthetic')
  const workspace=()=>page.locator('.switchers select').first()
  const choose=async (label,value)=>{
    await Promise.all([
      page.waitForResponse(r=>r.url().endsWith('get_workspace_context')),
      page.getByRole('combobox',{name:label,exact:true}).selectOption(value)
    ])
    await page.locator('aside').waitFor()
  }
  await workspace().waitFor()
  assert.equal(await workspace().locator('option').count(),3)
  await choose('Workspace',bole.organization_id)
  await click('Dashboard')
  await click('Customize dashboard')
  await page.getByLabel('Preferred scope').selectOption({index:2})
  await page.getByLabel('Reporting period').selectOption('7 days')
  await page.getByLabel('Landing page').selectOption('dashboard')
  await click('Move up Recent activity')
  await click('Full width Recent activity')
  await page.getByRole('checkbox',{name:'Assessment calendar'}).uncheck()
  await click('Done')
  await page.reload()
  await choose('Workspace',bole.organization_id)
  await page.getByRole('heading',{name:'Dashboard',exact:true}).waitFor()
  await page.locator('.widget-grid .wide').waitFor()
  assert.equal(await page.locator('.widget-grid h3').first().innerText(),'Recent activity')
  assert.equal(await page.locator('.widget-grid h3').count(),2)
  await click('Assessments')
  await click('Finalize results')
  await see('Finalize results · No assigned events.')
  await choose('Assignment scope',yeka.assignment_id)
  await click('Assessments')
  await click('Record attempts')
  assert.equal(await page.getByText('Finalize results',{exact:true}).count(),0)
  await click('Notifications')
  await see('1 unread · 1 total')
  await click('Mark as read')
  await see('0 unread · 1 total')
  await click('Assessments')
  await click('Notifications')
  await see('0 unread · 1 total')
  await click('Open workspace task')
  await see('Record attempts · No assigned events.')
  await click('Notifications')
  await see('0 unread · 1 total')
  context={assignments:[bole,other]}
  await click('Open workspace task')
  await see('This task is no longer available. Choose an authorized workspace.')
  assert.equal(await page.getByText('Record attempts',{exact:true}).count(),0)
  await choose('Workspace',bole.organization_id)
  await page.getByText(/saved scope is unavailable/).waitFor()
  assert.equal(await page.locator('.widget-grid section').count(),0)
  await click('Customize dashboard')
  await click('Reset to role defaults')
  await page.locator('.widget-grid').getByText('Assessment coverage').waitFor()
  assert.equal(await page.locator('.widget-grid').getByText('Assessment calendar').count(),0)
  assert.equal(await page.getByLabel('Landing page').inputValue(),'')
  console.log('Dashboard layout, landing, scope revocation and reset passed')
  console.log('Notice history, filtering, read status and revoked task link passed')
  await choose('Workspace',other.organization_id)
  await see('No assessment actions assigned in this scope.')
  assert.equal(await page.getByText('Record attempts').count(),0)
  await page.evaluate(()=>{
    Object.defineProperty(window,'Notification',{configurable:true,value:{
      permission:'default',requestPermission:async()=> 'denied'
    }})
  })
  await click('Notifications')
  assert(await page.getByLabel('Security and administrative notices').isDisabled())
  await page.getByLabel('Assessment reminders').check()
  await page.getByLabel('Email summary').selectOption('Daily')
  await see('Daily summary preview · Assessment reminders. Essential notices stay separate.')
  await click('Allow browser notifications')
  await see('Push blocked. Change browser permissions to opt in.')
  assert(await page.getByLabel('Assessment reminders').isChecked())
  await page.getByLabel('Email summary').selectOption('Weekly')
  await click('Assessments')
  await page.evaluate(()=>{
    window.Notification.requestPermission=async()=>{ window.Notification.permission='granted';return 'granted' }
  })
  await click('Notifications')
  assert.equal(await page.getByLabel('Email summary').inputValue(),'Weekly')
  await see('Weekly summary preview · Assessment reminders. Essential notices stay separate.')
  await click('Allow browser notifications')
  await click('Turn off push preference')
  assert(await page.getByLabel('Security and administrative notices').isChecked())
  await click('Assessments')
  console.log('Notification choices, mandatory notices, denied and allowed browser permission passed')
  await click('Organization setup')
  await page.getByLabel('Default branch').fill('Bole')
  await page.getByLabel('Default site').fill('Main pitch')
  await click('Confirm location')
  await click('Finish later')
  await page.reload()
  await choose('Workspace',other.organization_id)
  await click('Organization setup')
  await page.getByLabel('Default branch').waitFor()
  assert.equal(await page.getByLabel('Default branch').inputValue(),'Bole')
  assert.equal(await page.getByLabel('Default site').inputValue(),'Main pitch')
  assert.equal(await page.locator('.sport-list input:disabled').count(),6)
  await page.getByLabel('Football').check()
  assert.equal(await page.getByLabel('Setup progress').getAttribute('value'),'2')
  await click('Return to workspace')
  console.log('Resumed location, Football and six locked sports passed')
  await click('Remind me later')
  await page.reload()
  await choose('Workspace',other.organization_id)
  assert.equal(await page.getByText('Set up now').count(),0)
  await page.evaluate(()=>localStorage.clear())
  await page.reload()
  await choose('Workspace',other.organization_id)
  await click('Do not remind me again')
  await click('Set up authenticator')
  await click('Cancel setup')
  await see('No assessment actions assigned in this scope.')
  assert.equal(await page.getByText('Set up now').count(),0)
  context={assignments:[]}
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await see('Connect to your organization')
  assert.equal(await page.locator('.switchers select').count(),0)
  const acceptCode=async ()=>{
    await page.getByLabel('Invitation code').fill(accept.request.secret)
    await click('Accept invitation')
  }
  await click('Join workspace')
  await acceptCode()
  await page.getByText(/Invitation unavailable/).waitFor()
  assert.equal(await page.getByLabel('Invitation code').inputValue(),'')
  acceptance='lost'
  await acceptCode()
  await page.getByText(/Acceptance was not confirmed/).waitFor()
  await click('Record attempts')
  assert.equal(attempts,2)
  await click('Join workspace')
  acceptance='success'
  await acceptCode()
  await page.getByText(/Invitation accepted/).waitFor()
  acceptance='denied'
  await click('Join workspace')
  await acceptCode()
  await page.getByText(/Invitation unavailable/).waitFor()
  assert.equal(await page.getByText('Invitations',{exact:true}).count(),0)
  context={assignments:[{...yeka,role:'organization_administrator',actions:['entry','manage_invitations']}]}
  await page.reload()
  await click('Invitations')
  await see('No invitations in this scope.')
  await page.getByLabel('Recipient email').fill(issue.request.email)
  await page.getByLabel('entry',{exact:true}).check()
  assert.equal(await page.getByLabel('finalize',{exact:true}).count(),0)
  await click('Issue invitation')
  await see('Status: pending · Delivery: failed')
  await see('Status: expired · Delivery: cancelled')
  assert.equal(await page.getByText('hidden@example.invalid').count(),0)
  await click('Resend')
  await see('Status: pending · Delivery: queued')
  await click('Revoke')
  await see('Status: revoked · Delivery: cancelled')
  assert.equal(await page.getByRole('button',{name:'Resend'}).count(),0)
  assert(!(await page.content()).includes(accept.request.secret))
  await click('Staff assignments')
  await page.getByLabel('Staff name').waitFor()
  assert(await page.getByLabel('Branch',{exact:true}).isDisabled())
  assert(await page.getByLabel('Finalize results',{exact:true}).isDisabled())
  assert.equal(await page.getByLabel('Role template').locator('option').count(),4)
  context={assignments:[{...yeka,branch_id:null,role:'organization_administrator',actions:['entry','register_athletes','manage_invitations']}]}
  await page.reload()
  await click('Staff assignments')
  const addUnit=async (unit,value)=>{
    await page.getByLabel('New '+unit).fill(value)
    await click('Add '+unit)
  }
  await addUnit('branch','Bole')
  await addUnit('site','Pitch A')
  await addUnit('team','U16')
  await page.getByLabel('Staff name').fill('Coach A')
  await page.getByLabel('Register athletes').check()
  await click('Save assignment')
  await click('New assignment')
  await page.getByLabel('Staff name').fill('Coach B')
  await addUnit('branch','Yeka')
  await addUnit('site','Pitch B')
  assert(!(await page.getByLabel('Register athletes').isChecked()))
  await click('Save assignment')
  await click('Coach A · Bole')
  assert(await page.getByLabel('Register athletes').isChecked())
  assert.equal(await page.getByLabel('Team',{exact:true}).inputValue(),'U16')
  await click('Reset permissions')
  assert(!(await page.getByLabel('Register athletes').isChecked()))
  await click('Revoke assignment')
  await see('Assignment revoked.')
  await click('Coach B · Yeka')
  assert.equal(await page.getByLabel('Site',{exact:true}).inputValue(),'Pitch B')
  console.log('Assignment scope, role defaults, isolation and revocation passed')
  console.log('Invitation fixtures, wrong account, replay, uncertain acceptance, retry, filtering and revoke passed')
  await click('Athletes')
  await page.getByLabel('AMS number or QR code (optional)').fill('AMS-9999-0000')
  await click('Check existing identity')
  await see('No matching identity found for that code.')
  await page.getByLabel('AMS number or QR code (optional)').fill('AMS-2026-0101')
  await click('Check existing identity')
  await page.getByText(/Confirmed AMS identity:/).waitFor()
  await page.getByLabel('AMS number or QR code (optional)').fill('')
  await page.getByLabel('Given name').fill('Dawit')
  await page.getByLabel("Father's name",{exact:true}).fill('Bekele')
  await page.getByLabel("Grandfather's name").fill('Tadesse')
  await page.getByLabel('Date of birth · Gregorian').fill('2012-04-15')
  await click('Check existing identity')
  await page.getByText(/Possible duplicate identity detected/).waitFor()
  await click('Photo declined')
  assert.equal(await page.getByLabel('Profile photo filename').count(),0)
  await click('Continue provisionally')
  await see('Provisional · Pending review')
  await page.getByText(/Neutral avatar · Photo exception/).waitFor()
  await page.getByText(/Official results are unavailable while identity verification is pending/).waitFor()
  await click('Record provisional attempt')
  await page.getByText(/Attempts preserved: 1 .*Pending/).waitFor()
  await click('Confirm merge')
  await page.getByText(/Attempts preserved: 1 .*Official/).waitFor()
  await page.getByText('Identity merged without losing provisional attempts.').waitFor()
  await click('Photo permitted')
  await page.getByLabel('Given name').fill('Abebe')
  await page.getByLabel("Father's name",{exact:true}).fill('Tilahun')
  await page.getByLabel("Grandfather's name").fill('Kebede')
  await page.getByLabel('Date of birth · Gregorian').fill('2013-06-12')
  await page.getByLabel('Profile photo filename').fill('abebe.jpg')
  await click('Create athlete enrolment')
  await see('Abebe Tilahun Kebede')
  await click('Escalate dispute')
  await page.getByLabel('Escalation reason').fill('Conflicting birth year in district record')
  await click('Submit escalation')
  await page.getByText(/Disputed · Awaiting System Administrator review/).waitFor()
  await click('Consent & Photo')
  assert.equal(await page.getByRole('button',{name:'Adult self-consent'}).count(),0)
  await page.getByLabel('Guardian or decision maker').fill('Tilahun Kebede')
  await page.getByLabel('Identification photo').check()
  await page.getByLabel('Optional media use').check()
  await click('Save consent decision')
  await see('Consent recorded by purpose in this tab.')
  await click('Withdraw Optional media use')
  await page.getByText(/Purpose withdrawn. Remaining granted purposes stay active./).waitFor()
  await page.getByLabel('Proposed replacement photo').fill('abebe-2026.jpg')
  await click('Request photo replacement')
  await page.getByText(/Pending identity confirmation/).waitFor()
  await click('Confirm photo replacement')
  await see('Photo replacement confirmed.')
  await click('Withdraw Identification photo')
  await page.getByText(/Identification photo permission is withdrawn. Upload control is hidden./).waitFor()
  assert.equal(await page.getByLabel('Proposed replacement photo').count(),0)
  await click('Transfers')
  await click('Start transfer request')
  await page.getByText(/Pending request grants no preview of private results/).waitFor()
  assert(!(await page.getByLabel('Share development priorities (optional)').isChecked()))
  await click('Simulate 24h')
  await page.getByText(/24h reminder sent/).waitFor()
  await click('Simulate 48h')
  await page.getByText(/48h reminder sent/).waitFor()
  await click('Approve transfer')
  await page.getByText(/2026-01-18/).waitFor()
  await page.getByText(/Incompatible method kept separate/).waitFor()
  assert.equal(await page.getByText(/2026-04-12/).count(),0)
  await see('Archived athletes')
  await click('Start transfer request')
  await click('Escalate 72h')
  await page.getByText(/Escalated · Awaiting System Administrator review/).waitFor()
  await click('Import roster')
  await click('Import 1 ready row(s)')
  await page.getByText(/Imported 1 ready row/).waitFor()
  await page.getByLabel("Fix Row 4 grandfather's name").fill('Tesfaye')
  await page.getByLabel('Fix Row 5 birth date').fill('2012-08-19')
  await click('Import 2 ready row(s)')
  await page.getByText(/Imported 2 ready row/).waitFor()
  await click('Registration & Roster')
  await see('Samuel Tadesse Girma')
  await see('Meron Kebede Tesfaye')
  await see('Yonas Alemu Desta')
  console.log('Stage 4.1-4.5 registration, review, consent, transfers, P83 history and guided roster import passed')
  context={assignments:[]}
  required=true
  platform=fixtures.get_platform_context
  await page.reload()
  await click('Show QR code')
  assert.equal(await page.locator('aside').count(),0)
  await page.getByLabel('Authenticator code').fill('123456')
  await click('Verify identity')
  await page.getByRole('heading',{name:'Platform workspace'}).waitFor()
  assert.equal(await page.getByRole('button',{name:'Organizations'}).count(),0)
  platform={roles:[{role:'system_administrator',programme_id:null}]}
  await page.reload()
  await click('Organizations')
  await click('Approve application')
  await see('Main branch · Main site · Administrator invitation prepared')
  await click('New organization')
  await profile('Second Gym')
  await click('Create and prepare invitation')
  await see('Organizations (2)')
  assert.equal(await page.locator('article').count(),2)
  await click('New organization')
  await profile('Second Gym')
  await click('Create and prepare invitation')
  await page.getByRole('alert').waitFor()
  await click('Cancel')
  await see('Organizations (2)')
  await click('Identity resolution')
  await page.getByText(/Abebe Tilahun Kebede/).waitFor()
  await click('Resolve as distinct')
  await see('Resolved · Distinct')
  console.log('Public application, restricted approval, direct creation, duplicate prevention and identity escalation resolution passed')
  await click('Sign out everywhere')
  verified=false
  await signIn('synthetic')
  await page.getByLabel('Authenticator code').fill('123456')
  assert.equal(await page.locator('aside').count(),0)
  await click('Verify identity')
  await page.getByRole('heading',{name:'Platform workspace'}).waitFor()
  await click('Sign out everywhere')
  await see('Staff sign-in')
  user.id=crypto.randomUUID()
  user.factors=[]
  required=false
  verified=false
  platform={roles:[]}
  console.log('Scope switching, revocation, reminders, enrollment and platform MFA passed')
  await page.clock.install()
  expired=true
  await signIn('synthetic')
  await see('Connect to your organization')
  await click('Notifications')
  assert.equal(await page.getByLabel('Email summary').inputValue(),'Off')
  await page.clock.fastForward(601000)
  await see('Staff sign-in')
  assert.equal(await page.locator('aside').count(),0)
  console.log('Configuration, login failure, email OTP, logout retry and expiry passed')
} finally { await browser.close() }
