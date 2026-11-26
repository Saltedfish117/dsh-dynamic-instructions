// bundle 的 Host 半：给插件页与会话面板提供读写接口。
//
// 界面用同源 fetch 访问 /api/dynamic-instructions/*；路由声明 auth: 'required'，
// 由 webServer 先完成 peer 鉴权。数据落在 lib/store.js 描述的 JSON 文件里。

import {
  applyLastChoice,
  defaultIds,
  effectiveIds,
  readState,
  saveNodes,
  setSessionChoice,
  statePath,
} from './store.js'

const ROUTE = '/api/dynamic-instructions'

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(payload))
}

async function readJsonBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  if (!chunks.length) return {}
  const text = Buffer.concat(chunks).toString('utf8')
  return text.trim() ? JSON.parse(text) : {}
}

/**
 * 拼出界面需要的快照。
 * @param sessionId 会话 id；缺省时只返回全局信息（插件页使用）。
 */
function snapshot(sessionId) {
  const { store, error } = readState()
  const fallback = defaultIds(store)
  const selected = effectiveIds(store, sessionId)
  const last = store.lastChoice
  return {
    nodes: store.nodes,
    selectedIds: selected,
    defaultIds: fallback,
    hasSessionChoice: Boolean(sessionId && Array.isArray(store.sessionChoices[sessionId])),
    lastChoice: last ? { sessionId: last.sessionId, count: last.ids.length } : null,
    error,
  }
}

export function apply(ctx) {
  // webServer 是可选服务：没有它时本插件保持不激活，不影响注入插件。
  ctx.inject(['webServer'], (ctx) => {
    const handler = async (req, res) => {
      const url = new URL(req.url, 'http://localhost')
      const action = url.pathname.slice(ROUTE.length).replace(/^\/+/, '')

      try {
        if (req.method === 'GET' && action === 'state') {
          const sessionId = url.searchParams.get('sessionId') || undefined
          sendJson(res, 200, { ok: true, ...snapshot(sessionId) })
          return
        }

        if (req.method === 'POST' && action === 'nodes') {
          const body = await readJsonBody(req)
          const sessionId = typeof body.sessionId === 'string' ? body.sessionId : undefined
          saveNodes(Array.isArray(body.nodes) ? body.nodes : [])
          sendJson(res, 200, { ok: true, ...snapshot(sessionId) })
          return
        }

        if (req.method === 'POST' && action === 'choice') {
          const body = await readJsonBody(req)
          if (typeof body.sessionId !== 'string' || !body.sessionId) {
            sendJson(res, 400, { ok: false, error: '缺少 sessionId' })
            return
          }
          setSessionChoice(body.sessionId, Array.isArray(body.ids) ? body.ids : [])
          sendJson(res, 200, { ok: true, ...snapshot(body.sessionId) })
          return
        }

        if (req.method === 'POST' && action === 'use-last') {
          const body = await readJsonBody(req)
          if (typeof body.sessionId !== 'string' || !body.sessionId) {
            sendJson(res, 400, { ok: false, error: '缺少 sessionId' })
            return
          }
          const applied = applyLastChoice(body.sessionId)
          sendJson(res, 200, { ok: true, applied: applied ?? [], ...snapshot(body.sessionId) })
          return
        }

        if (req.method === 'GET' && action === 'path') {
          sendJson(res, 200, { ok: true, path: statePath() })
          return
        }

        sendJson(res, 404, { ok: false, error: '未知接口' })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
      }
    }

    ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: ROUTE, auth: 'required', handler }))
  })
}
