'use client'

import { useRouter } from 'next/navigation'
import { type FormEvent, type ReactNode, useRef, useState } from 'react'
import { CHUNK, EXTENSIONS } from '../../lib/manual/rules.ts'
import type { MediaType } from '../../lib/requests/rules.ts'
import { ActionForm } from '../sign-in/ActionForm.tsx'
import { addMagnetAction } from './manual-actions.ts'

const TRIES = 5

type Props = {
  id: number
  mediaType: MediaType
  /** Of a series or author: the books a file can be for. Leave it out for one title. */
  books?: { id: number; title: string }[]
}

/** The Admin fills the Request by hand: a magnet link, or a file. The server checks the account itself each time. */
export function ManualBox({ id, mediaType, books }: Props) {
  if (books && !books.length) return null
  const choice = books && (
    <label>
      Book
      <select name="book" required defaultValue="" className="btn" style={{ display: 'block', width: '100%' }}>
        <option value="" disabled>Choose the book</option>
        {books.map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
      </select>
    </label>
  )
  return (
    <>
      <ActionForm className="new" action={addMagnetAction} submit="Add magnet link">
        <input type="hidden" name="id" value={id} />
        {choice}
        <label>Magnet link<input name="magnet" required autoComplete="off" spellCheck={false} placeholder="magnet:?xt=urn:btih:" /></label>
      </ActionForm>
      <Upload id={id} mediaType={mediaType}>{choice}</Upload>
    </>
  )
}

function Upload({ id, mediaType, children }: { id: number; mediaType: MediaType; children: ReactNode }) {
  const router = useRouter(), running = useRef<AbortController>(null)
  const [state, setState] = useState<{ percent: number | null; says: string; cancel: boolean }>({ percent: null, says: '', cancel: false })
  const url = `/api/requests/${id}/upload`

  async function ask(method: string, body?: BodyInit, query = ''): Promise<{ received: number }> {
    const response = await fetch(url + query, { method, body, signal: running.current?.signal })
    const answer = await response.json().catch(() => ({}))
    // 4xx is Arrmy's answer; anything else may pass
    if (!response.ok) throw Object.assign(new Error(answer.error ?? `The upload failed (${response.status}).`), { final: response.status < 500 && ![408, 423, 429].includes(response.status), status: response.status })
    return answer
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget), file = form.get('file') as File
    running.current = new AbortController()
    setState({ percent: 0, says: '', cancel: true })
    const start = () => ask('POST', JSON.stringify({ name: file.name, size: file.size, book: form.get('book') }))
    try {
      let { received } = await start()
      for (let failed = 0; received < file.size;) {
        setState({ percent: Math.floor((100 * received) / file.size), says: '', cancel: true })
        try {
          const next = (await ask('PUT', file.slice(received, received + CHUNK), `?offset=${received}`)).received
          if (next > received) failed = 0
          received = next
        } catch (error) {
          if (running.current.signal.aborted || ++failed > TRIES) throw error
          await new Promise((ok) => setTimeout(ok, 2_000 * failed))
          // what arrived of the broken part counts
          received = (await start().catch((again) => { if (again.final) throw again; return { received } })).received
        }
      }
      await ask('PATCH')
      setState({ percent: null, says: 'Uploaded. Arrmy imports it now.', cancel: false })
      router.refresh()
    } catch (error) {
      if (running.current.signal.aborted) return
      const { message, final } = error as Error & { final?: boolean }
      setState({ percent: null, says: final ? message : `${message} Choose the same file again to go on where it stopped.`, cancel: true })
    }
  }

  async function cancel() {
    running.current?.abort()
    running.current = null
    setState({ percent: null, says: 'Cancelling...', cancel: false })
    for (let i = 0; ; i++) {
      try {
        await ask('DELETE')
        return setState({ percent: null, says: 'Cancelled.', cancel: false })
      } catch (error) {
        const { message, status } = error as Error & { status?: number }
        if (status === 404) return setState({ percent: null, says: 'Cancelled.', cancel: false })
        // the last part is still being written
        if (status !== 423 || i >= TRIES) return setState({ percent: null, says: message, cancel: true })
        await new Promise((ok) => setTimeout(ok, 1_000))
      }
    }
  }

  const busy = state.percent !== null
  return (
    <form className="new" onSubmit={send}>
      {children}
      <label>File<input type="file" name="file" required disabled={busy} accept={EXTENSIONS[mediaType].map((e) => `.${e}`).join(',')} /></label>
      <p className="muted">One file: {EXTENSIONS[mediaType].join(', ')}. It is named and filed like a finished download.</p>
      <div className="acts">
        <button className="btn" disabled={busy}>{busy ? `Uploading ${state.percent}%` : 'Upload file'}</button>
        {state.cancel && <button type="button" className="btn" onClick={cancel}>Cancel upload</button>}
      </div>
      {state.says && <p className="alert" role="alert">{state.says}</p>}
    </form>
  )
}
