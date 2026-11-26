// 会话动态指令的界面半。
//
// 两块：
//   插件页（plugins.bundle.config）—— 指令与目录的配置区
//   会话工具行（conversation.input.right）+ 面板（conversation.input.overlay）
//
// 数据读写都走 Host 的 /api/dynamic-instructions/*。

window.__ModuleLoader__.load({
  id: 'dsh-dynamic-instructions',
  factory(require) {
    const React = require('react')
    // fixed 浮层（会话面板、确认弹层）必须挂到 body：composer 里有定位祖先，
    // 直接 fixed 会相对那个祖先定位，跑出视口。
    let createPortal = null
    try {
      const ReactDOM = require('react-dom')
      if (ReactDOM && typeof ReactDOM.createPortal === 'function') createPortal = ReactDOM.createPortal
    } catch {
      createPortal = null
    }
    const h = React.createElement
    const API = '/api/dynamic-instructions'
    const pluginChannel = createChannel()
    const sessionChannel = createChannel()

    // ------------------------------------------------------------------
    // 数据通道
    // ------------------------------------------------------------------

    function createChannel() {
      return { data: null, error: null, listeners: new Set(), started: false, sessionId: null }
    }

    function emit(channel) {
      channel.listeners.forEach((listener) => listener())
    }

    async function refresh(channel, sessionId) {
      try {
        const query = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : ''
        const response = await fetch(`${API}/state${query}`, { headers: { accept: 'application/json' } })
        const payload = await response.json()
        if (!response.ok || payload.ok === false) throw new Error(payload.error || `HTTP ${response.status}`)
        channel.data = payload
        channel.error = payload.error || null
      } catch (error) {
        channel.error = error instanceof Error ? error.message : String(error)
      }
      channel.sessionId = sessionId ?? null
      emit(channel)
    }

    async function post(channel, sessionId, action, body) {
      const response = await fetch(`${API}/${action}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId, ...body }),
      })
      const payload = await response.json()
      if (!response.ok || payload.ok === false) throw new Error(payload.error || `HTTP ${response.status}`)
      channel.data = payload
      channel.error = payload.error || null
      channel.sessionId = sessionId ?? null
      emit(channel)
      return payload
    }

    function useChannel(channel, sessionId) {
      const [, force] = React.useState(0)
      React.useEffect(() => {
        const listener = () => force((n) => n + 1)
        channel.listeners.add(listener)
        const changed = channel.sessionId !== (sessionId ?? null)
        if (!channel.started || changed) {
          channel.started = true
          refresh(channel, sessionId)
        }
        return () => {
          channel.listeners.delete(listener)
        }
      }, [sessionId])
      return channel
    }

    // ------------------------------------------------------------------
    // 会话面板开合
    // ------------------------------------------------------------------

    const overlay = { open: false, listeners: new Set() }
    /** 最近一次点击「动态指令」按钮时的位置，用来把面板贴着按钮上方展开。 */
    const anchorRect = { current: null }
    function setOverlayOpen(open) {
      if (overlay.open === open) return
      overlay.open = open
      overlay.listeners.forEach((listener) => listener())
    }
    function useOverlayOpen() {
      const [, force] = React.useState(0)
      React.useEffect(() => {
        const listener = () => force((n) => n + 1)
        overlay.listeners.add(listener)
        return () => {
          overlay.listeners.delete(listener)
        }
      }, [])
      return overlay.open
    }

    // ------------------------------------------------------------------
    // 基础控件
    // ------------------------------------------------------------------

    function Switch({ checked, disabled, onToggle, label }) {
      return h(
        'button',
        {
          type: 'button',
          role: 'switch',
          'aria-checked': checked ? 'true' : 'false',
          'aria-label': label,
          disabled: disabled || undefined,
          className: `sdi-switch${checked ? ' is-on' : ''}`,
          onClick: (event) => {
            event.stopPropagation()
            onToggle(!checked)
          },
        },
        h('span', { className: 'sdi-switch-knob' }),
      )
    }

    function Grip() {
      const dots = []
      for (let row = 0; row < 3; row += 1) {
        for (let column = 0; column < 2; column += 1) {
          dots.push(h('circle', { key: `${row}-${column}`, cx: 3 + column * 6, cy: 3 + row * 6, r: 1.4 }))
        }
      }
      return h('svg', { className: 'sdi-grip', viewBox: '0 0 12 18', width: 10, height: 15, 'aria-hidden': true }, dots)
    }

    function Trash({ onClick, label }) {
      return h(
        'button',
        { type: 'button', className: 'sdi-trash', title: label, 'aria-label': label, onClick },
        h(
          'svg',
          { viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': true },
          h('rect', { x: 2, y: 1.6, width: 12, height: 1.6, rx: 0.8, fill: 'currentColor' }),
          h('rect', { x: 6, y: 0.4, width: 4, height: 1.2, rx: 0.6, fill: 'currentColor' }),
          h('rect', { x: 3.6, y: 5, width: 8.8, height: 9, rx: 2, fill: 'none', stroke: 'currentColor', strokeWidth: 1.3 }),
        ),
      )
    }

    function previewOf(content) {
      const line = String(content || '').split('\n').find((item) => item.trim()) || ''
      return line.trim()
    }

    /** 确认弹层：挂到 body，避免被页面内的定位祖先带偏。 */
    function MaskPortal({ onClose, children }) {
      const ref = React.useRef(null)
      React.useEffect(() => moveToBody(ref.current, 'sdi-mask'), [])
      const node = h('div', { ref, className: 'sdi-mask', onClick: onClose }, children)
      return createPortal && typeof document !== 'undefined' ? createPortal(node, document.body) : node
    }

    /**
     * 把已渲染的节点挪到 body 下（createPortal 不可用时的兜底）。
     * 用注释占位记住原位置，卸载前挪回去，避免 React 找不到父节点。
     */
    function moveToBody(node, label) {
      if (!node || typeof document === 'undefined') return undefined
      if (node.parentNode === document.body) return undefined
      const placeholder = document.createComment(label)
      node.parentNode.insertBefore(placeholder, node)
      document.body.appendChild(node)
      return () => {
        if (placeholder.parentNode) {
          placeholder.parentNode.insertBefore(node, placeholder)
          placeholder.remove()
        }
      }
    }

    // ------------------------------------------------------------------
    // 插件页
    // ------------------------------------------------------------------

    function PluginPage(props) {
      const channel = useChannel(pluginChannel, null)
      const data = channel.data
      const nodes = data?.nodes || []
      const selected = new Set(data?.selectedIds || [])

      const [editing, setEditing] = React.useState(null) // { id, title, content }
      const [creating, setCreating] = React.useState(null) // 'directive' | 'folder' | null
      const [renaming, setRenaming] = React.useState(null) // { id, title }
      const [collapsed, setCollapsed] = React.useState({})
      const [menuOpen, setMenuOpen] = React.useState(false)
      const menuRef = React.useRef(null)
      const addButtonRef = React.useRef(null)

      // 点菜单外任意位置或按 Esc 关闭新增菜单。
      React.useEffect(() => {
        if (!menuOpen) return undefined
        const onPointerDown = (event) => {
          const target = event.target
          if (menuRef.current && menuRef.current.contains(target)) return
          if (addButtonRef.current && addButtonRef.current.contains(target)) return
          setMenuOpen(false)
        }
        const onKeyDown = (event) => {
          if (event.key === 'Escape') setMenuOpen(false)
        }
        document.addEventListener('mousedown', onPointerDown)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('mousedown', onPointerDown)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [menuOpen])
      const [confirm, setConfirm] = React.useState(null) // { kind, id, title, count }
      const [saving, setSaving] = React.useState(false)
      const [failure, setFailure] = React.useState(null)
      const [drag, setDrag] = React.useState(null) // { kind, id, folderId }
      const [dropHint, setDropHint] = React.useState(null) // { scope, index?, id? }

      if (props.view === 'summary') {
        if (!data) return h('span', { className: 'sdi-summary' }, '指令')
        const total = countDirectives(nodes)
        return h('span', { className: 'sdi-summary' }, `指令 ${total} 条 · ${selected.size} 条生效`)
      }

      const commit = async (nextNodes) => {
        setSaving(true)
        setFailure(null)
        try {
          await post(pluginChannel, null, 'nodes', { nodes: nextNodes })
          return true
        } catch (error) {
          setFailure(error instanceof Error ? error.message : String(error))
          return false
        } finally {
          setSaving(false)
        }
      }

      const toggleDirective = (folderId, id, enabled) =>
        commit(
          nodes.map((node) => {
            if (node.kind === 'folder' && node.folder.id === folderId) {
              return {
                kind: 'folder',
                folder: {
                  ...node.folder,
                  children: node.folder.children.map((child) => (child.id === id ? { ...child, enabled } : child)),
                },
              }
            }
            if (node.kind === 'directive' && node.directive.id === id) {
              return { kind: 'directive', directive: { ...node.directive, enabled } }
            }
            return node
          }),
        )

      const toggleFolder = (folderId, enabled) =>
        commit(
          nodes.map((node) =>
            node.kind === 'folder' && node.folder.id === folderId
              ? { kind: 'folder', folder: { ...node.folder, enabled } }
              : node,
          ),
        )

      // 把一条指令放到指定目录（folderId 为空表示顶层）：先从树上移除同 id，再插入目标末尾。
      const placeDirective = (list, directive, folderId) => {
        const stripped = []
        for (const node of list) {
          if (node.kind === 'folder') {
            stripped.push({
              kind: 'folder',
              folder: { ...node.folder, children: node.folder.children.filter((child) => child.id !== directive.id) },
            })
          } else if (node.directive.id !== directive.id) {
            stripped.push(node)
          }
        }
        if (!folderId) return [...stripped, { kind: 'directive', directive }]
        const exists = stripped.some((node) => node.kind === 'folder' && node.folder.id === folderId)
        // 目标目录可能刚被删掉：回退到顶层，避免这条指令凭空消失。
        if (!exists) return [...stripped, { kind: 'directive', directive }]
        return stripped.map((node) =>
          node.kind === 'folder' && node.folder.id === folderId
            ? { kind: 'folder', folder: { ...node.folder, children: [...node.folder.children, directive] } }
            : node,
        )
      }

      const saveDirective = async () => {
        if (!editing) return
        const title = editing.title.trim()
        const content = editing.content.trim()
        if (!title || !content) return
        const directive = { id: editing.id, title, content, enabled: editing.enabled !== false }
        const ok = await commit(placeDirective(nodes, directive, editing.folderId || null))
        if (ok) {
          setEditing(null)
          setCreating(null)
        }
      }

      const addDirective = async () => {
        setCreating('directive')
        setEditing({ id: `tmp-${Date.now()}`, folderId: null, title: '', content: '', enabled: true, isNew: true })
        setMenuOpen(false)
      }

      const addFolder = async () => {
        setCreating('folder')
        setRenaming({ id: `tmp-${Date.now()}`, title: '', isNew: true })
        setMenuOpen(false)
      }

      const renamingBusy = React.useRef(false)

      const commitFolderName = async () => {
        // Enter 与 blur 都会触发，用 ref 挡住重复提交。
        if (!renaming || renamingBusy.current) return
        renamingBusy.current = true
        try {
          const title = renaming.title.trim()
          if (!title) {
            setRenaming(null)
            setCreating(null)
            return
          }
          let nextNodes
          if (renaming.isNew) {
            nextNodes = [
              ...nodes,
              { kind: 'folder', folder: { id: renaming.id, title, enabled: true, order: nodes.length, children: [] } },
            ]
          } else {
            nextNodes = nodes.map((node) =>
              node.kind === 'folder' && node.folder.id === renaming.id
                ? { kind: 'folder', folder: { ...node.folder, title } }
                : node,
            )
          }
          if (await commit(nextNodes)) {
            setRenaming(null)
            setCreating(null)
          }
        } finally {
          renamingBusy.current = false
        }
      }

      const doDelete = async () => {
        if (!confirm) return
        let nextNodes
        if (confirm.kind === 'folder') {
          nextNodes = nodes.filter((node) => !(node.kind === 'folder' && node.folder.id === confirm.id))
        } else {
          nextNodes = nodes
            .filter((node) => !(node.kind === 'directive' && node.directive.id === confirm.id))
            .map((node) =>
              node.kind === 'folder'
                ? { kind: 'folder', folder: { ...node.folder, children: node.folder.children.filter((c) => c.id !== confirm.id) } }
                : node,
            )
        }
        const ok = await commit(nextNodes)
        if (ok) setConfirm(null)
      }

      const moveTopLevel = async (id, targetIndex) => {
        const from = nodes.findIndex((node) => nodeId(node) === id)
        if (from < 0) return
        const next = nodes.slice()
        const [item] = next.splice(from, 1)
        const index = from < targetIndex ? targetIndex - 1 : targetIndex
        next.splice(Math.max(0, Math.min(next.length, index)), 0, item)
        await commit(reindex(next))
      }

      const moveChild = async (folderId, id, targetIndex) => {
        const folderNode = nodes.find((node) => node.kind === 'folder' && node.folder.id === folderId)
        if (!folderNode) return
        const children = folderNode.folder.children.slice()
        const from = children.findIndex((child) => child.id === id)
        if (from < 0) return
        const [item] = children.splice(from, 1)
        const index = from < targetIndex ? targetIndex - 1 : targetIndex
        children.splice(Math.max(0, Math.min(children.length, index)), 0, item)
        await commit(nodes.map((node) => (node === folderNode ? { kind: 'folder', folder: { ...node.folder, children } } : node)))
      }

      /** 找一条指令及其所在目录（null 表示顶层）。 */
      const findDirective = (id) => {
        for (const node of nodes) {
          if (node.kind === 'folder') {
            const hit = node.folder.children.find((child) => child.id === id)
            if (hit) return { directive: hit, folderId: node.folder.id }
          } else if (node.directive.id === id) {
            return { directive: node.directive, folderId: null }
          }
        }
        return null
      }

      /** 从整棵树上摘掉一条指令，保留其余结构。 */
      const stripDirective = (id) => {
        const next = []
        for (const node of nodes) {
          if (node.kind === 'folder') {
            next.push({
              kind: 'folder',
              folder: { ...node.folder, children: node.folder.children.filter((child) => child.id !== id) },
            })
          } else if (node.directive.id !== id) {
            next.push(node)
          }
        }
        return next
      }

      /**
       * 把指令移到目标目录（null 表示顶层）的指定位置。
       * targetIndex 为空表示追加到末尾；跨层拖动与同层排序都走这里。
       */
      const moveDirectiveTo = async (id, targetFolderId, targetIndex) => {
        const found = findDirective(id)
        if (!found) return
        const fromTop = nodes.findIndex((node) => node.kind === 'directive' && node.directive.id === id)
        const list = stripDirective(id)

        if (!targetFolderId) {
          let index = targetIndex == null ? list.length : targetIndex
          if (fromTop >= 0 && fromTop < index) index -= 1
          index = Math.max(0, Math.min(list.length, index))
          list.splice(index, 0, { kind: 'directive', directive: found.directive })
          await commit(reindex(list))
          return
        }

        // 同目录内调整位置：先减去被移走的那一格。
        let index = targetIndex == null ? Infinity : targetIndex
        if (found.folderId === targetFolderId) {
          const source = nodes.find((node) => node.kind === 'folder' && node.folder.id === targetFolderId)
          const from = source ? source.folder.children.findIndex((child) => child.id === id) : -1
          if (from >= 0 && index !== Infinity && from < index) index -= 1
        }
        const next = list.map((node) => {
          if (node.kind !== 'folder' || node.folder.id !== targetFolderId) return node
          const children = node.folder.children.slice()
          const at = index === Infinity ? children.length : Math.max(0, Math.min(children.length, index))
          children.splice(at, 0, found.directive)
          return { kind: 'folder', folder: { ...node.folder, children } }
        })
        await commit(next)
      }

      const editorKeyDown = (event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          setEditing(null)
          setCreating(null)
        } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
          event.preventDefault()
          saveDirective()        }
      }

      const totals = countDirectives(nodes)

      const directiveRow = (directive, folder) => {
        const isEditing = editing && editing.id === directive.id
        const folderId = folder ? folder.id : null
        return h(
          'div',
          { key: directive.id, className: `sdi-row${folder ? ' is-child' : ''}${drag && drag.id === directive.id ? ' is-dragging' : ''}` },
          h(
            'span',
            {
              className: 'sdi-grip-wrap',
              draggable: true,
              tabIndex: 0,
              title: '拖动排序',
              onDragStart: (event) => {
                setDrag({ kind: 'directive', id: directive.id, folderId })
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData('text/plain', directive.id)
              },
              onDragEnd: () => {
                setDrag(null)
                setDropHint(null)
              },
              onClick: (event) => event.stopPropagation(),
            },
            h(Grip, null),
          ),
          h(
            'div',
            {
              className: 'sdi-row-main',
              onClick: () => {
                if (isEditing) {
                  setEditing(null)
                } else {
                  setEditing({ id: directive.id, folderId, title: directive.title, content: directive.content, enabled: directive.enabled, isNew: false })
                }
              },
            },
            isEditing
              ? h(
                  'div',
                  { className: 'sdi-editor', onClick: (event) => event.stopPropagation() },
                  h('input', {
                    className: 'sdi-input',
                    value: editing.title,
                    maxLength: 40,
                    placeholder: '标题',
                    autoFocus: true,
                    onChange: (event) => setEditing({ ...editing, title: event.target.value }),
                    onKeyDown: editorKeyDown,
                  }),
                  h(
                    'label',
                    { className: 'sdi-field' },
                    h('span', { className: 'sdi-field-label' }, '目录'),
                    h(
                      'select',
                      {
                        className: 'sdi-select',
                        value: editing.folderId || '',
                        onChange: (event) => setEditing({ ...editing, folderId: event.target.value || null }),
                      },
                      h('option', { value: '' }, '顶层'),
                      nodes
                        .filter((node) => node.kind === 'folder')
                        .map((node) =>
                          h('option', { key: node.folder.id, value: node.folder.id }, node.folder.title),
                        ),
                    ),
                  ),
                  h('textarea', {
                    className: 'sdi-textarea',
                    value: editing.content,
                    maxLength: 4000,
                    rows: 5,
                    placeholder: '内容',
                    onChange: (event) => setEditing({ ...editing, content: event.target.value }),
                    onKeyDown: editorKeyDown,
                  }),
                  h(
                    'div',
                    { className: 'sdi-editor-foot' },
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'sdi-link is-danger',
                        onClick: () => setConfirm({ kind: 'directive', id: directive.id, title: directive.title }),
                      },
                      '删除',
                    ),
                    h(
                      'div',
                      { className: 'sdi-editor-actions' },
                      h('button', { type: 'button', className: 'sdi-btn', onClick: () => setEditing(null) }, '取消'),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'sdi-btn is-primary',
                          disabled: saving || !editing.title.trim() || !editing.content.trim(),
                          onClick: saveDirective,
                        },
                        '保存',
                      ),
                    ),
                  ),
                )
              : h(
                  React.Fragment,
                  null,
                  h('div', { className: 'sdi-row-title' }, directive.title),
                  h('div', { className: 'sdi-row-preview' }, previewOf(directive.content)),
                ),
          ),
          h(Trash, {
            label: `删除 ${directive.title}`,
            onClick: (event) => {
              event.stopPropagation()
              setConfirm({ kind: 'directive', id: directive.id, title: directive.title })
            },
          }),
          h(Switch, {
            checked: directive.enabled,
            disabled: saving,
            label: `${directive.title} 启用`,
            onToggle: (next) => toggleDirective(folderId, directive.id, next),
          }),
        )
      }

      const rows = []
      nodes.forEach((node, index) => {
        if (node.kind === 'folder') {
          const folder = node.folder
          const isRenaming = renaming && renaming.id === folder.id
          const isCollapsed = collapsed[folder.id]
          rows.push(
            h(
              'div',
              {
                key: folder.id,
                className: `sdi-row is-folder${drag && drag.id === folder.id ? ' is-dragging' : ''}${dropHint && dropHint.scope === 'folder' && dropHint.id === folder.id ? ' is-drop' : ''}`,
                onDragOver: (event) => {
                  if (!drag) return
                  event.preventDefault()
                  setDropHint({ scope: 'folder', id: folder.id })
                },
                onDrop: (event) => {
                  if (!drag) return
                  event.preventDefault()
                  const d = drag
                  setDrag(null)
                  setDropHint(null)
                  if (d.kind === 'folder') {
                    if (d.id !== folder.id) moveTopLevel(d.id, index)
                  } else {
                    // 指令拖到目录行：放到这个目录末尾。
                    moveDirectiveTo(d.id, folder.id, null)
                  }
                },
              },
              h(
                'span',
                {
                  className: 'sdi-grip-wrap',
                  draggable: true,
                  tabIndex: 0,
                  title: '拖动排序',
                  onDragStart: (event) => {
                    setDrag({ kind: 'folder', id: folder.id, folderId: null })
                    event.dataTransfer.effectAllowed = 'move'
                    event.dataTransfer.setData('text/plain', folder.id)
                  },
                  onDragEnd: () => {
                    setDrag(null)
                    setDropHint(null)
                  },
                  onClick: (event) => event.stopPropagation(),
                },
                h(Grip, null),
              ),
              h(
                'span',
                {
                  className: `sdi-caret${isCollapsed ? '' : ' is-open'}`,
                  onClick: () => setCollapsed({ ...collapsed, [folder.id]: !isCollapsed }),
                },
                h('svg', { viewBox: '0 0 8 6', width: 8, height: 6, 'aria-hidden': true }, h('polygon', { points: '0,0 8,0 4,6', fill: 'currentColor' })),
              ),
              isRenaming
                ? h('input', {
                    className: 'sdi-input is-folder-name',
                    value: renaming.title,
                    maxLength: 20,
                    autoFocus: true,
                    placeholder: '目录名',
                    onClick: (event) => event.stopPropagation(),
                    onChange: (event) => setRenaming({ ...renaming, title: event.target.value }),
                    onKeyDown: (event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        commitFolderName()
                      } else if (event.key === 'Escape') {
                        event.preventDefault()
                        setRenaming(null)
                        setCreating(null)
                      }
                    },
                    onBlur: () => commitFolderName(),
                  })
                : h(
                    'span',
                    {
                      className: 'sdi-folder-name',
                      onClick: () => setRenaming({ id: folder.id, title: folder.title }),
                    },
                    folder.title,
                  ),
              h('span', { className: 'sdi-count' }, `${folder.children.length} 条`),
              h(Trash, {
                label: `删除目录 ${folder.title}`,
                onClick: (event) => {
                  event.stopPropagation()
                  setConfirm({ kind: 'folder', id: folder.id, title: folder.title, count: folder.children.length })
                },
              }),
              h(Switch, {
                checked: folder.enabled,
                disabled: saving,
                label: `${folder.title} 组启用`,
                onToggle: (next) => toggleFolder(folder.id, next),
              }),
            ),
          )
          if (creating === 'folder' && isRenaming) {
            // 新建目录时把输入框放回行内，不额外插行
          }
          if (!isCollapsed) {
            folder.children.forEach((child, childIndex) => {
              rows.push(
                h(
                  'div',
                  {
                    key: `${folder.id}-${child.id}`,
                    className: `sdi-child-wrap${dropHint && dropHint.scope === 'child' && dropHint.folderId === folder.id && dropHint.index === childIndex ? ' is-drop' : ''}`,
                  },
                  h(
                    'div',
                    {
                      className: 'sdi-child-drop',
                      onDragOver: (event) => {
                        if (!drag || drag.kind !== 'directive') return
                        event.preventDefault()
                        setDropHint({ scope: 'child', folderId: folder.id, index: childIndex })
                      },
                      onDrop: (event) => {
                        if (!drag || drag.kind !== 'directive') return
                        event.preventDefault()
                        const d = drag
                        setDrag(null)
                        setDropHint(null)
                        // 同目录内调整位置，或从顶层/别的目录拖进来。
                        moveDirectiveTo(d.id, folder.id, childIndex)
                      },
                    },
                    directiveRow(child, folder),
                  ),
                ),
              )
            })
            if (creating === 'directive' && editing && editing.folderId === folder.id) {
              rows.push(editorBlock(folder.id))
            }
          }
          return
        }

        const directive = node.directive
        rows.push(
          h(
            'div',
            {
              key: directive.id,
              className: `sdi-node${dropHint && dropHint.scope === 'top' && dropHint.index === index ? ' is-drop' : ''}`,
              onDragOver: (event) => {
                if (!drag) return
                event.preventDefault()
                setDropHint({ scope: 'top', index })
              },
              onDrop: (event) => {
                if (!drag) return
                event.preventDefault()
                const d = drag
                setDrag(null)
                setDropHint(null)
                if (d.kind === 'folder') moveTopLevel(d.id, index)
                else moveDirectiveTo(d.id, null, index)
              },
            },
            directiveRow(directive, null),
          ),
        )
      })

      if (creating === 'directive' && editing && !editing.folderId) rows.push(editorBlock(null))
      if (creating === 'folder' && renaming) {
        rows.push(
          h(
            'div',
            { key: 'new-folder', className: 'sdi-row is-folder' },
            h('span', { className: 'sdi-grip-wrap' }, h(Grip, null)),
            h('span', { className: 'sdi-caret' }, ''),
            h('input', {
              className: 'sdi-input is-folder-name',
              value: renaming.title,
              maxLength: 20,
              autoFocus: true,
              placeholder: '目录名',
              onChange: (event) => setRenaming({ ...renaming, title: event.target.value }),
              onKeyDown: (event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  commitFolderName()
                } else if (event.key === 'Escape') {
                  event.preventDefault()
                  setRenaming(null)
                  setCreating(null)
                }
              },
              onBlur: () => commitFolderName(),
            }),
          ),
        )
      }

      function editorBlock(folderId) {
        return h(
          'div',
          { key: 'new-directive', className: 'sdi-editor is-new' },
          h('input', {
            className: 'sdi-input',
            value: editing.title,
            maxLength: 40,
            placeholder: '标题',
            autoFocus: true,
            onChange: (event) => setEditing({ ...editing, title: event.target.value }),
            onKeyDown: editorKeyDown,
          }),
          h(
            'label',
            { className: 'sdi-field' },
            h('span', { className: 'sdi-field-label' }, '目录'),
            h(
              'select',
              {
                className: 'sdi-select',
                value: editing.folderId || '',
                onChange: (event) => setEditing({ ...editing, folderId: event.target.value || null }),
              },
              h('option', { value: '' }, '顶层'),
              nodes
                .filter((node) => node.kind === 'folder')
                .map((node) => h('option', { key: node.folder.id, value: node.folder.id }, node.folder.title)),
            ),
          ),
          h('textarea', {
            className: 'sdi-textarea',
            value: editing.content,
            maxLength: 4000,
            rows: 5,
            placeholder: '内容',
            onChange: (event) => setEditing({ ...editing, content: event.target.value }),
            onKeyDown: editorKeyDown,
          }),
          h(
            'div',
            { className: 'sdi-editor-foot' },
            h('span', null, ''),
            h(
              'div',
              { className: 'sdi-editor-actions' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'sdi-btn',
                  onClick: () => {
                    setEditing(null)
                    setCreating(null)
                  },
                },
                '取消',
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'sdi-btn is-primary',
                  disabled: saving || !editing.title.trim() || !editing.content.trim(),
                  onClick: saveDirective,
                },
                '添加',
              ),
            ),
          ),
        )
      }

      return h(
        'div',
        { className: 'sdi-page' },
        h('style', null, CSS),
        h(
          'div',
          { className: 'sdi-header' },
          h('div', { className: 'sdi-header-title' }, '指令'),
          h(
            'div',
            { className: 'sdi-header-side' },
            h('span', { className: 'sdi-count' }, `共 ${totals} 条 · ${selected.size} 条生效`),
            h(
              'button',
              {
                type: 'button',
                ref: addButtonRef,
                className: 'sdi-link',
                onClick: () => setMenuOpen(!menuOpen),
              },
              '＋ 新增',
            ),
            menuOpen &&
              h(
                'div',
                { ref: menuRef, className: 'sdi-menu' },
                h('button', { type: 'button', className: 'sdi-menu-item', onClick: addFolder }, '新建目录'),
                h('button', { type: 'button', className: 'sdi-menu-item', onClick: addDirective }, '新建指令'),
              ),
          ),
        ),
        failure && h('div', { className: 'sdi-failure' }, failure),
        data?.error && h('div', { className: 'sdi-failure' }, data.error),
        !nodes.length && !creating
          ? h(
              'div',
              { className: 'sdi-empty' },
              h('div', { className: 'sdi-empty-icon' }),
              h('div', { className: 'sdi-empty-title' }, '还没有任何指令'),
              h(
                'div',
                { className: 'sdi-empty-actions' },
                h(
                  'button',
                  { type: 'button', className: 'sdi-btn is-primary', onClick: addDirective },
                  '新增指令',
                ),
                h('button', { type: 'button', className: 'sdi-btn', onClick: addFolder }, '新增目录'),
              ),
            )
          : h('div', { className: 'sdi-list' }, rows),
        confirm &&
          h(
            MaskPortal,
            { onClose: () => setConfirm(null) },
            h(
              'div',
              { className: 'sdi-confirm', onClick: (event) => event.stopPropagation() },
              h('div', { className: 'sdi-confirm-title' }, confirm.kind === 'folder' ? '删除目录？' : '删除指令？'),
              h('div', { className: 'sdi-confirm-text' }, confirm.title),
              confirm.kind === 'folder' && h('div', { className: 'sdi-confirm-note' }, `目录内 ${confirm.count} 条指令会一起删除`),
              h(
                'div',
                { className: 'sdi-confirm-actions' },
                h('button', { type: 'button', className: 'sdi-btn', onClick: () => setConfirm(null) }, '取消'),
                h('button', { type: 'button', className: 'sdi-btn is-primary', onClick: doDelete }, '删除'),
              ),
            ),
          ),
      )
    }

    // ------------------------------------------------------------------
    // 会话入口
    // ------------------------------------------------------------------

    function SessionButton(props) {
      const channel = useChannel(sessionChannel, props.sessionId)
      const data = channel.data
      if (!data || !data.nodes.length) return null
      const active = data.selectedIds.length
      return h(
        'button',
        {
          type: 'button',
          className: 'sdi-hero',
          title: '动态指令（只对当前会话生效）',
          onClick: (event) => {
            anchorRect.current = event.currentTarget.getBoundingClientRect()
            refresh(sessionChannel, props.sessionId)
            setOverlayOpen(!overlay.open)
          },
        },
        h('style', null, CSS),
        `动态指令 ${active}`,
      )
    }

    // ------------------------------------------------------------------
    // 会话面板
    // ------------------------------------------------------------------

    function SessionPanel(props) {
      const channel = useChannel(sessionChannel, props.sessionId)
      const open = useOverlayOpen()
      const data = channel.data
      const [expanded, setExpanded] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [failure, setFailure] = React.useState(null)
      const panelRef = React.useRef(null)
      const [anchor, setAnchor] = React.useState(null)

      // 面板贴着「动态指令」按钮上方展开，右边缘与按钮对齐。
      React.useEffect(() => {
        if (!open) return
        const rect = anchorRect.current
        if (!rect || typeof window === 'undefined') return
        const width = Math.min(560, Math.max(320, window.innerWidth - 48))
        setAnchor({
          right: Math.max(12, window.innerWidth - rect.right),
          bottom: Math.max(12, window.innerHeight - rect.top + 44),
          width,
        })
      }, [open])

      React.useEffect(() => {
        if (!open) return undefined
        refresh(sessionChannel, props.sessionId)
        const onKeyDown = (event) => {
          if (event.key === 'Escape') setOverlayOpen(false)
        }
        // 点面板外关闭；点在工具行的「动态指令」按钮上交给它自己 toggle。
        const onPointerDown = (event) => {
          const target = event.target
          if (panelRef.current && panelRef.current.contains(target)) return
          if (target && typeof target.closest === 'function' && target.closest('.sdi-hero')) return
          setOverlayOpen(false)
        }
        window.addEventListener('keydown', onKeyDown)
        document.addEventListener('mousedown', onPointerDown)
        const restore = moveToBody(panelRef.current, 'sdi-panel')
        return () => {
          window.removeEventListener('keydown', onKeyDown)
          document.removeEventListener('mousedown', onPointerDown)
          if (restore) restore()
        }
      }, [open])

      if (!open || !data || !data.nodes.length) return null

      const selected = new Set(data.selectedIds)
      const toggle = async (id, enabled) => {
        const next = new Set(selected)
        if (enabled) next.add(id)
        else next.delete(id)
        setBusy(true)
        setFailure(null)
        try {
          await post(sessionChannel, props.sessionId, 'choice', { ids: [...next] })
        } catch (error) {
          setFailure(error instanceof Error ? error.message : String(error))
        } finally {
          setBusy(false)
        }
      }

      const toggleGroup = async (folder, enabled) => {
        const base = new Set(selected)
        for (const child of folder.children) {
          if (enabled) base.add(child.id)
          else base.delete(child.id)
        }
        setBusy(true)
        setFailure(null)
        try {
          await post(sessionChannel, props.sessionId, 'choice', { ids: [...base] })
        } catch (error) {
          setFailure(error instanceof Error ? error.message : String(error))
        } finally {
          setBusy(false)
        }
      }

      const useLast = async () => {
        setBusy(true)
        setFailure(null)
        try {
          await post(sessionChannel, props.sessionId, 'use-last', {})
        } catch (error) {
          setFailure(error instanceof Error ? error.message : String(error))
        } finally {
          setBusy(false)
        }
      }

      const directiveLine = (directive, child) =>
        h(
          React.Fragment,
          { key: directive.id },
          h(
            'div',
            {
              className: `sdi-panel-row${child ? ' is-child' : ''}`,
              onClick: () => setExpanded(expanded === directive.id ? null : directive.id),
            },
            h(
              'div',
              { className: 'sdi-panel-main' },
              h('div', { className: 'sdi-panel-title' }, directive.title),
              h('div', { className: 'sdi-panel-preview' }, previewOf(directive.content)),
            ),
            h(Switch, {
              checked: selected.has(directive.id),
              disabled: busy,
              label: `${directive.title} 生效`,
              onToggle: (next) => toggle(directive.id, next),
            }),
          ),
          expanded === directive.id &&
            h('div', { className: 'sdi-panel-content' }, directive.content),
        )

      const rows = []
      data.nodes.forEach((node) => {
        if (node.kind === 'folder') {
          const folder = node.folder
          const allOn = folder.children.length > 0 && folder.children.every((child) => selected.has(child.id))
          rows.push(
            h(
              'div',
              { key: folder.id, className: 'sdi-panel-folder' },
              h('div', { className: 'sdi-panel-folder-title' }, folder.title),
              h('span', { className: 'sdi-panel-folder-count' }, `${folder.children.length} 条`),
              !folder.enabled && h('span', { className: 'sdi-panel-off' }, '已停用'),
              h(Switch, {
                checked: allOn,
                disabled: busy || !folder.enabled,
                label: `${folder.title} 组生效`,
                onToggle: (next) => toggleGroup(folder, next),
              }),
            ),
          )
          for (const child of folder.children) rows.push(directiveLine(child, true))
          return
        }
        rows.push(directiveLine(node.directive, false))
      })

      const panel = h(
        'div',
        { ref: panelRef, className: 'sdi-panel', style: anchor || undefined, onClick: (event) => event.stopPropagation() },
        h('style', null, CSS),
        h(
          'div',
          { className: 'sdi-panel-head' },
          h('div', null, '本会话动态指令'),
          h('div', { className: 'sdi-panel-sub' }, '只对当前会话生效'),
        ),
        failure && h('div', { className: 'sdi-failure' }, failure),
        h('div', { className: 'sdi-panel-list' }, rows),
        h(
          'div',
          { className: 'sdi-panel-foot' },
          data.lastChoice && data.lastChoice.count > 0
            ? h('button', { type: 'button', className: 'sdi-link', disabled: busy, onClick: useLast }, '使用上一次选项')
            : h('span', null, ''),
          h('button', { type: 'button', className: 'sdi-btn is-primary', onClick: () => setOverlayOpen(false) }, '完成'),
        ),
      )

      return createPortal && typeof document !== 'undefined' ? createPortal(panel, document.body) : panel
    }

    // ------------------------------------------------------------------
    // 工具
    // ------------------------------------------------------------------

    function nodeId(node) {
      return node.kind === 'folder' ? node.folder.id : node.directive.id
    }

    function countDirectives(nodes) {
      let total = 0
      for (const node of nodes) {
        total += node.kind === 'folder' ? node.folder.children.length : 1
      }
      return total
    }

    function reindex(nodes) {
      return nodes.map((node, index) =>
        node.kind === 'folder'
          ? { kind: 'folder', folder: { ...node.folder, order: index } }
          : { kind: 'directive', directive: node.directive },
      )
    }

    // ------------------------------------------------------------------
    // 样式
    // ------------------------------------------------------------------

    const CSS = `
.sdi-page { display: flex; flex-direction: column; gap: 10px; color: var(--dsw-alias-label-primary); }
.sdi-summary { color: var(--dsw-alias-label-secondary); }
.sdi-header { display: flex; align-items: center; justify-content: space-between; position: relative; }
.sdi-header-title { font-size: 12.5px; font-weight: 700; }
.sdi-header-side { display: flex; align-items: center; gap: 12px; position: relative; }
.sdi-count { font-size: 11px; color: var(--dsw-alias-label-secondary); }
.sdi-link { border: 0; background: transparent; padding: 0; font-size: 11.5px; color: var(--dsw-alias-brand-primary); cursor: pointer; }
.sdi-link.is-danger { color: var(--dsw-alias-state-error-primary); }
.sdi-link:disabled { opacity: .5; cursor: default; }
.sdi-menu { position: absolute; right: 0; top: 22px; min-width: 116px; background: var(--dsw-alias-bg-overlay); border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; box-shadow: 0 10px 26px rgba(0,0,0,.14); z-index: 20; overflow: hidden; }
.sdi-menu-item { display: block; width: 100%; text-align: left; border: 0; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; padding: 9px 14px; cursor: pointer; }
.sdi-menu-item:hover { background: var(--dsw-alias-bg-layer-2); }
.sdi-list { display: flex; flex-direction: column; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; overflow: hidden; }
.sdi-row { display: flex; align-items: center; gap: 10px; padding: 9px 12px; background: var(--dsw-alias-bg-layer-1); }
.sdi-row + .sdi-child-wrap, .sdi-node + .sdi-node, .sdi-child-wrap + .sdi-node { border-top: 1px solid var(--dsw-alias-border-l1); }
.sdi-row.is-folder { background: var(--dsw-alias-bg-layer-1); }
.sdi-row.is-child { border-top: 1px solid var(--dsw-alias-border-l1); padding-left: 40px; }
.sdi-grip-wrap { display: inline-flex; align-items: center; justify-content: center; width: 14px; color: var(--dsw-alias-state-idle-primary); cursor: grab; }
.sdi-grip { pointer-events: none; fill: currentColor; }
.sdi-row.is-dragging { opacity: .55; }
.sdi-node.is-drop, .sdi-child-wrap.is-drop, .sdi-row.is-drop { box-shadow: inset 0 2px 0 var(--dsw-alias-brand-primary); }
.sdi-row.is-folder.is-drop { background: var(--dsw-alias-bg-layer-2); }
.sdi-caret { display: inline-flex; align-items: center; justify-content: center; width: 12px; color: var(--dsw-alias-label-secondary); cursor: pointer; }
.sdi-caret polygon { transition: transform .12s; }
.sdi-caret.is-open polygon { transform: rotate(0deg); }
.sdi-caret:not(.is-open) polygon { transform: rotate(-90deg); transform-origin: center; }
.sdi-folder-name { font-size: 12.5px; font-weight: 700; cursor: text; }
.sdi-folder-name:hover { text-decoration: underline dotted; }
.sdi-row-main { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1; cursor: pointer; }
.sdi-row-title { font-size: 12.5px; font-weight: 700; }
.sdi-row-preview { font-size: 11px; color: var(--dsw-alias-label-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sdi-trash { border: 0; background: transparent; padding: 2px; color: var(--dsw-alias-label-secondary); cursor: pointer; display: inline-flex; }
.sdi-trash:hover { color: var(--dsw-alias-state-error-primary); }
.sdi-switch { width: 36px; height: 20px; border-radius: 10px; border: 0; padding: 0; background: var(--dsw-alias-border-l2); position: relative; cursor: pointer; flex: none; transition: background .15s; }
.sdi-switch.is-on { background: var(--dsw-alias-label-primary); }
.sdi-switch:disabled { opacity: .6; cursor: default; }
.sdi-switch-knob { position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: var(--dsw-alias-bg-base); transition: transform .15s; }
.sdi-switch.is-on .sdi-switch-knob { transform: translateX(16px); }
.sdi-editor { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; background: var(--dsw-alias-bg-layer-2); }
.sdi-editor.is-new { border-top: 1px solid var(--dsw-alias-border-l1); }
.sdi-input, .sdi-textarea { width: 100%; box-sizing: border-box; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: inherit; font-size: 12.5px; padding: 7px 10px; outline: none; }
.sdi-input:focus, .sdi-textarea:focus { border-color: var(--dsw-alias-brand-primary); }
.sdi-input.is-folder-name { width: 200px; padding: 4px 8px; }
.sdi-field { display: flex; align-items: center; gap: 8px; }
.sdi-field-label { font-size: 11px; color: var(--dsw-alias-label-secondary); }
.sdi-select { border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; padding: 5px 8px; outline: none; }
.sdi-select:focus { border-color: var(--dsw-alias-brand-primary); }
.sdi-textarea { resize: vertical; min-height: 92px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; line-height: 1.6; }
.sdi-editor-foot { display: flex; align-items: center; justify-content: space-between; }
.sdi-editor-actions { display: flex; align-items: center; gap: 8px; margin-left: auto; }
.sdi-btn { border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; padding: 5px 12px; border-radius: 8px; cursor: pointer; }
.sdi-btn.is-primary { background: var(--dsw-alias-label-primary); color: var(--dsw-alias-bg-base); border-color: transparent; }
.sdi-btn:disabled { opacity: .5; cursor: default; }
.sdi-failure { font-size: 11.5px; color: var(--dsw-alias-state-error-primary); }
.sdi-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 26px 0 30px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; background: var(--dsw-alias-bg-layer-1); }
.sdi-empty-icon { width: 36px; height: 36px; border-radius: 10px; background: var(--dsw-alias-bg-layer-2); }
.sdi-empty-title { font-size: 13px; font-weight: 700; }
.sdi-empty-actions { display: flex; align-items: center; gap: 8px; }
.sdi-mask { position: fixed; inset: 0; background: rgba(0,0,0,.25); display: flex; align-items: center; justify-content: center; z-index: 60; }
.sdi-confirm { width: 300px; border-radius: 12px; background: var(--dsw-alias-bg-overlay); border: 1px solid var(--dsw-alias-border-l1); padding: 18px; display: flex; flex-direction: column; gap: 8px; }
.sdi-confirm-title { font-size: 13px; font-weight: 700; }
.sdi-confirm-text { font-size: 12px; color: var(--dsw-alias-label-primary); }
.sdi-confirm-note { font-size: 11px; color: var(--dsw-alias-label-secondary); }
.sdi-confirm-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 6px; }
.sdi-hero { display: inline-flex; align-items: center; height: 24px; border: 1px solid var(--dsw-alias-border-l1); background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 11.5px; padding: 0 8px; border-radius: 8px; cursor: pointer; white-space: nowrap; }
.sdi-hero:hover { color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-border-l2); }
.sdi-panel { position: fixed; right: 24px; bottom: 120px; width: 560px; max-height: calc(100vh - 80px); display: flex; flex-direction: column; background: var(--dsw-alias-bg-overlay); border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; box-shadow: 0 16px 40px rgba(0,0,0,.18); z-index: 50; color: var(--dsw-alias-label-primary); overflow: hidden; }
.sdi-panel-head { display: flex; flex-direction: column; gap: 2px; padding: 14px 18px 10px; font-size: 13px; font-weight: 700; }
.sdi-panel-sub { font-size: 10.5px; font-weight: 400; color: var(--dsw-alias-label-secondary); }
.sdi-panel-list { overflow: auto; padding-bottom: 6px; }
.sdi-panel-folder { display: flex; align-items: center; gap: 8px; padding: 10px 18px 4px; }
.sdi-panel-folder .sdi-switch { margin-left: auto; }
.sdi-panel-folder-title { font-size: 12.5px; font-weight: 700; }
.sdi-panel-folder-count { font-size: 10.5px; color: var(--dsw-alias-label-secondary); }
.sdi-panel-off { font-size: 10px; color: var(--dsw-alias-label-secondary); }
.sdi-panel-row { display: flex; align-items: center; gap: 12px; padding: 8px 18px; cursor: pointer; }
.sdi-panel-row.is-child { padding-left: 36px; }
.sdi-panel-row:hover { background: var(--dsw-alias-bg-layer-2); }
.sdi-panel-main { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1; }
.sdi-panel-title { font-size: 12px; }
.sdi-panel-preview { font-size: 11px; color: var(--dsw-alias-label-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sdi-panel-content { padding: 0 18px 12px 36px; font-size: 11.5px; color: var(--dsw-alias-label-secondary); white-space: pre-wrap; max-height: 240px; overflow: auto; }
.sdi-panel-foot { display: flex; align-items: center; justify-content: space-between; padding: 10px 18px; border-top: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); }
`

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('plugins.bundle.config', () =>
          ctx.slots.register({ name: 'plugins.bundle.config', key: 'dsh-dynamic-instructions', id: 'instructions' }, PluginPage),
        )
        ctx.slots.inject('conversation.input.right', () =>
          ctx.slots.register({ name: 'conversation.input.right', id: 'dynamic-instructions', order: 12 }, SessionButton),
        )
        ctx.slots.inject('conversation.input.overlay', () =>
          ctx.slots.register({ name: 'conversation.input.overlay', id: 'dynamic-instructions', order: 12 }, SessionPanel),
        )
      },
    }
  },
})
