import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'

const USER_ID = '10000000-0000-4000-8000-000000000001'
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

function makeSession() {
  const exp = Math.floor(Date.now() / 1000) + 86400
  const user = {
    id: USER_ID,
    email: 'admin@corefit.local',
    aud: 'authenticated',
    role: 'authenticated',
    factors: [{ id: 'preview-totp', status: 'verified', factor_type: 'totp' }]
  }
  const access_token = [
    encode({ alg: 'HS256', typ: 'JWT' }),
    encode({ sub: user.id, aal: 'aal2', exp }),
    encode('local-preview')
  ].join('.')
  return {
    user,
    access_token,
    refresh_token: 'local-preview-refresh',
    expires_in: 86400,
    expires_at: exp,
    token_type: 'bearer'
  }
}

function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise(resolveBody => {
    const chunks: Buffer[] = []
    req.on('data', chunk => chunks.push(Buffer.from(chunk)))
    req.on('end', () => {
      try {
        resolveBody(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))
      } catch {
        resolveBody({})
      }
    })
  })
}

function sendJson(res: ServerResponse, data: unknown, status = 200) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify(data))
}

export function devPreview(): Plugin {
  let active = false
  return {
    name: 'local-dev-preview',
    config(_, env) {
      active = env.command === 'serve' && env.mode === 'preview-local'
      if (!active) return
      return {
        define: {
          'import.meta.env.VITE_SUPABASE_URL': 'window.location.origin',
          'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': JSON.stringify('sb_publishable_local_preview')
        },
        resolve: {
          alias: { './notice-source': resolve(__dirname, 'tests/notice-fixture.ts') }
        }
      }
    },
    transformIndexHtml(html) {
      if (!active) return html
      const session = JSON.stringify(makeSession())
      const seed = `<script>(function(){var k='ams:'+location.origin;if(!sessionStorage.getItem(k)){sessionStorage.setItem(k,${JSON.stringify(session)});}})();</script>`
      return html.replace('</head>', seed + '</head>')
    },
    configureServer(server) {
      if (!active) return
      const fixtures = JSON.parse(readFileSync(resolve(__dirname, '../contracts/staff-access.json'), 'utf8'))
      const baseAssignment = fixtures.get_workspace_context.assignments[0]
      const assignments = [
        {
          ...baseAssignment,
          assignment_id: '00000000-0000-4000-8000-000000000010',
          branch_id: null,
          site_id: null,
          team_id: null,
          role: 'organization_administrator',
          actions: ['entry', 'finalize', 'register_athletes', 'manage_invitations']
        },
        {
          ...baseAssignment,
          assignment_id: '00000000-0000-4000-8000-000000000011',
          branch_id: '00000000-0000-4000-8000-000000000020',
          role: 'head_coach',
          actions: ['entry', 'finalize']
        },
        baseAssignment
      ]
      const platform = { roles: [{ role: 'system_administrator', programme_id: null }] }
      let invitations: Array<Record<string, unknown>> = [...fixtures['staff-invitations'][1].response.invitations]

      server.middlewares.use(async (req, res, next) => {
        const pathname = (req.url || '').split('?')[0]
        if (!pathname.startsWith('/auth/v1/') && !pathname.startsWith('/rest/v1/rpc/') && !pathname.startsWith('/functions/v1/')) {
          return next()
        }
        if (pathname === '/auth/v1/user') return sendJson(res, makeSession().user)
        if (pathname === '/auth/v1/token' || pathname === '/auth/v1/verify') return sendJson(res, makeSession())
        if (pathname === '/auth/v1/otp' || pathname === '/auth/v1/logout') return sendJson(res, {})
        if (pathname === '/rest/v1/rpc/get_workspace_context') return sendJson(res, { assignments })
        if (pathname === '/rest/v1/rpc/get_platform_context') return sendJson(res, platform)
        if (pathname === '/functions/v1/staff-invitations') {
          const body = await readJson(req)
          const op = body.operation
          if (op === 'list') return sendJson(res, { invitations })
          if (op === 'issue') {
            const created = {
              organization_id: body.organization_id,
              branch_id: body.branch_id ?? null,
              site_id: body.site_id ?? null,
              team_id: body.team_id ?? null,
              role: body.role,
              actions: body.actions,
              email: body.email,
              invitation_id: crypto.randomUUID(),
              state: 'pending',
              delivery_status: 'queued',
              expires_at: new Date(Date.now() + 7 * 86400 * 1000).toISOString()
            }
            invitations = [created, ...invitations]
            return sendJson(res, created)
          }
          if (op === 'resend') {
            const found = invitations.find(i => i.invitation_id === body.invitation_id)
            if (!found) return sendJson({ message: 'not_found' }, 404)
            const fresh = { ...found, invitation_id: crypto.randomUUID(), state: 'pending', delivery_status: 'queued' }
            invitations = [fresh, ...invitations.map(i => i.invitation_id === body.invitation_id ? { ...i, state: 'superseded' } : i)]
            return sendJson(res, fresh)
          }
          if (op === 'revoke') {
            const found = invitations.find(i => i.invitation_id === body.invitation_id)
            if (!found) return sendJson({ message: 'not_found' }, 404)
            const updated = { ...found, state: 'revoked', delivery_status: 'cancelled' }
            invitations = invitations.map(i => i.invitation_id === body.invitation_id ? updated : i)
            return sendJson(res, updated)
          }
          if (op === 'accept') return sendJson(res, { accepted: true })
          return sendJson(res, { message: 'unsupported' }, 400)
        }
        return next()
      })
    }
  }
}
