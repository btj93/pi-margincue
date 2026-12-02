import { contextBlock, lastExchange } from './context'

type Branch = Parameters<typeof lastExchange>[0]

/** Cache the previous exchange until the session branch changes. */
export function createContextCache() {
  let lastLeaf: string | null | undefined
  let value: string | null = null
  return (leaf: string | null, branch: () => Branch): string | null => {
    if (leaf !== lastLeaf) {
      const previous = lastExchange(branch())
      value = previous ? contextBlock(previous) : null
      lastLeaf = leaf
    }
    return value
  }
}
