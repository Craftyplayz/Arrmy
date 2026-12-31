'use client'

import { useRef, useState } from 'react'

export function CopyLog({ text }: { text: string }) {
  const box = useRef<HTMLTextAreaElement>(null)
  const [said, setSaid] = useState('')
  async function copy() {
    const area = box.current!
    try {
      // the clipboard API needs https; on the home network's plain http the text is selected and copied the old way
      if (navigator.clipboard) await navigator.clipboard.writeText(text)
      else {
        area.closest('details')!.open = true
        area.select()
        if (!document.execCommand('copy')) throw new Error()
      }
      setSaid('Copied.')
    } catch {
      area.closest('details')!.open = true
      area.select()
      setSaid('Copying failed: the text is selected below.')
    }
  }
  return (
    <div className="copy-log">
      <button className="btn" type="button" onClick={copy}>Copy log</button>
      <span role="status">{said}</span>
      <details>
        <summary>Log as plain text</summary>
        <textarea ref={box} readOnly rows={20} cols={80} value={text} aria-label="Request Log as plain text" />
      </details>
    </div>
  )
}
