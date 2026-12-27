import { execFile } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { when } from '../lib/format.ts'
import { checkAll, type Result } from './check.ts'

export const USAGE = `Usage: scripts/check-endpoints.sh [address] [--watch [seconds]]

Checks every page and API endpoint once and exits with 1 if any is down.
--watch keeps checking (every 30 seconds, or as you say, 5 at the least) and reports each change.
The address is http://localhost:3100 unless you give one. Nothing is changed or ordered.`

interface Options {
  base: string
  every: number | null
}

/** Null when the arguments make no sense. */
export function parse(args: string[]): Options | null {
  const options: Options = { base: 'http://localhost:3100', every: null }
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string
    if (arg === '--watch') {
      options.every = 30
      if (/^\d+$/.test(args[i + 1] ?? '')) options.every = Number(args[++i])
      if (options.every < 5) return null
    } else if (/^https?:\/\//.test(arg)) options.base = arg.replace(/\/+$/, '')
    else return null
  }
  return options
}

const down = (results: Result[]) => results.filter((r) => r.state === 'down')

export function report(results: Result[]): string {
  const mark = { up: 'ok  ', down: 'DOWN', skipped: 'skip' }
  const lines = results.map((r) => `${mark[r.state]}  ${r.name}  (${r.detail})`)
  const count = (state: Result['state']) => results.filter((r) => r.state === state).length
  return [...lines, '', `${count('up')} up, ${count('down')} down, ${count('skipped')} skipped`].join('\n')
}

/** What to say about the difference between two checks. Empty when nothing changed. */
export function changes(before: Result[], after: Result[]): string[] {
  const was = new Set(down(before).map((r) => r.name))
  const is = new Set(down(after).map((r) => r.name))
  return [
    ...down(after)
      .filter((r) => !was.has(r.name))
      .map((r) => `DOWN  ${r.name}  (${r.detail})`),
    ...down(before)
      .filter((r) => !is.has(r.name))
      .map((r) => `BACK  ${r.name}`),
  ]
}

/** A desktop notification on a Mac. Elsewhere the printed line is the alert. */
export function notify(lines: string[]): void {
  if (process.platform !== 'darwin') return
  const text = lines.length === 1 ? (lines[0] as string) : `${lines.length} changes. First: ${lines[0]}`
  // The text goes in as an argument, so nothing in it can run as a script.
  const script = 'on run argv\ndisplay notification (item 1 of argv) with title "Southerly"\nend run'
  // If the notification cannot be shown, the printed line still stands.
  execFile('osascript', ['-e', script, text], () => {})
}

export async function watch(base: string, seconds: number, print = console.log): Promise<never> {
  let last = await checkAll(base)
  print(report(last))
  if (down(last).length > 0) notify(changes([], last))
  while (true) {
    await sleep(seconds * 1000)
    const next = await checkAll(base)
    const lines = changes(last, next)
    for (const line of lines) print(`${when(new Date().toISOString())} Sydney  ${line}`)
    if (lines.length > 0) notify(lines)
    last = next
  }
}

export async function main(args: string[], print = console.log): Promise<number> {
  const options = parse(args)
  if (!options) {
    print(USAGE)
    return 2
  }
  if (options.every !== null) return watch(options.base, options.every, print)
  const results = await checkAll(options.base)
  print(report(results))
  return down(results).length > 0 ? 1 : 0
}
