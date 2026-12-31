// Next calls these possibly null as soon as src/pages exists, for components used in both kinds of page. src/pages only
// holds an API route here, so they never are.
import 'next/navigation'

declare module 'next/navigation' {
  export function usePathname(): string
}
