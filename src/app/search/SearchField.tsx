'use client'

import { useEffect, useState } from 'react'
import type { Suggestion } from '../../lib/requests/actions.ts'
import { MEDIA_TYPES, titleId } from '../requests/view.ts'

/** A search box with the browser's own suggestion list, so the keyboard and screen readers work as they should. */
export function SearchField({ q, type }: { q: string; type: string }) {
  const [term, setTerm] = useState(q)
  const [suggestions, setSuggestions] = useState<Suggestion[]>([])
  // not for the term a search page opens with: nobody sees those suggestions, and they cost a second search
  const [typed, setTyped] = useState(false)
  useEffect(() => {
    if (!typed || term.trim().length < 2) return setSuggestions([])
    const abort = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/suggest?${new URLSearchParams({ q: term, type })}`, { signal: abort.signal })
        if (response.ok) setSuggestions(await response.json())
      } catch {
        // typed on, or offline: searching still works
      }
    }, 300)
    return () => {
      clearTimeout(timer)
      abort.abort()
    }
  }, [term, type, typed])
  return (
    <>
      <input type="search" name="q" id="q" placeholder="Movie, TV show, book, podcast, music, manga or comic" value={term} onChange={(e) => { setTerm(e.target.value); setTyped(true) }} list="suggestions" autoComplete="off" minLength={2} maxLength={200} required />
      <datalist id="suggestions">
        {suggestions.map((s) => (
          <option key={`${s.mediaType}${s.albumMbid ?? titleId(s)}`} value={s.title}>{[s.year, MEDIA_TYPES[s.mediaType]].filter(Boolean).join(', ')}</option>
        ))}
      </datalist>
    </>
  )
}
