import { Plugin } from '@opencode/plugin'
import { execFile } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export default Plugin.define({
  id: 'no-lazy',
  async setup(ctx) {
    const cwd = ctx.location.directory
    const gatePath = fileURLToPath(new URL('./gate.mjs', import.meta.url))
    // Existing projects may already load their own copy of this plugin. Compare real paths, since
    // a project opened through a symbolic link reports a different path for the same file.
    const projectGate = path.join(cwd, '.opencode/plugins/no-lazy/gate.mjs')
    if (existsSync(projectGate) && realpathSync(projectGate) !== realpathSync(gatePath)) return
    // Same per-user directory as core/gate.mjs, so state never depends on a project folder.
    // Same rules as stateDir() in core/gate.mjs: the environment picks the folder, Windows falls back to LOCALAPPDATA.
    const stateDir = process.env.NO_LAZY_STATE_DIR ||
      (process.env.XDG_STATE_HOME ? path.join(process.env.XDG_STATE_HOME, 'no-lazy')
        : process.platform === 'win32' && process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'no-lazy')
        : path.join(os.homedir(), '.local', 'state', 'no-lazy'))
    function statePath(id: string) {
      return path.join(stateDir, 'opencode-' + encodeURIComponent(id) + '.json')
    }
    async function gate(id: string, args: string[], input = '') {
      const output = await new Promise<string>((resolve, reject) => {
        const child = execFile('node', [gatePath, ...args], {
          cwd, timeout: 10000, env: { ...process.env, NO_LAZY_STATE: statePath(id) }
        }, (error, stdout) => error ? reject(error) : resolve(stdout))
        child.stdin?.on('error', error => { if (error.code !== 'EPIPE') reject(error) })
        child.stdin?.end(input)
      })
      return JSON.parse(output)
    }
    const replies = new Map<string, string>()
    const statusReplies = new Set<string>()
    async function activate(id: string, arg: string) {
      statusReplies.delete(id)
      if (!arg || arg === 'off' || arg === 'status') {
        replies.delete(id)
        const state = await gate(id, [arg || 'status'])
        if (state.active) statusReplies.add(id)
        return 'Report this no-lazy state: ' + JSON.stringify(state)
      }
      await gate(id, ['start', arg])
      return arg + '\nReport VERIFIED 1: <actual check and observed result>. If only the user can unblock you report USER_BLOCKED: <what is needed and why>.'
    }
    // /nolazy is the same command without the hyphen.
    for (const name of ['no-lazy', 'nolazy']) await ctx.command.transform(editor => editor.add({
      name, description: 'Track a task, show status, or switch off',
      async execute({ sessionID, prompt }) {
        await ctx.session.prompt({ sessionID, text: await activate(sessionID, prompt.text.replace(/^\/no-?lazy\b/, '').trim()) })
      }
    }))
    await ctx.session.hook('prompt', async event => {
      const match = /^\/no-?lazy(?:\s+([\s\S]*))?$/.exec(event.prompt.text.trim())
      if (match) event.prompt.text = await activate(event.sessionID, match[1]?.trim() || '')
    })
    const controller = new AbortController()
    const events = ctx.event.subscribe({ types: ['session.step.started','session.text.ended','session.execution.succeeded','session.execution.failed','session.execution.interrupted'], signal: controller.signal })
    void (async () => {
      for await (const event of events) {
        const id = event.data.sessionID
        if (!existsSync(statePath(id))) continue
        try {
          if (event.type === 'session.execution.failed' || event.type === 'session.execution.interrupted') {
            statusReplies.delete(id)
            replies.delete(id)
            continue
          }
          if (event.type === 'session.step.started') replies.delete(id)
          if (event.type === 'session.text.ended') replies.set(id, (replies.get(id) || '') + event.data.text + '\n')
          if (event.type === 'session.execution.succeeded') {
            if (statusReplies.delete(id)) { replies.delete(id); continue }
            const reply = replies.get(id)
            replies.delete(id)
            if (reply === undefined && !(await gate(id, ['status'])).active) continue
            const verdict = await gate(id, ['stop'], reply)
            if (verdict.decision === 'block') await ctx.session.prompt({ sessionID: id, text: verdict.reason })
          }
        } catch (error) { console.error('no-lazy session check failed', error) }
      }
    })().catch(error => { if (!controller.signal.aborted) console.error('no-lazy event stream:', error) })
    return () => controller.abort()
  }
})
