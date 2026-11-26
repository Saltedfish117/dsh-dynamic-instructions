// 会话动态指令的持久化与派生。
//
// 存放位置与工作区无关：$DSH_HOME/storages/dsh-dynamic-instructions/store.json。
// 数据形状（StoreV1）：
//   {
//     version: 1,
//     nodes: [ { kind: 'folder', folder: { id, title, enabled, order, children: Directive[] } }
//            | { kind: 'directive', directive: Directive } ],
//     sessionChoices: Record<sessionId, string[]>,   // 该会话显式选中的指令 id
//     lastChoice?: { sessionId, ids },               // 上一次套用的组合，供「使用上一次选项」
//     updatedAt: string
//   }
//
// 派生规则：
//   某条指令的实际生效 = 自身 enabled 且（若在目录里）目录 enabled 且会话选择包含它。
//   没有会话选择时用全局默认：所有满足 enabled 条件的指令。

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** 包名，同时用作 storages 下的子目录名。 */
export const PACKAGE_NAME = 'dsh-dynamic-instructions'

/** 字段长度上限，与界面提示保持一致。 */
export const LIMITS = {
  title: 40,
  folderTitle: 20,
  content: 4000,
  total: 12000,
  directivesPerSession: 20,
}

/** 最多保留的会话选择条数，超出后淘汰最早写入的。 */
const MAX_SESSION_CHOICES = 50

function homeDir() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
}

/** store.json 的绝对路径。 */
export function statePath() {
  return path.join(homeDir(), 'storages', PACKAGE_NAME, 'store.json')
}

function emptyStore() {
  return {
    version: 1,
    nodes: [],
    sessionChoices: {},
    lastChoice: null,
    updatedAt: new Date().toISOString(),
  }
}

let cache = { path: '', mtimeMs: -1, store: emptyStore(), error: null }

/** 本地唯一 id：时间戳 + 随机后缀。 */
export function newId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
}

function normalizeDirective(raw) {
  if (!raw || typeof raw !== 'object') return null
  const title = String(raw.title ?? '').trim().slice(0, LIMITS.title)
  const content = String(raw.content ?? '').trim().slice(0, LIMITS.content)
  if (!title || !content) return null
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : newId(),
    title,
    content,
    enabled: raw.enabled !== false,
  }
}

function normalizeFolder(raw) {
  if (!raw || typeof raw !== 'object') return null
  const title = String(raw.title ?? '').trim().slice(0, LIMITS.folderTitle)
  if (!title) return null
  const children = []
  if (Array.isArray(raw.children)) {
    for (const item of raw.children) {
      const child = normalizeDirective(item)
      if (child) children.push(child)
    }
  }
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : newId(),
    title,
    enabled: raw.enabled !== false,
    order: Number.isFinite(raw.order) ? Number(raw.order) : children.length,
    children,
  }
}

function normalizeNode(raw) {
  if (!raw || typeof raw !== 'object') return null
  if (raw.kind === 'folder' && raw.folder) {
    const folder = normalizeFolder(raw.folder)
    return folder ? { kind: 'folder', folder } : null
  }
  if (raw.directive) {
    const directive = normalizeDirective(raw.directive)
    return directive ? { kind: 'directive', directive } : null
  }
  return null
}

function normalizeStore(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const nodes = []
  if (Array.isArray(source.nodes)) {
    for (const item of source.nodes) {
      const node = normalizeNode(item)
      if (node) nodes.push(node)
    }
  }
  nodes.sort((a, b) => (a.folder?.order ?? a.directive?.order ?? 0) - (b.folder?.order ?? b.directive?.order ?? 0))

  const known = new Set(collectDirectiveIds(nodes))
  const sessionChoices = {}
  if (source.sessionChoices && typeof source.sessionChoices === 'object') {
    for (const [sessionId, ids] of Object.entries(source.sessionChoices)) {
      if (!Array.isArray(ids)) continue
      sessionChoices[sessionId] = [...new Set(ids.filter((id) => typeof id === 'string' && known.has(id)))]
    }
  }

  let lastChoice = null
  if (source.lastChoice && Array.isArray(source.lastChoice.ids)) {
    const ids = [...new Set(source.lastChoice.ids.filter((id) => typeof id === 'string' && known.has(id)))]
    lastChoice = { sessionId: String(source.lastChoice.sessionId ?? ''), ids }
  }

  return {
    version: 1,
    nodes,
    sessionChoices,
    lastChoice,
    updatedAt: typeof source.updatedAt === 'string' ? source.updatedAt : new Date().toISOString(),
  }
}

/** 展平所有指令，附带所属目录（没有则为 null）。 */
export function directiveEntries(store) {
  const entries = []
  for (const node of store.nodes) {
    if (node.kind === 'folder') {
      for (const directive of node.folder.children) {
        entries.push({ directive, folder: node.folder })
      }
    } else {
      entries.push({ directive: node.directive, folder: null })
    }
  }
  return entries
}

