import { Plugin } from '@opencode/plugin'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'

export default Plugin.define({
  id: 'no-lazy',
  async setup(ctx) {
    const cwd = ctx.location.directory
    const gatePath = path.join(cwd, '.opencode/plugins/no-lazy/gate.mjs')
    function statePath(id: string) {
      return path.join(cwd, '.no-lazy', encodeURIComponent(id) + '.json')
    }
    function gate(id: string, args: string[], input = '') {
      return JSON.parse(execFileSync('node', [gatePath, ...args], {
        cwd, input, encoding: 'utf8', env: { ...process.env, NO_LAZY_STATE: statePath(id) }
      }))
    }
    const replies = new Map<string, string>()
    const statusReplies = new Set<string>()
    function activate(id: string, arg: string) {
      if (!arg || arg === 'off' || arg === 'status') {
        replies.delete(id)
        const state = gate(id, [arg || 'status'])
        if (state.active) statusReplies.add(id)
        return 'Report this no-lazy state: ' + JSON.stringify(state)
      }
      gate(id, ['start', arg])
      return arg + '\nReport VERIFIED 1: <actual check and observed result>. If only the user can unblock you report USER_BLOCKED: <what is needed and why>.'
    }
    await ctx.command.transform(editor => editor.add({
      name: 'no-lazy', description: 'Track a task, show status, or switch off',
      async execute({ sessionID, prompt }) {
        await ctx.session.prompt({ sessionID, text: activate(sessionID, prompt.text.replace(/^\/no-lazy\b/, '').trim()) })
      }
    }))
    await ctx.session.hook('prompt', event => {
      const match = /^\/no-lazy(?:\s+([\s\S]*))?$/.exec(event.prompt.text.trim())
      if (match) event.prompt.text = activate(event.sessionID, match[1]?.trim() || '')
    })
    const controller = new AbortController()
    const events = ctx.event.subscribe({ types: ['session.step.started','session.text.ended','session.execution.succeeded'], signal: controller.signal })
    void (async () => {
      for await (const event of events) {
        const id = event.data.sessionID
        if (!existsSync(statePath(id))) continue
        try {
          if (event.type === 'session.step.started') replies.delete(id)
          if (event.type === 'session.text.ended') replies.set(id, (replies.get(id) || '') + event.data.text + '\n')
          if (event.type === 'session.execution.succeeded') {
            if (statusReplies.delete(id)) { replies.delete(id); continue }
            const reply = replies.get(id)
            replies.delete(id)
            if (reply === undefined && !gate(id, ['status']).active) continue
            const verdict = gate(id, ['stop'], reply)
            if (verdict.decision === 'block') await ctx.session.prompt({ sessionID: id, text: verdict.reason })
          }
        } catch (error) { console.error('no-lazy session check failed', error) }
      }
    })().catch(error => { if (!controller.signal.aborted) console.error('no-lazy event stream:', error) })
    return () => controller.abort()
  }
})
