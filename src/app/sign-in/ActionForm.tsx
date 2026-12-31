'use client'

import { type ReactNode, useActionState } from 'react'

/** A form that shows what its server action says went wrong. Works without JavaScript too. */
export function ActionForm({ action, submit, children }: {
  action: (previous: string | undefined, form: FormData) => Promise<string | undefined>
  submit: string
  children?: ReactNode
}) {
  const [problem, formAction, pending] = useActionState(action, undefined)
  return (
    <form action={formAction}>
      {children}
      <button disabled={pending}>{submit}</button>
      {problem && <p role="alert">{problem}</p>}
    </form>
  )
}
