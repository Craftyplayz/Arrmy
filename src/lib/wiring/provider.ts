// Download clients, notifications, indexer proxies and applications all share one API shape in the *arr apps.
import { arr, type ArrApp } from '../apps/arr.ts'

type Field = { name: string; value?: unknown }
export type Provider = { id: number; name: string; implementation: string; fields: Field[]; [key: string]: unknown }

export const withFields = (fields: Field[], values: Record<string, unknown>): Field[] =>
  fields.map((f) => (f.name in values ? { ...f, value: values[f.name] } : f))

// shortcut: a changed API key or qBittorrent password is not pushed again, when keys can be rotated mark them like logins
// secrets come back as ********: those can't be compared, and the app keeps them when sent back that way
function differs(existing: Provider, props: Record<string, unknown>, values: Record<string, unknown>): boolean {
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? '') === JSON.stringify(b ?? '')
  return (
    Object.entries(props).some(([k, v]) => !same(k === 'tags' ? [...(existing[k] as number[])].sort() : existing[k], v)) ||
    Object.entries(values).some(([k, v]) => {
      const current = existing.fields.find((f) => f.name === k)?.value
      return current !== '********' && !same(current, v)
    })
  )
}

/** A new one, built from the app's schema. */
export async function blank(app: ArrApp, resource: string, implementation: string): Promise<Provider> {
  const found = (await arr(app).get<Provider[]>(`/${resource}/schema`)).find((s) => s.implementation === implementation)
  if (!found) throw new Error(`${app} has no ${implementation} ${resource}`)
  const { presets, ...schema } = found
  return schema as Provider
}

/** Creates or corrects the one of this implementation. */
export async function ensureProvider(
  app: ArrApp,
  resource: string,
  implementation: string,
  name: string,
  props: Record<string, unknown>,
  values: Record<string, unknown>,
): Promise<void> {
  const api = arr(app)
  const existing = (await api.get<Provider[]>(`/${resource}`)).find((p) => p.implementation === implementation)
  if (!existing) {
    const schema = await blank(app, resource, implementation)
    await api.post(`/${resource}`, { ...schema, name, ...props, fields: withFields(schema.fields, values) })
  } else if (differs(existing, props, values)) {
    await api.put(`/${resource}/${existing.id}`, { ...existing, ...props, fields: withFields(existing.fields, values) })
  }
}
