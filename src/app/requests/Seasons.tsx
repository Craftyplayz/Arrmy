'use client'

import { type ReactNode, useRef } from 'react'
import { seasonName } from './view.ts'

/** A show's Request button and the menu it opens. The browser's own dialog: it keeps the keyboard inside and closes on Escape. */
export function SeasonsMenu({ button, title, children }: { button: string; title: string; children: ReactNode }) {
  const menu = useRef<HTMLDialogElement>(null)
  return (
    <>
      <button className="btn go" type="button" onClick={() => menu.current?.showModal()}>{button}</button>
      {/* a click on the dimmed page around it closes it */}
      <dialog ref={menu} className="menu" aria-labelledby="menu-h" onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close() }}>
        <div className="menu-in">
          <div className="menu-h">
            <div><h2 id="menu-h">{button}</h2><p>{title}</p></div>
            <button className="btn" type="button" onClick={() => menu.current?.close()}>Cancel</button>
          </div>
          {children}
        </div>
      </dialog>
    </>
  )
}

/** The menu's rows: "All seasons", which also means the ones that come out later, then each season with a switch or what it already is. */
export function Seasons({ open, requested, all, follows }: {
  open: { season: number; ticked: boolean }[]; requested: number[]; all: boolean
  /** The Request already takes new seasons by itself, so there is nothing to switch on. */
  follows?: boolean
}) {
  const boxes = (from: HTMLInputElement, name: string) => [...from.closest('form')!.querySelectorAll<HTMLInputElement>(`input[name=${name}]`)]
  const rows = [...requested.map((season) => ({ season, ticked: false, had: true })), ...open.map((o) => ({ ...o, had: false }))].sort((a, b) => a.season - b.season)
  return (
    <ul className="picks">
      {!follows && <li className="every">
        <label>
          {/* switching it on switches on every season but the specials */}
          <input className="switch" type="checkbox" name="follow" value="yes" defaultChecked={all}
            onChange={(e) => { if (e.currentTarget.checked) boxes(e.currentTarget, 'season').forEach((box) => { if (box.value !== '0') box.checked = true }) }} />
          <b>All seasons</b><span>and new ones when they come out</span>
        </label>
      </li>}
      {rows.map(({ season, ticked, had }) => (
        <li key={season}>
          {had ? <p><b>{seasonName(season)}</b><span>Requested</span></p> : (
            <label>
              {/* a season left out means not all of them */}
              <input className="switch" type="checkbox" name="season" value={season} defaultChecked={ticked}
                onChange={(e) => { if (!e.currentTarget.checked && season > 0) boxes(e.currentTarget, 'follow').forEach((box) => { box.checked = false }) }} />
              <b>{seasonName(season)}</b><span>Not requested</span>
            </label>
          )}
        </li>
      ))}
    </ul>
  )
}
