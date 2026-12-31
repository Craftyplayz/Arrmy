'use client'

import { type ReactNode, useActionState } from 'react'

/** A form that shows what its server action says went wrong. Works without JavaScript too. */
export function ActionForm({ action, submit, children, className, button = 'btn' }: {
  action: (previous: string | undefined, form: FormData) => Promise<string | undefined>
  submit: string
  children?: ReactNode
  className?: string
  button?: string
}) {
  const [problem, formAction, pending] = useActionState(action, undefined)
  return (
    <form action={formAction} className={className}>
      {children}
      <button className={button} disabled={pending}>{pending ? 'Working...' : submit}</button>
      {problem && <p className="alert" role="alert">{problem}</p>}
    </form>
  )
}