function collectDirectiveIds(nodes) {
  const ids = []
  for (const node of nodes) {
    if (node.kind === 'folder') {
      for (const child of node.folder.children) ids.push(child.id)
    } else {
      ids.push(node.directive.id)
    }
  }
  return ids
}

/** 读取存储（带 mtime 缓存与坏文件容错）。 */
export function readState() {
  const file = statePath()
  let stat
  try {
    stat = fs.statSync(file)
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      cache = { path: file, mtimeMs: -1, store: emptyStore(), error: null }
      return { store: cache.store, error: null }
    }
    throw error
  }
  if (cache.path === file && cache.mtimeMs === stat.mtimeMs) {
    return { store: cache.store, error: cache.error }
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    cache = { path: file, mtimeMs: stat.mtimeMs, store: normalizeStore(parsed), error: null }
  } catch (error) {
    cache = {
      ...cache,
      path: file,
      mtimeMs: stat.mtimeMs,
      error: `配置文件解析失败：${error instanceof Error ? error.message : String(error)}`,
    }
  }
  return { store: cache.store, error: cache.error }
}

/** 原子写入。 */
export function writeState(store) {
  const file = statePath()
  const next = normalizeStore({ ...store, updatedAt: new Date().toISOString() })
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, file)
  const stat = fs.statSync(file)
  cache = { path: file, mtimeMs: stat.mtimeMs, store: next, error: null }
  return next
}

/** 读出、修改、写回。 */
export function updateState(mutator) {
  const { store } = readState()
  const draft = structuredClone(store)
  const next = mutator(draft) || draft
  return writeState(next)
}

/** 单条指令自身的启用条件（不含会话选择）。 */
function isEnabled(entry) {
  return entry.directive.enabled && (!entry.folder || entry.folder.enabled)
}

/** 全局默认生效集合。 */
export function defaultIds(store) {
  return directiveEntries(store).filter(isEnabled).map((entry) => entry.directive.id)
}

/**
 * 某会话的实际生效指令 id（按展示顺序）。
 * 有会话选择时以选择为准，但仍要求指令与目录处于启用状态。
 */
export function effectiveIds(store, sessionId) {
  const entries = directiveEntries(store)
  const chosen = sessionId ? store.sessionChoices[sessionId] : undefined
  if (Array.isArray(chosen)) {
    const allow = new Set(chosen)
    return entries.filter((entry) => allow.has(entry.directive.id) && isEnabled(entry)).map((entry) => entry.directive.id)
  }
  return entries.filter(isEnabled).map((entry) => entry.directive.id)
}

/** 保存整份节点列表（新增、编辑、删除、排序都走这里）。 */
export function saveNodes(nodes) {
  return updateState((store) => {
    const normalized = []
    for (const node of nodes) {
      const item = normalizeNode(node)
      if (item) normalized.push(item)
    }
    store.nodes = normalized
    return store
  })
}

/** 记录某会话的选中集合，同时记为「上一次选项」。 */
export function setSessionChoice(sessionId, ids) {
  return updateState((store) => {
    const known = new Set(directiveEntries(store).map((entry) => entry.directive.id))
    const chosen = [...new Set((Array.isArray(ids) ? ids : []).filter((id) => known.has(id)))].slice(0, LIMITS.directivesPerSession)
    delete store.sessionChoices[sessionId]
    store.sessionChoices[sessionId] = chosen
    const keys = Object.keys(store.sessionChoices)
    for (const stale of keys.slice(0, Math.max(0, keys.length - MAX_SESSION_CHOICES))) {
      delete store.sessionChoices[stale]
    }
    store.lastChoice = { sessionId, ids: chosen }
    return store
  })
}

/** 「使用上一次选项」：把上次的集合适用到当前会话。没有可套用的则返回 null。 */
export function applyLastChoice(sessionId) {
  let applied = null
  updateState((store) => {
    const last = store.lastChoice
    if (!last || !Array.isArray(last.ids) || !last.ids.length) return store
    const known = new Set(directiveEntries(store).map((entry) => entry.directive.id))
    const ids = last.ids.filter((id) => known.has(id))
    if (!ids.length) return store
    store.sessionChoices[sessionId] = ids
    store.lastChoice = { sessionId, ids }
    applied = ids
    return store
  })
  return applied
}

/**
 * 生成注入文本；没有生效指令时返回空字符串。
 */
export function renderInstructions(sessionId) {
  const { store } = readState()
  const chosen = new Set(effectiveIds(store, sessionId))
  if (!chosen.size) return ''
  const picked = directiveEntries(store).filter((entry) => chosen.has(entry.directive.id))
  const blocks = picked.map((entry) => `### ${entry.directive.title}\n${entry.directive.content.trim()}`)
  let body = blocks.join('\n\n')
  if (body.length > LIMITS.total) {
    body = `${body.slice(0, LIMITS.total)}\n\n（动态指令超过长度上限，后续内容已截断。）`
  }
  return [
    '## 本会话动态指令',
    '',
    '以下指令只对当前会话生效，与用户当前消息冲突时以用户消息为准。',
    '',
    body,
  ].join('\n')
}
